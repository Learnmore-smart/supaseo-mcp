import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { DEFAULT_TIMEOUT_MS, HTML_PAGE_CAP_BYTES, MAX_REDIRECTS, USER_AGENT } from "../constants.js";

export interface FetchResult {
  status: number;
  headers: Record<string, string>;
  body: string;
  finalUrl: string;
}

export type FetchFn = (url: string) => Promise<FetchResult>;

export class SafeFetchError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = "SafeFetchError";
  }
}

const INTRANET_SUFFIXES = [
  ".local",
  ".internal",
  ".localhost",
  ".home.arpa",
  ".corp",
  ".lan",
];

function ipv4Parts(ip: string): number[] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  if (parts.some((p) => p === "" || (p.length > 1 && p.startsWith("0")))) {
    return null;
  }
  return nums;
}

function isPrivateV4(nums: number[]): boolean {
  const [a, b, c] = nums;
  if (a === 0) return true;
  if (a === 10) return true;
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CG-NAT 100.64/10
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // 192.0.0/24 + 192.0.2/24
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100/24 documentation
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113/24 documentation
  if (a >= 224) return true; // multicast 224/4 + reserved 240/4 + broadcast
  return false;
}

function parseIpv6(ip: string): number[] | null {
  // Expand IPv6 into 8 hextets; handles "::" compression. Returns null when invalid.
  let input = ip.toLowerCase();
  let mappedV4: number[] | null = null;
  const v4Match = input.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4Match) {
    const v4 = ipv4Parts(v4Match[1]);
    if (!v4) return null;
    mappedV4 = v4;
    const hex =
      ((v4[0] << 8) | v4[1]).toString(16) + ":" + ((v4[2] << 8) | v4[3]).toString(16);
    input = input.slice(0, input.length - v4Match[1].length) + hex;
  }
  const halves = input.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] === "" ? [] : halves[0].split(":");
  const right =
    halves.length === 2 ? (halves[1] === "" ? [] : halves[1].split(":")) : [];
  if (halves.length === 1 && left.length !== 8) return null;
  const total = left.length + right.length;
  if (total > 8) return null;
  const hextets: number[] = [];
  for (const h of left) {
    const n = parseInt(h, 16);
    if (!/^[0-9a-f]{1,4}$/.test(h) || Number.isNaN(n)) return null;
    hextets.push(n);
  }
  if (halves.length === 2) {
    while (hextets.length < 8 - right.length) hextets.push(0);
  }
  for (const h of right) {
    const n = parseInt(h, 16);
    if (!/^[0-9a-f]{1,4}$/.test(h) || Number.isNaN(n)) return null;
    hextets.push(n);
  }
  if (hextets.length !== 8) return null;
  return hextets;
}

export function isPublicIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ipv4Parts(ip);
    if (!parts) return false;
    return !isPrivateV4(parts);
  }
  if (net.isIPv6(ip)) {
    const h = parseIpv6(ip);
    if (!h) return false;
    const [h0, h1] = h;
    // :: unspecified and ::1 loopback (all hextets zero, last 0 or 1)
    const allZero = h.every((x) => x === 0);
    if (allZero) return false;
    if (h.slice(0, 7).every((x) => x === 0) && h[7] === 1) return false;
    // IPv4-mapped ::ffff:x.x.x.x
    if (h.slice(0, 5).every((x) => x === 0) && h[5] === 0xffff) {
      const v4 = [(h[6] >> 8) & 0xff, h[6] & 0xff, (h[7] >> 8) & 0xff, h[7] & 0xff];
      if (isPrivateV4(v4)) return false;
      return true;
    }
    if ((h0 & 0xfe00) === 0xfc00) return false; // fc00::/7 ULA
    if ((h0 & 0xffc0) === 0xfe80) return false; // fe80::/10 link-local
    if ((h0 & 0xff00) === 0xff00) return false; // ff00::/8 multicast
    if (h0 === 0x2001 && h1 === 0x0db8) return false; // 2001:db8::/32 documentation
    return true;
  }
  return false;
}

export function validatePublicHostname(hostname: string): string {
  const host = hostname.trim().toLowerCase();
  if (!host) throw new SafeFetchError("Empty hostname", "invalid_host");
  if (net.isIP(host)) {
    throw new SafeFetchError("Raw IP literals are not allowed", "ip_literal");
  }
  if (!host.includes(".")) {
    throw new SafeFetchError("Single-label hostnames are not allowed", "single_label");
  }
  if (host === "localhost" || INTRANET_SUFFIXES.some((s) => host.endsWith(s))) {
    throw new SafeFetchError("Intranet/local hostnames are not allowed", "intranet_host");
  }
  if (!/^[a-z0-9.-]+$/.test(host) || host.includes("..")) {
    throw new SafeFetchError("Invalid hostname", "invalid_host");
  }
  return host;
}

export function normalizeTargetUrl(urlOrDomain: string): URL {
  let input = urlOrDomain.trim();
  if (!input) throw new SafeFetchError("Empty input", "invalid_url");
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(input)) {
    input = "https://" + input;
  }
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new SafeFetchError("Invalid URL", "invalid_url");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new SafeFetchError("Only http(s) URLs are allowed", "invalid_scheme");
  }
  if (url.username || url.password) {
    throw new SafeFetchError("Credentials in URLs are not allowed", "userinfo");
  }
  const isDefaultPort =
    url.port === "" ||
    (url.protocol === "https:" && url.port === "443") ||
    (url.protocol === "http:" && url.port === "80");
  if (!isDefaultPort) {
    throw new SafeFetchError("Custom ports are not allowed", "custom_port");
  }
  url.hostname = validatePublicHostname(url.hostname);
  return url;
}

