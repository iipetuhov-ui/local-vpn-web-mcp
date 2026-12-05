import { createHash, timingSafeEqual } from "node:crypto";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

interface HttpOptions {
  host: string;
  port: number;
  authToken: string;
  bodyLimitBytes: number;
}

function integerFromEnv(name: string, fallback: number, minimum: number, maximum: number): number {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${name} must be an integer between ${minimum} and ${maximum}`);
  }
  return value;
}

function loadHttpOptions(): HttpOptions {
  const authToken = process.env.MCP_AUTH_TOKEN ?? "";
  if (authToken.length < 32) {
    throw new Error("MCP_AUTH_TOKEN is required in HTTP mode and must contain at least 32 characters");
  }
  return {
    host: process.env.MCP_HTTP_HOST || "127.0.0.1",
    port: integerFromEnv("MCP_HTTP_PORT", 8769, 1, 65535),
    authToken,
    bodyLimitBytes: integerFromEnv("MCP_HTTP_BODY_LIMIT_BYTES", 1_100_000, 1_024, 11_000_000),
  };
}

function tokensEqual(presented: string, expected: string): boolean {
  const left = createHash("sha256").update(presented).digest();
  const right = createHash("sha256").update(expected).digest();
  return timingSafeEqual(left, right);
}

function sendJson(response: ServerResponse, status: number, value: unknown, extraHeaders: Record<string, string> = {}) {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    ...extraHeaders,
  });
  response.end(body);
}

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

async function parseJsonBody(request: IncomingMessage, limit: number): Promise<unknown> {
  const contentType = request.headers["content-type"] ?? "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    throw new HttpError(415, "Content-Type must be application/json");
  }

  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.from(chunk);
    size += buffer.length;
    if (size > limit) {
      request.resume();
      throw new HttpError(413, `JSON body exceeds ${limit} bytes`);
    }
    chunks.push(buffer);
  }
  if (size === 0) throw new HttpError(400, "JSON request body is required");
  try {
    return JSON.parse(Buffer.concat(chunks, size).toString("utf8")) as unknown;
  } catch {
    throw new HttpError(400, "Malformed JSON request body");
  }
}

export async function startHttpServer(createMcpServer: () => McpServer): Promise<() => Promise<void>> {
  const options = loadHttpOptions();
  const activeServers = new Set<McpServer>();

  const httpServer = http.createServer(async (request, response) => {
    response.setHeader("cache-control", "no-store");
    response.setHeader("x-content-type-options", "nosniff");
    try {
      const path = new URL(request.url ?? "/", "http://localhost").pathname;
      if (path === "/health" && request.method === "GET") {
        sendJson(response, 200, { status: "ok", service: "local-vpn-web-mcp", transport: "streamable-http" });
        return;
      }
      if (path !== "/mcp") {
        sendJson(response, 404, { error: "Not found" });
        return;
      }

      const authorization = request.headers.authorization ?? "";
      const presentedToken = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
      if (!presentedToken || !tokensEqual(presentedToken, options.authToken)) {
        sendJson(response, 401, { error: "Unauthorized" }, { "www-authenticate": "Bearer" });
        return;
      }

      const body = request.method === "POST" ? await parseJsonBody(request, options.bodyLimitBytes) : undefined;
      const mcpServer = createMcpServer();
      activeServers.add(mcpServer);
      try {
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
        await mcpServer.connect(transport);
        await transport.handleRequest(request, response, body);
      } finally {
        activeServers.delete(mcpServer);
        await mcpServer.close();
      }
    } catch (error) {
      if (response.headersSent) {
        response.end();
        return;
      }
      const status = error instanceof HttpError ? error.status : 500;
      const message = error instanceof HttpError ? error.message : "Internal server error";
      sendJson(response, status, { error: message });
    }
  });

  httpServer.headersTimeout = 15_000;
  httpServer.requestTimeout = 130_000;
  httpServer.keepAliveTimeout = 5_000;
  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(options.port, options.host, () => {
      httpServer.off("error", reject);
      resolve();
    });
  });
  console.error(`local-vpn-web-mcp HTTP listening on ${options.host}:${options.port}`);

  return async () => {
    const closed = new Promise<void>((resolve, reject) => {
      httpServer.close((error) => error ? reject(error) : resolve());
    });
    await Promise.all([...activeServers].map((server) => server.close()));
    await closed;
  };
}
