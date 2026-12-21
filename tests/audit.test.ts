import { describe, it, expect } from "vitest";
import { computeScore, runSiteAudit, type AiCrawlerReport, type SitemapReport, type PageSeoToolReport } from "../src/local/checks.js";
import type { FetchFn } from "../src/net/safe-fetch.js";

function baseCrawler(overrides: Partial<AiCrawlerReport> = {}): AiCrawlerReport {
  return {
    target: "example.com",
    robotsTxtFound: true,
    robotsTxtUrl: "https://example.com/robots.txt",
    checkedPaths: ["/"],
    crawlers: [],
    summary: {
      searchBlocked: [],
      groundingBlocked: [],
      trainingBlocked: [],
      p0LiveSearchBlocks: [],
      p1GroundingBlocks: [],
      trainingOptOuts: [],
    },
    llmsTxt: { found: true, hasTitle: true, hasPageLinks: true, ok: true },
    fixSnippet: null,
    fixes: [],
    ...overrides,
  };
}

function baseSitemap(overrides: Partial<SitemapReport> = {}): SitemapReport {
  return {
    target: "example.com",
    sitemapUrls: ["https://example.com/sitemap.xml"],
    sitemapFound: true,
    urlCount: 50,
    urlsWithLastmod: 50,
    lastmodCoveragePct: 100,
    newestLastmod: "2026-01-01",
    essentialPagesPresent: ["/about", "/pricing"],
    essentialPagesMissing: [],
    sampleUrls: [],
    fixes: [],
    ...overrides,
  };
}

function basePage(overrides: Partial<PageSeoToolReport["meta"]> = {}, structure: Partial<PageSeoToolReport["structure"]> = {}): PageSeoToolReport {
  return {
    url: "https://example.com/",
    statusCode: 200,
    meta: {
      title: "A perfectly good title for tests",
      titleLength: 32,
      titleOk: true,
      description: "d".repeat(100),
      descriptionLength: 100,
      descriptionOk: true,
      canonical: "https://example.com/",
      canonicalSelfReferencing: true,
      noindex: false,
      noindexSources: [],
      ogTitle: true,
      ogDescription: true,
      ogImage: true,
      htmlLang: "en",
      hasViewport: true,
      ...overrides,
    },
    jsonLd: { scriptCount: 1, invalidCount: 0, types: ["Organization"], hasEntity: true, hasFaq: true },
    structure: {
      visibleTextChars: 2000,
      jsShellRisk: false,
      h1Count: 1,
      h1Texts: ["Hi"],
      headingCounts: { h1: 1, h2: 2, h3: 0, h4: 0, h5: 0, h6: 0 },
      skippedLevels: [],
      totalImages: 2,
      missingAltCount: 0,
      internalLinks: 5,
      externalLinks: 1,
      ...structure,
    },
    fixes: [],
  };
}

describe("computeScore", () => {
  it("perfect site scores 100", () => {
    const crawler = baseCrawler({ crawlers: [{ token: "x", purpose: "search", label: "x", allowed: true, blockedPaths: [] }] });
    const { total, subscores } = computeScore(crawler, baseSitemap(), basePage());
    expect(subscores.aiCrawlers).toBe(30);
    expect(subscores.sitemap).toBe(15);
    expect(subscores.meta).toBe(20);
    expect(subscores.schema).toBe(15);
    expect(subscores.structure).toBe(20);
    expect(total).toBe(100);
  });

  it("noindex applies hard meta penalty (0/20)", () => {
    const crawler = baseCrawler({ crawlers: [{ token: "x", purpose: "search", label: "x", allowed: true, blockedPaths: [] }] });
    const { subscores } = computeScore(crawler, baseSitemap(), basePage({ noindex: true, noindexSources: ["meta"] }));
    expect(subscores.meta).toBe(0);
  });

  it("search crawler blocks reduce aiCrawlers subscore", () => {
    const crawler = baseCrawler({
      crawlers: [{ token: "x", purpose: "search", label: "x", allowed: false, blockedPaths: ["/"] }],
      summary: {
        searchBlocked: ["a", "b", "c"],
        groundingBlocked: [],
        trainingBlocked: [],
        p0LiveSearchBlocks: ["a", "b", "c"],
        p1GroundingBlocks: [],
        trainingOptOuts: [],
      },
    });
    const { subscores } = computeScore(crawler, baseSitemap(), basePage());
    expect(subscores.aiCrawlers).toBeLessThan(30);
    expect(subscores.aiCrawlers).toBeGreaterThanOrEqual(0);
  });

  it("js shell risk and missing h1 reduce structure subscore", () => {
    const crawler = baseCrawler({ crawlers: [{ token: "x", purpose: "search", label: "x", allowed: true, blockedPaths: [] }] });
    const { subscores } = computeScore(
      crawler,
      baseSitemap(),
      basePage({}, { jsShellRisk: true, visibleTextChars: 100, h1Count: 0, skippedLevels: ["h1 -> h3"] }),
    );
    expect(subscores.structure).toBeLessThanOrEqual(6);
  });

  it("missing sitemap scores 0 on sitemap subscore", () => {
    const crawler = baseCrawler({ crawlers: [{ token: "x", purpose: "search", label: "x", allowed: true, blockedPaths: [] }] });
    const { subscores } = computeScore(crawler, baseSitemap({ sitemapFound: false, urlCount: 0 }), basePage());
    expect(subscores.sitemap).toBe(0);
  });
});

