import { describe, it, expect } from "vitest";
import { parseSitemapXml, analyzeSitemapEntries } from "../src/local/sitemap.js";
import { runSitemapCheck } from "../src/local/checks.js";
import type { FetchFn } from "../src/net/safe-fetch.js";

function makeFetcher(map: Record<string, string | number>): FetchFn {
  return async (url: string) => {
    for (const [key, val] of Object.entries(map)) {
      if (url === key) {
        if (typeof val === "number") return { status: val, headers: {}, body: "", finalUrl: url };
        return { status: 200, headers: {}, body: val, finalUrl: url };
      }
    }
    return { status: 404, headers: {}, body: "", finalUrl: url };
  };
}

const URLSET = `<?xml version="1.0"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://example.com/</loc><lastmod>2026-01-15</lastmod></url>
  <url><loc>https://example.com/about</loc><lastmod>2026-01-10</lastmod></url>
  <url><loc>https://example.com/pricing</loc><lastmod>2026-01-12</lastmod></url>
  <url><loc>https://example.com/contact</loc></url>
  <url><loc>https://example.com/blog/post-1</loc><lastmod>2026-02-01</lastmod></url>
</urlset>`;

describe("parseSitemapXml", () => {
  it("parses url entries with lastmod", () => {
    const parsed = parseSitemapXml(URLSET);
    expect(parsed.isIndex).toBe(false);
    expect(parsed.urls).toHaveLength(5);
    expect(parsed.urls[0]).toEqual({ loc: "https://example.com/", lastmod: "2026-01-15" });
    expect(parsed.urls[3].lastmod).toBeNull();
  });

  it("parses sitemapindex children", () => {
    const index = `<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <sitemap><loc>https://example.com/sitemap-pages.xml</loc></sitemap>
      <sitemap><loc>https://example.com/sitemap-posts.xml</loc></sitemap>
    </sitemapindex>`;
    const parsed = parseSitemapXml(index);
    expect(parsed.isIndex).toBe(true);
    expect(parsed.childSitemaps).toEqual([
      "https://example.com/sitemap-pages.xml",
      "https://example.com/sitemap-posts.xml",
    ]);
  });
});

describe("analyzeSitemapEntries", () => {
  it("computes coverage, newest lastmod, essential pages", () => {
    const parsed = parseSitemapXml(URLSET);
    const a = analyzeSitemapEntries(parsed.urls);
    expect(a.urlCount).toBe(5);
    expect(a.urlsWithLastmod).toBe(4);
    expect(a.lastmodCoveragePct).toBe(80);
    expect(a.newestLastmod).toBe("2026-02-01");
    expect(a.essentialPagesPresent).toContain("/about");
    expect(a.essentialPagesPresent).toContain("/pricing");
    expect(a.essentialPagesPresent).toContain("/blog"); // /blog/post-1 counts as blog presence
    expect(a.essentialPagesMissing).toContain("/privacy");
    expect(a.essentialPagesMissing).toContain("/terms");
    expect(a.essentialPagesMissing).toContain("/docs");
    expect(a.essentialPagesMissing).not.toContain("/contact");
  });
});

