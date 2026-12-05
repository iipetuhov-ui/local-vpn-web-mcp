import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const directory = path.dirname(fileURLToPath(import.meta.url));
const launcherPath = path.resolve(directory, "../start.cmd");
const transport = new StdioClientTransport({
  command: process.env.ComSpec || "cmd.exe",
  args: ["/d", "/c", launcherPath],
  stderr: "inherit",
});
const client = new Client({ name: "local-vpn-web-mcp-smoke", version: "1.0.0" });

function content(result) {
  return result.content.find((item) => item.type === "text")?.text ?? "";
}

try {
  await client.connect(transport);
  const { tools } = await client.listTools();
  assert.deepEqual(
    tools.map((tool) => tool.name).sort(),
    ["dns_lookup", "fetch_page", "http_request", "network_status", "web_search"],
  );
  console.log(`MCP tools: ${tools.map((tool) => tool.name).join(", ")}`);

  const online = process.env.MCP_SMOKE_ONLINE === "1";
  const status = await client.callTool({
    name: "network_status",
    arguments: { includePublicIp: online },
  });
  assert.notEqual(status.isError, true, content(status));
  console.log("network_status:", content(status));

  if (online) {
    const dns = await client.callTool({
      name: "dns_lookup",
      arguments: { hostname: "example.com", type: "A" },
    });
    assert.notEqual(dns.isError, true, content(dns));
    console.log("dns_lookup:", content(dns));

    const page = await client.callTool({
      name: "fetch_page",
      arguments: { url: "https://example.com", maxChars: 2000, includeLinks: true },
    });
    assert.notEqual(page.isError, true, content(page));
    assert.match(content(page), /Example Domain/);
    console.log("fetch_page: Example Domain loaded successfully");

    const search = await client.callTool({
      name: "web_search",
      arguments: { query: "Model Context Protocol", maxResults: 3 },
    });
    assert.notEqual(search.isError, true, content(search));
    console.log("web_search:", content(search));
  }
  console.log("Smoke test passed");
} finally {
  await client.close();
}
