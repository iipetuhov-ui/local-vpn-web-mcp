import dns from "node:dns";
import net from "node:net";
import os from "node:os";
import { domainToASCII } from "node:url";
import * as cheerio from "cheerio";
import type { NetworkClient, HttpMethod, RawResponse } from "./network.js";
import { decodeBody, extractPage, isTextualContent, truncateText } from "./format.js";
import { assertPublicAddress, errorMessage } from "./security.js";

export async function networkStatus(client: NetworkClient, includePublicIp: boolean) {
  const interfaces = Object.entries(os.networkInterfaces()).flatMap(([name, addresses]) =>
    (addresses ?? []).map((entry) => ({
      name,
      address: entry.address,
      family: entry.family,
      internal: entry.internal,
    })),
  );

  const result: Record<string, unknown> = {
    executionLocation: os.hostname(),
    platform: `${os.platform()} ${os.release()}`,
    routeMode: client.config.proxyUrl
      ? `${new URL(client.config.proxyUrl).protocol.replace(":", "")}_proxy`
      : "direct_system_vpn",
    dnsMode: "operating_system",
    dnsServers: dns.getServers(),
    networkInterfaces: interfaces,
    privateNetworkAccessAllowed: client.config.allowPrivateNetwork,
    domainAllowlist: client.config.allowedDomains,
    proxyConfigured: Boolean(client.config.proxyUrl),
  };

  if (includePublicIp) {
    try {
      const response = await client.request({ url: client.config.ipCheckUrl, maxBytes: 4096 });
      if (response.status < 200 || response.status >= 300) {
        throw new Error(`IP echo service returned HTTP ${response.status}`);
      }
      const text = decodeBody(response.bytes, response.headers["content-type"] ?? "").trim();
      let candidate = text;
      try {
        const parsed = JSON.parse(text) as { ip?: unknown };
        if (typeof parsed.ip === "string") candidate = parsed.ip;
      } catch {
        // Plain-text IP echo services are also supported.
      }
      candidate = candidate.trim();
      if (!net.isIP(candidate)) throw new Error("IP echo service returned an invalid response");
      result.publicIp = candidate;
      result.ipCheckUrl = client.config.ipCheckUrl;
    } catch (error) {
      result.publicIpError = errorMessage(error);
    }
  }
  return result;
}

function normalizeHostname(input: string): string {
  const hostname = input.trim().replace(/\.$/, "");
  if (!hostname || hostname.length > 253 || /[\\/\\\s]/.test(hostname) || hostname.includes("://")) {
    throw new Error("A hostname without protocol, path or whitespace is required");
  }
  const ascii = domainToASCII(hostname);
  if (!ascii) throw new Error("Invalid hostname");
  return ascii;
}

export async function dnsLookup(client: NetworkClient, inputHost: string, type: string) {
  const hostname = normalizeHostname(inputHost);
  let records: unknown;
  let resolver: string;

  if (type === "A" || type === "AAAA") {
    const family = type === "A" ? 4 : 6;
    const addresses = await dns.promises.lookup(hostname, { all: true, verbatim: true, family });
    for (const { address } of addresses) assertPublicAddress(address, client.config);
    records = addresses;
    resolver = "operating_system";
  } else {
    resolver = "configured_dns_servers";
    switch (type) {
      case "CNAME": records = await dns.promises.resolveCname(hostname); break;
      case "MX": records = await dns.promises.resolveMx(hostname); break;
      case "TXT": records = await dns.promises.resolveTxt(hostname); break;
      case "NS": records = await dns.promises.resolveNs(hostname); break;
      default: throw new Error(`Unsupported DNS record type: ${type}`);
    }
  }
  return { hostname, type, resolver, records };
}

function responseSummary(response: RawResponse) {
  return {
    url: response.url,
    status: response.status,
    contentType: response.headers["content-type"] ?? "",
    responseHeaders: response.headers,
    bytesReturned: response.bytes.length,
    bytesTruncated: response.bytesTruncated,
    durationMs: response.durationMs,
    redirects: response.redirects,
  };
}

