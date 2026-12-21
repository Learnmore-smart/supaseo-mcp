import { describe, it, expect } from "vitest";
import { isPublicIp, validatePublicHostname, normalizeTargetUrl, SafeFetchError, createPinnedLookup } from "../src/net/safe-fetch.js";

describe("createPinnedLookup (Node 20+/24 Happy Eyeballs)", () => {
  const ips = [
    { address: "93.184.216.34", family: 4 },
    { address: "2606:2800:220:1:248:1893:25c8:1946", family: 6 },
  ];

  it("returns an array of {address, family} when options.all is true", () => {
    const lookup = createPinnedLookup(ips);
    let result: unknown = null;
    lookup("example.com", { all: true }, (_err, address) => {
      result = address;
    });
    expect(Array.isArray(result)).toBe(true);
    expect(result).toEqual(ips.map(({ address, family }) => ({ address, family })));
    // every entry must have both fields defined — regression for ERR_INVALID_IP_ADDRESS undefined
    for (const entry of result as { address?: string; family?: number }[]) {
      expect(entry.address).toBeDefined();
      expect(entry.family).toBeDefined();
    }
  });

  it("returns a single address/family when options.all is false or undefined", () => {
    for (const opts of [{ all: false }, undefined]) {
      const lookup = createPinnedLookup(ips);
      let address: unknown = null;
      let family: unknown = null;
      lookup("example.com", opts, (_err, a, f) => {
        address = a;
        family = f;
      });
      expect(typeof address).toBe("string");
      expect(family).toBe(4);
    }
  });

  it("round-robins single-result lookups across pinned ips", () => {
    const lookup = createPinnedLookup(ips);
    const seen: string[] = [];
    for (let i = 0; i < 2; i++) {
      lookup("example.com", undefined, (_err, a) => seen.push(a as string));
    }
    expect(seen).toEqual([ips[0].address, ips[1].address]);
  });
});

describe("isPublicIp — IPv4", () => {
  it("rejects private/loopback/link-local/CG-NAT/reserved ranges", () => {
    const bad = [
      "0.0.0.0",
      "0.1.2.3",
      "10.0.0.1",
      "10.255.255.255",
      "127.0.0.1",
      "127.5.5.5",
      "169.254.1.1",
      "172.16.0.1",
      "172.31.255.255",
      "192.0.0.1",
      "192.0.2.1",
      "192.168.0.1",
      "192.168.255.255",
      "100.64.0.1",
      "100.127.255.255",
      "198.18.0.1",
      "198.19.255.255",
      "198.51.100.1",
      "203.0.113.1",
      "224.0.0.1",
      "240.0.0.1",
      "255.255.255.255",
    ];
    for (const ip of bad) expect(isPublicIp(ip), ip).toBe(false);
  });
  it("accepts public IPs", () => {
    for (const ip of ["8.8.8.8", "1.1.1.1", "172.15.0.1", "172.32.0.1", "100.63.0.1", "93.184.216.34", "203.1.0.1"]) {
      expect(isPublicIp(ip), ip).toBe(true);
    }
  });
  it("documentation-range precision: exact /24 blocked, neighbors allowed", () => {
    expect(isPublicIp("198.51.100.1")).toBe(false);
    expect(isPublicIp("198.51.101.1")).toBe(true);
    expect(isPublicIp("198.51.99.1")).toBe(true);
    expect(isPublicIp("203.0.113.1")).toBe(false);
    expect(isPublicIp("203.0.112.1")).toBe(true);
    expect(isPublicIp("192.0.2.1")).toBe(false);
    expect(isPublicIp("192.0.0.1")).toBe(false);
    expect(isPublicIp("192.0.1.1")).toBe(true);
    expect(isPublicIp("192.0.3.1")).toBe(true);
  });
});

describe("isPublicIp — IPv6", () => {
  it("rejects loopback, unspecified, ULA, link-local, multicast, doc ranges", () => {
    const bad = [
      "::",
      "::1",
      "fc00::1",
      "fd00::1",
      "fe80::1",
      "febf::1",
      "ff02::1",
      "2001:db8::1",
    ];
    for (const ip of bad) expect(isPublicIp(ip), ip).toBe(false);
  });
  it("rejects IPv4-mapped private addresses", () => {
    expect(isPublicIp("::ffff:127.0.0.1")).toBe(false);
    expect(isPublicIp("::ffff:10.0.0.1")).toBe(false);
    expect(isPublicIp("::ffff:192.168.1.1")).toBe(false);
    expect(isPublicIp("::ffff:169.254.1.1")).toBe(false);
    expect(isPublicIp("::ffff:100.64.0.1")).toBe(false);
  });
  it("accepts IPv4-mapped public addresses and public v6", () => {
    expect(isPublicIp("::ffff:8.8.8.8")).toBe(true);
    expect(isPublicIp("2606:4700:4700::1111")).toBe(true);
    expect(isPublicIp("2001:4860:4860::8888")).toBe(true);
  });
});

describe("validatePublicHostname", () => {
  it("rejects IP literals", () => {
    expect(() => validatePublicHostname("127.0.0.1")).toThrow(SafeFetchError);
    expect(() => validatePublicHostname("8.8.8.8")).toThrow(/IP/);
  });
  it("rejects single-label hosts", () => {
    expect(() => validatePublicHostname("localhost")).toThrow();
    expect(() => validatePublicHostname("intranet")).toThrow();
  });
  it("rejects intranet suffixes", () => {
    for (const h of ["foo.local", "db.internal", "x.localhost", "nas.home.arpa", "ad.corp", "printer.lan"]) {
      expect(() => validatePublicHostname(h), h).toThrow();
    }
  });
  it("accepts normal public hostnames", () => {
    expect(validatePublicHostname("example.com")).toBe("example.com");
    expect(validatePublicHostname("SUB.Example.CO")).toBe("sub.example.co");
  });
});

describe("normalizeTargetUrl", () => {
  it("rejects non-http schemes", () => {
    expect(() => normalizeTargetUrl("ftp://example.com")).toThrow(/http/);
    expect(() => normalizeTargetUrl("file:///etc/passwd")).toThrow();
    expect(() => normalizeTargetUrl("gopher://x.com")).toThrow();
  });
  it("rejects userinfo", () => {
    expect(() => normalizeTargetUrl("https://user:pass@example.com")).toThrow(/[Cc]redentials/);
  });
  it("rejects custom ports", () => {
    expect(() => normalizeTargetUrl("https://example.com:8443/")).toThrow(/port/i);
    expect(() => normalizeTargetUrl("http://example.com:8080")).toThrow(/port/i);
  });
  it("allows default ports", () => {
    expect(normalizeTargetUrl("https://example.com:443/").hostname).toBe("example.com");
    expect(normalizeTargetUrl("http://example.com:80/").hostname).toBe("example.com");
  });
  it("rejects IP literal URLs", () => {
    expect(() => normalizeTargetUrl("http://127.0.0.1/")).toThrow();
    expect(() => normalizeTargetUrl("http://[::1]/")).toThrow();
  });
  it("prepends https to bare domains", () => {
    const u = normalizeTargetUrl("example.com");
    expect(u.protocol).toBe("https:");
    expect(u.hostname).toBe("example.com");
  });
});
