import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import { NetworkClient } from "../dist/network.js";

function config(allowPrivateNetwork = true) {
  return {
    allowPrivateNetwork,
    allowedDomains: [],
    maxResponseBytes: 1024,
    maxRequestBodyBytes: 1024,
    maxOutputChars: 1000,
    requestTimeoutMs: 5000,
    maxRedirects: 5,
    ipCheckUrl: "https://api.ipify.org?format=json",
    userAgent: "integration-test",
  };
}

async function createServer() {
  const server = http.createServer(async (request, response) => {
    if (request.url === "/redirect") {
      response.writeHead(302, { location: "/echo" });
      response.end();
      return;
    }
    if (request.url === "/large") {
      response.writeHead(200, { "content-type": "text/plain" });
      response.end("x".repeat(4096));
      return;
    }
    if (request.url === "/echo") {
      let body = "";
      for await (const chunk of request) body += chunk;
      response.writeHead(200, { "content-type": "application/json", "set-cookie": "secret=hidden" });
      response.end(JSON.stringify({ method: request.method, body, userAgent: request.headers["user-agent"] }));
      return;
    }
    response.writeHead(404).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  return { server, origin: `http://127.0.0.1:${address.port}` };
}

test("NetworkClient follows validated redirects and removes set-cookie output", async (t) => {
  const { server, origin } = await createServer();
  const client = new NetworkClient(config());
  t.after(async () => {
    await client.close();
    server.close();
    await once(server, "close");
  });

  const response = await client.request({ url: `${origin}/redirect` });
  assert.equal(response.status, 200);
  assert.equal(response.redirects.length, 1);
  assert.equal(response.headers["set-cookie"], undefined);
  assert.equal(JSON.parse(response.bytes.toString()).userAgent, "integration-test");
});

test("NetworkClient bounds streamed response bytes", async (t) => {
  const { server, origin } = await createServer();
  const client = new NetworkClient(config());
  t.after(async () => {
    await client.close();
    server.close();
    await once(server, "close");
  });

  const response = await client.request({ url: `${origin}/large` });
  assert.equal(response.bytes.length, 1024);
  assert.equal(response.bytesTruncated, true);
});

test("NetworkClient blocks private targets by default", async () => {
  const client = new NetworkClient(config(false));
  try {
    await assert.rejects(client.request({ url: "http://127.0.0.1/" }), /Blocked/);
  } finally {
    await client.close();
  }
});
