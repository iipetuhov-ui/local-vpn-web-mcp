import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const directory = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.resolve(directory, "../dist/index.js");
const port = 20_000 + Math.floor(Math.random() * 20_000);
const token = "http-smoke-test-token-32-characters-long";
const url = `http://127.0.0.1:${port}/mcp`;
const child = spawn(process.execPath, [serverPath], {
  env: {
    ...process.env,
    ELECTRON_RUN_AS_NODE: "1",
    MCP_TRANSPORT: "http",
    MCP_HTTP_HOST: "127.0.0.1",
    MCP_HTTP_PORT: String(port),
    MCP_AUTH_TOKEN: token,
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let stderr = "";
child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });

async function waitForHealth() {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`HTTP server exited: ${stderr}`);
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`);
      if (response.ok) return;
    } catch {
      // Wait for the listener.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`HTTP server did not become healthy: ${stderr}`);
}

let client;
try {
  await waitForHealth();
  const unauthorized = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  assert.equal(unauthorized.status, 401);

  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
  });
  client = new Client({ name: "local-vpn-web-mcp-http-smoke", version: "1.0.0" });
  await client.connect(transport);
  const { tools } = await client.listTools();
  assert.equal(tools.length, 5);
  const status = await client.callTool({ name: "network_status", arguments: { includePublicIp: false } });
  assert.notEqual(status.isError, true);
  console.log("HTTP smoke test passed: health, bearer auth, MCP initialize, tools/list and tools/call");
} finally {
  if (client) await client.close().catch(() => {});
  if (child.exitCode === null) {
    const exited = once(child, "exit");
    child.kill("SIGTERM");
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 3000))]);
    if (child.exitCode === null) child.kill("SIGKILL");
  }
}
