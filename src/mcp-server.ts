import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { AppConfig } from "./config.js";
import type { NetworkClient } from "./network.js";
import { dnsLookup, fetchPage, httpRequest, networkStatus, webSearch } from "./tools.js";
import { errorMessage } from "./security.js";

export function createMcpServer(network: NetworkClient, config: AppConfig): McpServer {
  const server = new McpServer(
    { name: "local-vpn-web-mcp", version: "1.0.0" },
    {
      instructions:
        "Use this server's tools for web searches, page reads and HTTP/API requests that must originate " +
        "from the machine running this MCP server, with its current VPN route, public IP and system DNS. " +
        "These tools do not reroute a remote model's own built-in browsing. Do not claim identical browser " +
        "cookies or fingerprint. In local stdio mode the execution host is the user's PC; in remote HTTP " +
        "mode it is the remote server.",
    },
  );

  function result(value: unknown) {
    return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
  }

  function failure(error: unknown) {
    let message = errorMessage(error);
    if (config.proxyUrl) message = message.split(config.proxyUrl).join("[redacted proxy URL]");
    message = message.replace(/\/\/[^\s/@]+:[^\s/@]+@/g, "//[redacted]@");
    return { content: [{ type: "text" as const, text: `Error: ${message}` }], isError: true };
  }

  async function handle(operation: () => Promise<unknown>) {
    try {
      return result(await operation());
    } catch (error) {
      return failure(error);
    }
  }

  const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;

  server.registerTool(
    "network_status",
    {
      title: "Inspect execution-host network route",
      description:
        "Show the MCP execution host's network interfaces, system DNS servers and route mode. Optionally query an IP echo service through the same VPN/proxy route to verify its public IP.",
      inputSchema: { includePublicIp: z.boolean().default(false) },
      annotations: readOnly,
    },
    async ({ includePublicIp }) => handle(() => networkStatus(network, includePublicIp)),
  );

  server.registerTool(
    "dns_lookup",
    {
      title: "Resolve DNS through the execution host",
      description:
        "Resolve A/AAAA records with the execution host's operating system resolver (matching its VPN DNS behavior), or query CNAME, MX, TXT and NS records through configured DNS servers.",
      inputSchema: {
        hostname: z.string().min(1).max(253),
        type: z.enum(["A", "AAAA", "CNAME", "MX", "TXT", "NS"]).default("A"),
      },
      annotations: readOnly,
    },
    async ({ hostname, type }) => handle(() => dnsLookup(network, hostname, type)),
  );

  server.registerTool(
    "web_search",
    {
      title: "Search the web from the execution host",
      description:
        "Search DuckDuckGo from the machine running this MCP server through its current VPN, IP and DNS. Returns titles, URLs and snippets. Use fetch_page to read a result.",
      inputSchema: {
        query: z.string().min(1).max(500),
        maxResults: z.number().int().min(1).max(20).default(10),
      },
      annotations: readOnly,
    },
    async ({ query, maxResults }) => handle(() => webSearch(network, query, maxResults)),
  );

  server.registerTool(
    "fetch_page",
    {
      title: "Read a web page from the execution host",
      description:
        "Fetch an HTTP(S) page through the MCP execution host's VPN and system DNS. Extracts readable text and links without executing page JavaScript. Also supports plain text and JSON responses.",
      inputSchema: {
        url: z.string().url().max(8192),
        maxChars: z.number().int().min(500).max(500_000).default(30_000),
        includeLinks: z.boolean().default(true),
      },
      annotations: readOnly,
    },
    async ({ url, maxChars, includeLinks }) => handle(() => fetchPage(network, url, maxChars, includeLinks)),
  );

  server.registerTool(
    "http_request",
    {
      title: "Make an HTTP/API request from the execution host",
      description:
        "Make an HTTP(S) request through the MCP execution host's VPN and DNS. Supports methods, headers and request bodies for APIs. Redirects are validated; credentials are stripped on cross-origin redirects. Use only actions authorized by the user.",
      inputSchema: {
        url: z.string().url().max(8192),
        method: z.enum(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]).default("GET"),
        headers: z.record(z.string(), z.string()).default({}),
        body: z.string().max(config.maxRequestBodyBytes).optional(),
        timeoutMs: z.number().int().min(1000).max(config.requestTimeoutMs).default(config.requestTimeoutMs),
        responseFormat: z.enum(["auto", "text", "base64"]).default("auto"),
        maxChars: z.number().int().min(500).max(config.maxOutputChars).default(30_000),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    },
    async (input) => handle(() => httpRequest(network, input)),
  );

  return server;
}
