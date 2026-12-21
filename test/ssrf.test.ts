import test from "node:test";
import assert from "node:assert/strict";
import { isPrivateIp, validateUrlSyntax } from "../src/ssrf.js";

test("isPrivateIp blocks private, loopback, link-local, and mapped IPv6 addresses", () => {
  const blocked = [
    "127.0.0.1",
    "127.255.255.254",
    "10.0.0.1",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254",
    "0.0.0.0",
    "100.64.0.1",
    "::1",
    "::",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    "::ffff:169.254.169.254",
  ];
  for (const ip of blocked) {
    assert.equal(isPrivateIp(ip), true, `expected ${ip} to be blocked`);
  }
});

test("isPrivateIp allows public IPv4 and IPv6 addresses", () => {
  const allowed = ["1.1.1.1", "8.8.8.8", "76.76.21.21", "2606:4700:4700::1111"];
  for (const ip of allowed) {
    assert.equal(isPrivateIp(ip), false, `expected ${ip} to be allowed`);
  }
});

test("validateUrlSyntax rejects non-http(s), localhost, internal hosts, and credentials", () => {
  assert.equal(validateUrlSyntax("file:///etc/passwd").ok, false);
  assert.equal(validateUrlSyntax("javascript:alert(1)").ok, false);
  assert.equal(validateUrlSyntax("http://localhost:3000").ok, false);
  assert.equal(validateUrlSyntax("http://127.0.0.1:8080").ok, false);
  assert.equal(validateUrlSyntax("http://169.254.169.254/latest/meta-data").ok, false);
  assert.equal(validateUrlSyntax("http://metadata.google.internal").ok, false);
  assert.equal(validateUrlSyntax("https://user:pass@example.com").ok, false);
  assert.equal(validateUrlSyntax("http://[::1]/").ok, false);
});

test("validateUrlSyntax normalizes bare public domains to https", () => {
  const res = validateUrlSyntax("xclusivs.vercel.app");
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.url.toString(), "https://xclusivs.vercel.app/");
  }
});
