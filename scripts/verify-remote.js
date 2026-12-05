import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const url = process.env.MCP_REMOTE_URL;
const token = process.env.MCP_AUTH_TOKEN;
if (!url || !token) throw new Error("Set MCP_REMOTE_URL and MCP_AUTH_TOKEN");

const transport = new StreamableHTTPClientTransport(new URL(url), {
  requestInit: { headers: { authorization: `Bearer ${token}` } },
});
const client = new Client({ name: "local-vpn-web-mcp-remote-check", version: "1.0.0" });
try {
  await client.connect(transport);
  const { tools } = await client.listTools();
  const status = await client.callTool({ name: "network_status", arguments: { includePublicIp: true } });
  const page = await client.callTool({
    name: "fetch_page",
    arguments: { url: "https://example.com", maxChars: 2000, includeLinks: false },
  });
  console.log(JSON.stringify({ tools: tools.map((tool) => tool.name), status: status.content, page: page.content }, null, 2));
  if (status.isError || page.isError) process.exitCode = 1;
} finally {
  await client.close();
}
