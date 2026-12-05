import dns from "node:dns";
import net from "node:net";
import ipaddr from "ipaddr.js";
import type { AppConfig } from "./config.js";

export function isPrivateOrNonPublicAddress(input: string): boolean {
  const withoutZone = input.split("%")[0];
  if (!net.isIP(withoutZone)) return true;

  let address = ipaddr.parse(withoutZone);
  if (address instanceof ipaddr.IPv6 && address.isIPv4MappedAddress()) {
    address = address.toIPv4Address();
  }

  return address.range() !== "unicast";
}

export function isDomainAllowed(hostname: string, allowedDomains: string[]): boolean {
  if (allowedDomains.length === 0) return true;
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return allowedDomains.some((entry) => {
    const rule = entry.replace(/\.$/, "");
    if (rule.startsWith("*.")) {
      const suffix = rule.slice(2);
      return host.endsWith(`.${suffix}`) && host !== suffix;
    }
    return host === rule;
  });
}

export function parseAndValidateUrl(rawUrl: string, config: AppConfig): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("Invalid absolute URL");
  }

  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error("Only http:// and https:// URLs are allowed");
  }
  if (url.username || url.password) {
    throw new Error("Credentials inside URLs are not allowed; use request headers instead");
  }
  if (!url.hostname || !isDomainAllowed(url.hostname, config.allowedDomains)) {
    throw new Error(`Domain is not in MCP_ALLOWED_DOMAINS: ${url.hostname}`);
  }

  if (net.isIP(url.hostname.replace(/^\[|\]$/g, ""))) {
    assertPublicAddress(url.hostname.replace(/^\[|\]$/g, ""), config);
  }
  return url;
}

export function assertPublicAddress(address: string, config: AppConfig): void {
  if (!config.allowPrivateNetwork && isPrivateOrNonPublicAddress(address)) {
    throw new Error(
      `Blocked private, local, reserved or non-public address: ${address}. ` +
        "Set MCP_ALLOW_PRIVATE_NETWORK=true only if this access is intentional.",
    );
  }
}

export async function validateHostname(hostname: string, config: AppConfig): Promise<void> {
  const literal = hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(literal)) {
    assertPublicAddress(literal, config);
    return;
  }

  let addresses: dns.LookupAddress[];
  try {
    addresses = await dns.promises.lookup(hostname, { all: true, verbatim: true });
  } catch (error) {
    throw new Error(`System DNS lookup failed for ${hostname}: ${errorMessage(error)}`);
  }

  if (addresses.length === 0) {
    throw new Error(`System DNS returned no addresses for ${hostname}`);
  }
  for (const { address } of addresses) assertPublicAddress(address, config);
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function redactSensitiveHeaders(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).filter(([name]) => name.toLowerCase() !== "set-cookie"),
  );
}
