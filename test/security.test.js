import test from "node:test";
import assert from "node:assert/strict";
import {
  isDomainAllowed,
  isPrivateOrNonPublicAddress,
  parseAndValidateUrl,
} from "../dist/security.js";
import { headersAfterRedirect, sanitizeRequestHeaders } from "../dist/network.js";
import { extractPage, normalizeText, truncateText } from "../dist/format.js";

const config = {
  allowPrivateNetwork: false,
  allowedDomains: [],
  maxResponseBytes: 2000,
  maxRequestBodyBytes: 1000,
  maxOutputChars: 1000,
  requestTimeoutMs: 5000,
  maxRedirects: 5,
  ipCheckUrl: "https://api.ipify.org?format=json",
  userAgent: "test-agent",
};

test("public IPs pass and local/reserved IPs are blocked", () => {
  for (const address of ["1.1.1.1", "8.8.8.8", "2606:4700:4700::1111"]) {
    assert.equal(isPrivateOrNonPublicAddress(address), false, address);
  }
  for (const address of [
    "0.0.0.0", "10.0.0.1", "100.64.0.1", "127.0.0.1", "169.254.1.1",
    "172.16.0.1", "192.168.1.1", "198.18.0.1", "224.0.0.1", "255.255.255.255",
    "::", "::1", "fe80::1", "fc00::1", "::ffff:127.0.0.1", "not-an-ip",
  ]) {
    assert.equal(isPrivateOrNonPublicAddress(address), true, address);
  }
});

test("domain allowlist supports exact names and wildcard subdomains", () => {
  const rules = ["example.com", "*.trusted.org"];
  assert.equal(isDomainAllowed("example.com", rules), true);
  assert.equal(isDomainAllowed("EXAMPLE.COM.", rules), true);
  assert.equal(isDomainAllowed("api.example.com", rules), false);
  assert.equal(isDomainAllowed("a.trusted.org", rules), true);
  assert.equal(isDomainAllowed("trusted.org", rules), false);
  assert.equal(isDomainAllowed("notexample.com", rules), false);
});

test("URL policy rejects unsafe protocols, credentials and private literals", () => {
  assert.equal(parseAndValidateUrl("https://example.com/a", config).hostname, "example.com");
  assert.throws(() => parseAndValidateUrl("file:///C:/Windows/win.ini", config), /Only http/);
  assert.throws(() => parseAndValidateUrl("https://user:pass@example.com", config), /Credentials/);
  assert.throws(() => parseAndValidateUrl("http://127.0.0.1", config), /Blocked/);
  assert.throws(
    () => parseAndValidateUrl("https://other.org", { ...config, allowedDomains: ["example.com"] }),
    /not in MCP_ALLOWED_DOMAINS/,
  );
});

test("request headers cannot override transport framing", () => {
  const headers = sanitizeRequestHeaders({
    Host: "attacker.local",
    "Content-Length": "999",
    Authorization: "Bearer test",
    "X-Test": "ok",
  }, "fallback-agent");
  assert.equal(headers.host, undefined);
  assert.equal(headers["content-length"], undefined);
  assert.equal(headers.authorization, "Bearer test");
  assert.equal(headers["x-test"], "ok");
  assert.equal(headers["user-agent"], "fallback-agent");
});

test("cross-origin redirects strip credentials and POST-to-GET strips content headers", () => {
  const original = { authorization: "Bearer secret", cookie: "a=b", "content-type": "application/json", "x-test": "ok" };
  assert.deepEqual(
    headersAfterRedirect(original, new URL("https://a.example"), new URL("https://b.example"), true),
    { "x-test": "ok" },
  );
  assert.deepEqual(
    headersAfterRedirect(original, new URL("https://a.example"), new URL("https://a.example/next"), false),
    original,
  );
});

test("HTML extraction removes scripts, preserves text and resolves links", () => {
  const page = extractPage(
    `<html><head><title> Test title </title><script>bad()</script></head><body><h1>Hello</h1><p>World</p><a href="/next"> Next page </a></body></html>`,
    "https://example.com/base",
  );
  assert.equal(page.title, "Test title");
  assert.match(page.text, /Hello/);
  assert.match(page.text, /World/);
  assert.doesNotMatch(page.text, /bad\(\)/);
  assert.deepEqual(page.links, [{ text: "Next page", url: "https://example.com/next" }]);
});

test("text normalization and truncation are bounded", () => {
  assert.equal(normalizeText("  a   b  \n\n\n\n c "), "a b\n\nc");
  assert.deepEqual(truncateText("abc", 3), { text: "abc", truncated: false });
  assert.equal(truncateText("abcdef", 3).truncated, true);
});