export async function fetchPage(
  client: NetworkClient,
  url: string,
  maxChars: number,
  includeLinks: boolean,
) {
  const response = await client.request({
    url,
    method: "GET",
    headers: { accept: "text/html, application/xhtml+xml, text/plain, application/json;q=0.8, */*;q=0.5" },
  });
  const contentType = response.headers["content-type"] ?? "";
  if (!isTextualContent(contentType)) {
    throw new Error(`Page returned non-text content: ${contentType || "unknown"}`);
  }
  const decoded = decodeBody(response.bytes, contentType);
  const maximum = Math.min(maxChars, client.config.maxOutputChars);

  if (contentType.toLowerCase().includes("html") || /^\s*<!doctype html|^\s*<html/i.test(decoded)) {
    const page = extractPage(decoded, response.url);
    const truncated = truncateText(page.text, maximum);
    return {
      ...responseSummary(response),
      title: page.title,
      description: page.description,
      text: truncated.text,
      outputTruncated: truncated.truncated || response.bytesTruncated,
      links: includeLinks ? page.links : [],
    };
  }

  const truncated = truncateText(decoded, maximum);
  return {
    ...responseSummary(response),
    text: truncated.text,
    outputTruncated: truncated.truncated || response.bytesTruncated,
  };
}

export async function httpRequest(
  client: NetworkClient,
  options: {
    url: string;
    method: HttpMethod;
    headers: Record<string, string>;
    body?: string;
    timeoutMs: number;
    responseFormat: "auto" | "text" | "base64";
    maxChars: number;
  },
) {
  const response = await client.request({
    url: options.url,
    method: options.method,
    headers: options.headers,
    body: options.body,
    timeoutMs: options.timeoutMs,
  });
  const contentType = response.headers["content-type"] ?? "";
  const useBase64 = options.responseFormat === "base64" ||
    (options.responseFormat === "auto" && !isTextualContent(contentType));
  const rawBody = useBase64
    ? response.bytes.toString("base64")
    : decodeBody(response.bytes, contentType);
  const truncated = truncateText(rawBody, Math.min(options.maxChars, client.config.maxOutputChars));

  return {
    ...responseSummary(response),
    bodyEncoding: useBase64 ? "base64" : "text",
    body: truncated.text,
    outputTruncated: truncated.truncated || response.bytesTruncated,
  };
}

function searchResultUrl(rawHref: string): string | undefined {
  try {
    const href = new URL(rawHref, "https://html.duckduckgo.com");
    const target = href.searchParams.get("uddg");
    const result = new URL(target || href.toString());
    return ["http:", "https:"].includes(result.protocol) ? result.toString() : undefined;
  } catch {
    return undefined;
  }
}

export async function webSearch(client: NetworkClient, query: string, maxResults: number) {
  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const response = await client.request({
    url,
    headers: { accept: "text/html, application/xhtml+xml" },
  });
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`Search provider returned HTTP ${response.status}`);
  }

  const html = decodeBody(response.bytes, response.headers["content-type"] ?? "");
  const $ = cheerio.load(html);
  const results: Array<{ title: string; url: string; snippet: string }> = [];
  $(".result").each((_index, element) => {
    if (results.length >= maxResults) return false;
    const anchor = $(element).find("a.result__a").first();
    const resultUrl = searchResultUrl(anchor.attr("href") ?? "");
    const title = anchor.text().replace(/\s+/g, " ").trim();
    if (!resultUrl || !title) return;
    results.push({
      title,
      url: resultUrl,
      snippet: $(element).find(".result__snippet").text().replace(/\s+/g, " ").trim(),
    });
  });

  return {
    provider: "DuckDuckGo HTML",
    query,
    results,
    resultCount: results.length,
    note: results.length === 0 ? "No parsed results; the provider may have challenged or changed the response." : undefined,
  };
}