describe("runSiteAudit", () => {
  it("combines checks, sorts priorities P0 first, includes cloud note", async () => {
    const robots = [
      "User-agent: PerplexityBot",
      "Disallow: /",
      "User-agent: *",
      "Allow: /",
      "Sitemap: https://example.com/sitemap.xml",
    ].join("\n");
    const sitemap = `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <url><loc>https://example.com/</loc><lastmod>2026-01-01</lastmod></url>
    </urlset>`;
    const html = `<html lang="en"><head><title>Test site title here ok</title>
      <meta name="description" content="${"d".repeat(100)}">
      <meta name="robots" content="noindex">
      </head><body><h1>Hi</h1><p>${// enough text
      "word ".repeat(150)}</p></body></html>`;
    const fetcher: FetchFn = async (url) => {
      if (url.endsWith("/robots.txt")) return { status: 200, headers: {}, body: robots, finalUrl: url };
      if (url.endsWith("/sitemap.xml")) return { status: 200, headers: {}, body: sitemap, finalUrl: url };
      if (url === "https://example.com/") return { status: 200, headers: {}, body: html, finalUrl: url };
      return { status: 404, headers: {}, body: "", finalUrl: url };
    };
    const report = await runSiteAudit("example.com", fetcher, fetcher);
    expect(report.score).toBeGreaterThanOrEqual(0);
    expect(report.score).toBeLessThanOrEqual(100);
    expect(report.priorities.length).toBeGreaterThan(0);
    // P0 entries come before P1/P2
    const order = { P0: 0, P1: 1, P2: 2 };
    for (let i = 1; i < report.priorities.length; i++) {
      expect(order[report.priorities[i].priority]).toBeGreaterThanOrEqual(order[report.priorities[i - 1].priority]);
    }
    // the noindex P0 must be present
    expect(report.priorities.some((p) => p.priority === "P0" && p.fix.includes("NOINDEX"))).toBe(true);
    // perplexity search block P0 present
    expect(report.priorities.some((p) => p.priority === "P0" && p.fix.includes("LIVE AI SEARCH"))).toBe(true);
    expect(report.cloudNote).toContain("SUPASEO_API_KEY");
    expect(report.cloudNote).toContain("free");
    expect(report.reachable).toBe(true);
  });

  it("unreachable site returns score 0 with P0 SITE UNREACHABLE instead of a misleading partial score", async () => {
    const deadFetcher: FetchFn = async (url) => {
      if (url === "https://example.com/") throw new Error("connect ETIMEDOUT");
      return { status: 404, headers: {}, body: "", finalUrl: url };
    };
    const report = await runSiteAudit("example.com", deadFetcher, deadFetcher);
    expect(report.reachable).toBe(false);
    expect(report.score).toBe(0);
    expect(report.subscores).toEqual({ aiCrawlers: 0, sitemap: 0, meta: 0, schema: 0, structure: 0 });
    expect(report.priorities).toHaveLength(1);
    expect(report.priorities[0].priority).toBe("P0");
    expect(report.priorities[0].fix).toContain("SITE UNREACHABLE");
    expect(report.priorities[0].fix).toContain("ETIMEDOUT");
    expect(report.pageFetchError).toContain("ETIMEDOUT");
  });

  it("site serving only a sitemap is still reachable", async () => {
    const partialFetcher: FetchFn = async (url) => {
      if (url.endsWith("/sitemap.xml")) {
        return {
          status: 200,
          headers: {},
          body: `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://example.com/</loc></url></urlset>`,
          finalUrl: url,
        };
      }
      if (url === "https://example.com/") throw new Error("reset");
      return { status: 404, headers: {}, body: "", finalUrl: url };
    };
    const report = await runSiteAudit("example.com", partialFetcher, partialFetcher);
    expect(report.reachable).toBe(true);
    expect(report.score).toBeGreaterThan(0);
  });
});