describe("runSitemapCheck", () => {
  it("discovers sitemap via robots.txt Sitemap: line", async () => {
    const fetcher = makeFetcher({
      "https://example.com/robots.txt": "User-agent: *\nAllow: /\nSitemap: https://example.com/sm.xml\n",
      "https://example.com/sm.xml": URLSET,
    });
    const report = await runSitemapCheck("example.com", fetcher);
    expect(report.sitemapFound).toBe(true);
    expect(report.urlCount).toBe(5);
    expect(report.lastmodCoveragePct).toBe(80);
    expect(report.fixes.some((f) => f.includes("lastmod"))).toBe(true);
    expect(report.fixes.some((f) => f.includes("/privacy"))).toBe(true);
  });

  it("falls back to /sitemap.xml when robots.txt has no Sitemap line", async () => {
    const fetcher = makeFetcher({
      "https://example.com/robots.txt": "User-agent: *\nAllow: /\n",
      "https://example.com/sitemap.xml": URLSET,
    });
    const report = await runSitemapCheck("example.com", fetcher);
    expect(report.sitemapFound).toBe(true);
    expect(report.urlCount).toBe(5);
  });

  it("follows child sitemapindex files", async () => {
    const child = `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <url><loc>https://example.com/docs/intro</loc><lastmod>2026-01-01</lastmod></url>
    </urlset>`;
    const fetcher = makeFetcher({
      "https://example.com/robots.txt": "Sitemap: https://example.com/sitemap.xml\n",
      "https://example.com/sitemap.xml": `<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
        <sitemap><loc>https://example.com/sm-main.xml</loc></sitemap>
        <sitemap><loc>https://example.com/sm-docs.xml</loc></sitemap>
      </sitemapindex>`,
      "https://example.com/sm-main.xml": URLSET,
      "https://example.com/sm-docs.xml": child,
    });
    const report = await runSitemapCheck("example.com", fetcher);
    expect(report.urlCount).toBe(6);
    expect(report.essentialPagesMissing).not.toContain("/docs");
  });

  it("reports missing sitemap with P1 fix", async () => {
    const report = await runSitemapCheck("example.com", makeFetcher({}));
    expect(report.sitemapFound).toBe(false);
    expect(report.fixes[0]).toMatch(/^P1/);
  });

  it("ignores cross-domain URLs in urlset", async () => {
    const mixed = `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <url><loc>https://example.com/a</loc></url>
      <url><loc>https://evil.com/b</loc></url>
    </urlset>`;
    const fetcher = makeFetcher({
      "https://example.com/robots.txt": "Sitemap: https://example.com/sitemap.xml\n",
      "https://example.com/sitemap.xml": mixed,
    });
    const report = await runSitemapCheck("example.com", fetcher);
    expect(report.urlCount).toBe(1);
  });

  it("www.example.com audit accepts bare example.com sitemap entries (and vice versa)", async () => {
    const fetcher = makeFetcher({
      "https://www.example.com/robots.txt": "Sitemap: https://example.com/sitemap.xml\n",
      "https://example.com/sitemap.xml": URLSET,
    });
    const report = await runSitemapCheck("www.example.com", fetcher);
    expect(report.sitemapFound).toBe(true);
    expect(report.urlCount).toBe(5);
  });

  it("sameDomain handles www both directions but rejects other domains", async () => {
    const { sameDomain } = await import("../src/local/sitemap.js");
    expect(sameDomain("https://example.com/x", "www.example.com")).toBe(true);
    expect(sameDomain("https://www.example.com/x", "example.com")).toBe(true);
    expect(sameDomain("https://blog.example.com/x", "example.com")).toBe(true);
    expect(sameDomain("https://evil-example.com/x", "example.com")).toBe(false);
    expect(sameDomain("https://example.com.evil.com/x", "example.com")).toBe(false);
    expect(sameDomain("https://other.co.uk/x", "example.co.uk")).toBe(false);
  });

  it("registrableDomain handles two-label public suffixes", async () => {
    const { registrableDomain } = await import("../src/net/safe-fetch.js");
    expect(registrableDomain("www.example.co.uk")).toBe("example.co.uk");
    expect(registrableDomain("example.co.uk")).toBe("example.co.uk");
    expect(registrableDomain("a.co.uk")).toBe("a.co.uk");
    expect(registrableDomain("b.co.uk")).toBe("b.co.uk");
    expect(registrableDomain("shop.example.com")).toBe("example.com");
    expect(registrableDomain("www.site.com.br")).toBe("site.com.br");
  });

  it("rejects SPA HTML 200 fallback for sitemaps", async () => {
    const spaShell = "<!doctype html><html><body><div id=\"root\"></div></body></html>";
    const fetcher = makeFetcher({
      "https://example.com/robots.txt": "User-agent: *\nAllow: /\n",
      "https://example.com/sitemap.xml": spaShell,
    });
    const report = await runSitemapCheck("example.com", fetcher);
    expect(report.sitemapFound).toBe(false);
    expect(report.fixes[0]).toMatch(/^P1/);
  });

  it("rejects sitemap bodies that are neither urlset nor sitemapindex", async () => {
    const fetcher = makeFetcher({
      "https://example.com/robots.txt": "Sitemap: https://example.com/sitemap.xml\n",
      "https://example.com/sitemap.xml": "just some random text, not xml at all",
    });
    const report = await runSitemapCheck("example.com", fetcher);
    expect(report.sitemapFound).toBe(false);
  });
});
