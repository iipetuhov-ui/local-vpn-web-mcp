export interface AppConfig {
  allowPrivateNetwork: boolean;
  allowedDomains: string[];
  maxResponseBytes: number;
  maxRequestBodyBytes: number;
  maxOutputChars: number;
  requestTimeoutMs: number;
  maxRedirects: number;
  proxyUrl?: string;
  ipCheckUrl: string;
  userAgent: string;
}

function integerFromEnv(
  name: string,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${name} must be an integer between ${minimum} and ${maximum}`);
  }
  return value;
}

function booleanFromEnv(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  if (["1", "true", "yes", "on"].includes(raw.toLowerCase())) return true;
  if (["0", "false", "no", "off"].includes(raw.toLowerCase())) return false;
  throw new Error(`${name} must be true or false`);
}

function validateProxy(raw: string | undefined): string | undefined {
  if (!raw?.trim()) return undefined;
  const url = new URL(raw);
  if (!["http:", "https:", "socks5:"].includes(url.protocol)) {
    throw new Error("MCP_PROXY_URL supports http, https and socks5 URLs");
  }
  return url.toString();
}

export function loadConfig(): AppConfig {
  const allowedDomains = (process.env.MCP_ALLOWED_DOMAINS ?? "")
    .split(",")
    .map((domain) => domain.trim().toLowerCase())
    .filter(Boolean);

  return {
    allowPrivateNetwork: booleanFromEnv("MCP_ALLOW_PRIVATE_NETWORK", false),
    allowedDomains,
    maxResponseBytes: integerFromEnv("MCP_MAX_RESPONSE_BYTES", 2_000_000, 1_024, 50_000_000),
    maxRequestBodyBytes: integerFromEnv("MCP_MAX_REQUEST_BODY_BYTES", 1_000_000, 1_024, 10_000_000),
    maxOutputChars: integerFromEnv("MCP_MAX_OUTPUT_CHARS", 50_000, 500, 500_000),
    requestTimeoutMs: integerFromEnv("MCP_REQUEST_TIMEOUT_MS", 30_000, 1_000, 120_000),
    maxRedirects: integerFromEnv("MCP_MAX_REDIRECTS", 5, 0, 20),
    proxyUrl: validateProxy(process.env.MCP_PROXY_URL),
    ipCheckUrl: process.env.MCP_IP_CHECK_URL || "https://api.ipify.org?format=json",
    userAgent: process.env.MCP_USER_AGENT || "local-vpn-web-mcp/1.0",
  };
}
