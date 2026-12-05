#!/usr/bin/env node
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig } from "./config.js";
import { NetworkClient } from "./network.js";
import { createMcpServer } from "./mcp-server.js";
import { errorMessage } from "./security.js";

const config = loadConfig();
const network = new NetworkClient(config);
let stdioServer: McpServer | undefined;
let closeHttp: (() => Promise<void>) | undefined;
let shuttingDown = false;

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  await closeHttp?.();
  await network.close();
  await stdioServer?.close();
}

process.once("SIGINT", () => void shutdown().then(() => process.exit(0)));
process.once("SIGTERM", () => void shutdown().then(() => process.exit(0)));

try {
  const transportMode = process.env.MCP_TRANSPORT || "stdio";
  if (transportMode === "http") {
    const { startHttpServer } = await import("./http.js");
    closeHttp = await startHttpServer(() => createMcpServer(network, config));
  } else if (transportMode === "stdio") {
    stdioServer = createMcpServer(network, config);
    await stdioServer.connect(new StdioServerTransport());
    console.error("local-vpn-web-mcp ready: using this PC's network, VPN route and system DNS");
  } else {
    throw new Error("MCP_TRANSPORT must be stdio or http");
  }
} catch (error) {
  console.error(`Failed to start local-vpn-web-mcp: ${errorMessage(error)}`);
  await network.close();
  process.exitCode = 1;
}
