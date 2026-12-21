import dns from "node:dns/promises";
import net from "node:net";

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata.google.internal",
  "metadata",
]);

export interface UrlValidationResult {
  ok: true;
  url: URL;
}

export interface UrlValidationError {
  ok: false;
  reason: string;
}

export function validateUrlSyntax(raw: string): UrlValidationResult | UrlValidationError {
  const trimmed = (raw || "").trim();
  if (!trimmed) {
    return { ok: false, reason: "Please enter a website URL." };
  }
  if (trimmed.length > 2048) {
    return { ok: false, reason: "URL is too long." };
  }

  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate)) {
    candidate = "https://" + candidate;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, reason: "Enter a valid website address (for example, https://example.com)." };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, reason: "Only http:// and https:// websites can be checked." };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, reason: "URLs with embedded usernames or passwords are not allowed." };
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) {
    return { ok: false, reason: "Website URL must include a valid hostname." };
  }

  if (
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".home.arpa")
  ) {
    return { ok: false, reason: "Private or local network addresses cannot be checked." };
  }

  // Strip IPv6 brackets if present
  const bareHost = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
  if (net.isIP(bareHost)) {
    if (isPrivateIp(bareHost)) {
      return { ok: false, reason: "Private or reserved IP addresses cannot be checked." };
    }
  } else if (!host.includes(".")) {
    return { ok: false, reason: "Enter a public domain name (for example, example.com)." };
  }

  return { ok: true, url: parsed };
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let num = 0;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const val = Number(part);
    if (val < 0 || val > 255) return null;
    num = (num << 8) + val;
  }
  return num >>> 0;
}

function inCidr4(ipInt: number, base: string, prefix: number): boolean {
  const baseInt = ipv4ToInt(base);
  if (baseInt === null) return false;
  const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

export function isPrivateIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  if (net.isIPv4(normalized)) {
    const n = ipv4ToInt(normalized);
    if (n === null) return true;
    return (
      inCidr4(n, "0.0.0.0", 8) ||
      inCidr4(n, "10.0.0.0", 8) ||
      inCidr4(n, "100.64.0.0", 10) ||
      inCidr4(n, "127.0.0.0", 8) ||
      inCidr4(n, "169.254.0.0", 16) ||
      inCidr4(n, "172.16.0.0", 12) ||
      inCidr4(n, "192.0.0.0", 24) ||
      inCidr4(n, "192.0.2.0", 24) ||
      inCidr4(n, "192.168.0.0", 16) ||
      inCidr4(n, "198.51.100.0", 24) ||
      inCidr4(n, "203.0.113.0", 24) ||
      inCidr4(n, "224.0.0.0", 4) ||
      inCidr4(n, "240.0.0.0", 4)
    );
  }

  if (net.isIPv6(normalized)) {
    // Handle IPv4-mapped IPv6 like ::ffff:127.0.0.1 or ::ffff:7f00:1
    const mappedMatch = normalized.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mappedMatch) {
      return isPrivateIp(mappedMatch[1]);
    }
    const mappedHex = normalized.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (mappedHex) {
      const hi = parseInt(mappedHex[1], 16);
      const lo = parseInt(mappedHex[2], 16);
      const ipv4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
      return isPrivateIp(ipv4);
    }

    if (normalized === "::" || normalized === "::1") return true;
    // Unique local fc00::/7 (fc.. or fd..)
    if (/^f[cd][0-9a-f]{2}:/.test(normalized)) return true;
    // Link-local fe80::/10 (fe80..febf)
    if (/^fe[89ab][0-9a-f]:/.test(normalized)) return true;
    // Multicast ff00::/8
    if (/^ff[0-9a-f]{2}:/.test(normalized)) return true;
    // Documentation 2001:db8::/32
    if (/^2001:0?db8:/.test(normalized)) return true;
    return false;
  }

  // Unknown format -> block safely
  return true;
}

export async function validatePublicUrl(raw: string): Promise<UrlValidationResult | UrlValidationError> {
  const syntax = validateUrlSyntax(raw);
  if (!syntax.ok) return syntax;

  const host = syntax.url.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host)) {
    return isPrivateIp(host)
      ? { ok: false, reason: "Private or reserved IP addresses cannot be checked." }
      : syntax;
  }

  try {
    const records = await dns.lookup(host, { all: true, verbatim: true });
    if (!records || records.length === 0) {
      return { ok: false, reason: "Could not resolve that domain name." };
    }
    for (const rec of records) {
      if (isPrivateIp(rec.address)) {
        return { ok: false, reason: "That domain resolves to a private network address and cannot be checked." };
      }
    }
  } catch {
    return { ok: false, reason: "Could not reach or resolve that domain name. Check the spelling and try again." };
  }

  return syntax;
}
