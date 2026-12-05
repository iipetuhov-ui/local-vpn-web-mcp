import dns from "node:dns";
import type { LookupFunction } from "node:net";
import {
  Agent,
  ProxyAgent,
  Socks5ProxyAgent,
  request as undiciRequest,
  type Dispatcher,
} from "undici";
import type { AppConfig } from "./config.js";
import {
  assertPublicAddress,
  errorMessage,
  parseAndValidateUrl,
  redactSensitiveHeaders,
  validateHostname,
} from "./security.js";

export type HttpMethod = "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE" | "OPTIONS";

export interface RawRequestOptions {
  url: string;
  method?: HttpMethod;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
}

export interface RawResponse {
  url: string;
  status: number;
  headers: Record<string, string>;
  bytes: Buffer;
  bytesTruncated: boolean;
  durationMs: number;
  redirects: Array<{ status: number; from: string; to: string }>;
}

const BLOCKED_REQUEST_HEADERS = new Set([
  "connection",
  "content-length",
  "expect",
  "host",
  "keep-alive",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

function createSafeLookup(config: AppConfig): LookupFunction {
  return (hostname, options, callback) => {
    dns.lookup(hostname, { ...options, all: true, verbatim: true }, (error, addresses) => {
      if (error) {
        callback(error, options.all ? [] : "", options.all ? undefined : 0);
        return;
      }
      try {
        if (addresses.length === 0) throw new Error(`DNS returned no addresses for ${hostname}`);
        for (const { address } of addresses) assertPublicAddress(address, config);
        if (options.all) callback(null, addresses);
        else callback(null, addresses[0].address, addresses[0].family);
      } catch (lookupError) {
        const safeError = new Error(errorMessage(lookupError)) as NodeJS.ErrnoException;
        safeError.code = "EACCES";
        callback(safeError, options.all ? [] : "", options.all ? undefined : 0);
      }
    });
  };
}

function responseHeaders(headers: Record<string, string | string[] | undefined>): Record<string, string> {
  const normalized = Object.fromEntries(
    Object.entries(headers)
      .filter((entry): entry is [string, string | string[]] => entry[1] !== undefined)
      .map(([name, value]) => [name.toLowerCase(), Array.isArray(value) ? value.join(", ") : value]),
  );
  return redactSensitiveHeaders(normalized);
}

export function sanitizeRequestHeaders(
  headers: Record<string, string> | undefined,
  userAgent: string,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [rawName, rawValue] of Object.entries(headers ?? {})) {
    const name = rawName.toLowerCase();
    if (!BLOCKED_REQUEST_HEADERS.has(name)) result[name] = rawValue;
  }
  if (!("user-agent" in result)) result["user-agent"] = userAgent;
  if (!("accept" in result)) result.accept = "*/*";
  return result;
}

export function headersAfterRedirect(
  headers: Record<string, string>,
  previous: URL,
  next: URL,
  methodChangedToGet: boolean,
): Record<string, string> {
  const result = { ...headers };
  if (previous.origin !== next.origin) {
    for (const name of ["authorization", "cookie"]) delete result[name];
  }
  if (methodChangedToGet) {
    for (const name of ["content-type", "content-encoding"]) delete result[name];
  }
  return result;
}

export class NetworkClient {
  readonly config: AppConfig;
  private readonly dispatcher: Dispatcher;

  constructor(config: AppConfig) {
    this.config = config;
    const common = {
      headersTimeout: config.requestTimeoutMs,
      bodyTimeout: config.requestTimeoutMs,
      connectTimeout: Math.min(config.requestTimeoutMs, 15_000),
      maxResponseSize: -1,
    };

    if (!config.proxyUrl) {
      this.dispatcher = new Agent({
        ...common,
        connect: { lookup: createSafeLookup(config) },
      });
    } else {
      const protocol = new URL(config.proxyUrl).protocol;
      this.dispatcher = protocol.startsWith("socks5")
        ? new Socks5ProxyAgent(config.proxyUrl, common)
        : new ProxyAgent({ ...common, uri: config.proxyUrl });
    }
  }

  async request(options: RawRequestOptions): Promise<RawResponse> {
    const startedAt = Date.now();
    let currentUrl = parseAndValidateUrl(options.url, this.config);
    let method = options.method ?? "GET";
    let headers = sanitizeRequestHeaders(options.headers, this.config.userAgent);
    let body = options.body;
    const maxBytes = Math.min(options.maxBytes ?? this.config.maxResponseBytes, this.config.maxResponseBytes);
    const maxRedirects = Math.min(options.maxRedirects ?? this.config.maxRedirects, this.config.maxRedirects);
    const timeoutMs = Math.min(options.timeoutMs ?? this.config.requestTimeoutMs, this.config.requestTimeoutMs);
    const redirects: Array<{ status: number; from: string; to: string }> = [];

    if (body !== undefined && Buffer.byteLength(body) > this.config.maxRequestBodyBytes) {
      throw new Error(`Request body exceeds ${this.config.maxRequestBodyBytes} bytes`);
    }

    for (let redirectCount = 0; ; redirectCount += 1) {
      await validateHostname(currentUrl.hostname, this.config);
      const response = await undiciRequest(currentUrl, {
        dispatcher: this.dispatcher,
        method,
        headers,
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });

      const location = response.headers.location;
      const locationValue = Array.isArray(location) ? location[0] : location;
      const isRedirect = [301, 302, 303, 307, 308].includes(response.statusCode) && locationValue;

      if (isRedirect) {
        if (redirectCount >= maxRedirects) {
          response.body.destroy();
          throw new Error(`Redirect limit exceeded (${maxRedirects})`);
        }

        const nextUrl = parseAndValidateUrl(new URL(locationValue, currentUrl).toString(), this.config);
        const methodChangedToGet =
          response.statusCode === 303 || ([301, 302].includes(response.statusCode) && method === "POST");
        redirects.push({ status: response.statusCode, from: currentUrl.toString(), to: nextUrl.toString() });
        response.body.destroy();

        headers = headersAfterRedirect(headers, currentUrl, nextUrl, methodChangedToGet);
        if (methodChangedToGet) {
          method = "GET";
          body = undefined;
        }
        currentUrl = nextUrl;
        continue;
      }

      const chunks: Buffer[] = [];
      let received = 0;
      let bytesTruncated = false;
      let captured = 0;
      for await (const chunk of response.body) {
        const buffer = Buffer.from(chunk);
        received += buffer.length;
        const remaining = maxBytes - captured;
        if (remaining > 0) {
          const part = buffer.subarray(0, remaining);
          chunks.push(part);
          captured += part.length;
        }
        if (received > maxBytes) {
          bytesTruncated = true;
          response.body.destroy();
          break;
        }
      }

      return {
        url: currentUrl.toString(),
        status: response.statusCode,
        headers: responseHeaders(response.headers),
        bytes: Buffer.concat(chunks, Math.min(received, maxBytes)),
        bytesTruncated,
        durationMs: Date.now() - startedAt,
        redirects,
      };
    }
  }

  async close(): Promise<void> {
    await this.dispatcher.close();
  }
}