export interface LookupResult {
  address: string;
  family: number;
}

/**
 * Build a `lookup` callback that pins DNS to pre-validated public IPs.
 * Node 20+/24 Happy Eyeballs (autoSelectFamily) may call lookup with
 * `options.all === true`, which requires an array result — handle both shapes.
 */
export function createPinnedLookup(ips: readonly LookupResult[]) {
  let rr = 0;
  return (
    _hostname: string,
    opts: unknown,
    cb: (err: Error | null, address?: string | LookupResult[], family?: number) => void,
  ) => {
    if (typeof opts === "object" && opts !== null && (opts as { all?: boolean }).all === true) {
      cb(null, ips.map(({ address, family }) => ({ address, family })));
      return;
    }
    const entry = ips[rr % ips.length];
    rr += 1;
    cb(null, entry.address, entry.family);
  };
}

async function resolvePublicIps(hostname: string): Promise<LookupResult[]> {
  let results: LookupResult[];
  try {
    results = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new SafeFetchError(`DNS resolution failed for ${hostname}`, "dns_error");
  }
  if (results.length === 0) {
    throw new SafeFetchError(`DNS resolution failed for ${hostname}`, "dns_error");
  }
  for (const r of results) {
    if (!isPublicIp(r.address)) {
      throw new SafeFetchError(
        `Hostname ${hostname} resolves to non-public IP ${r.address}`,
        "private_ip",
      );
    }
  }
  return results;
}

function requestOnce(
  url: URL,
  ips: LookupResult[],
  timeoutMs: number,
  maxBytes: number,
): Promise<FetchResult> {
  return new Promise((resolve, reject) => {
    const mod = url.protocol === "https:" ? https : http;
    const lookup = createPinnedLookup(ips);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const req = mod.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        path: url.pathname + url.search,
        method: "GET",
        lookup: lookup as never,
        servername: url.hostname,
        host: url.hostname,
        signal: controller.signal,
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "*/*",
          "Accept-Encoding": "identity",
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        let aborted = false;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) {
            aborted = true;
            req.destroy();
            clearTimeout(timer);
            reject(new SafeFetchError("Response too large", "too_large"));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          if (aborted) return;
          clearTimeout(timer);
          const headers: Record<string, string> = {};
          for (const [k, v] of Object.entries(res.headers)) {
            if (typeof v === "string") headers[k.toLowerCase()] = v;
            else if (Array.isArray(v)) headers[k.toLowerCase()] = v.join(", ");
          }
          resolve({
            status: res.statusCode ?? 0,
            headers,
            body: Buffer.concat(chunks).toString("utf8"),
            finalUrl: url.toString(),
          });
        });
        res.on("error", (err) => {
          clearTimeout(timer);
          reject(err);
        });
      },
    );
    req.on("error", (err) => {
      clearTimeout(timer);
      if (controller.signal.aborted) {
        reject(new SafeFetchError("Request timed out", "timeout"));
      } else {
        reject(err);
      }
    });
    req.end();
  });
}

export interface SafeFetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
}

export async function safeFetch(
  input: string,
  opts: SafeFetchOptions = {},
): Promise<FetchResult> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = opts.maxBytes ?? HTML_PAGE_CAP_BYTES;
  const maxRedirects = opts.maxRedirects ?? MAX_REDIRECTS;
  const start = normalizeTargetUrl(input);
  let current = start;
  const startHost = registrableDomain(start.hostname);
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const ips = await resolvePublicIps(current.hostname);
    const res = await requestOnce(current, ips, timeoutMs, maxBytes);
    if ([301, 302, 303, 307, 308].includes(res.status) && res.headers.location) {
      const next = normalizeTargetUrl(new URL(res.headers.location, current).toString());
      if (registrableDomain(next.hostname) !== startHost) {
        throw new SafeFetchError("Redirect to a different domain is not allowed", "cross_domain_redirect");
      }
      current = next;
      continue;
    }
    return { ...res, finalUrl: current.toString() };
  }
  throw new SafeFetchError("Too many redirects", "too_many_redirects");
}


const TWO_LABEL_SUFFIXES = new Set([
  "co.uk", "org.uk", "ac.uk", "com.au", "net.au", "co.jp", "com.cn", "com.hk",
  "com.tw", "com.sg", "com.br", "com.mx", "co.nz", "co.kr", "co.in", "co.za",
  "com.tr", "co.id", "com.my", "com.vn", "com.ph", "com.pl", "com.es",
]);

export function registrableDomain(hostname: string): string {
  const parts = hostname.toLowerCase().split(".");
  if (parts.length <= 2) return hostname.toLowerCase();
  const lastTwo = parts.slice(-2).join(".");
  if (TWO_LABEL_SUFFIXES.has(lastTwo)) {
    return parts.slice(-3).join(".");
  }
  return lastTwo;
}

/** HTTP-first fallback helper: try HTTPS, and if the connection itself fails, retry plain HTTP. */
export async function safeFetchWithHttpFallback(
  input: string,
  opts: SafeFetchOptions = {},
): Promise<FetchResult> {
  try {
    return await safeFetch(input, opts);
  } catch (err) {
    const url = normalizeTargetUrl(input);
    if (
      url.protocol === "https:" &&
      err instanceof Error &&
      !(err instanceof SafeFetchError && (err.code === "private_ip" || err.code === "too_large" || err.code === "timeout" || err.code === "dns_error"))
    ) {
      url.protocol = "http:";
      return safeFetch(url.toString(), opts);
    }
    throw err;
  }
}
