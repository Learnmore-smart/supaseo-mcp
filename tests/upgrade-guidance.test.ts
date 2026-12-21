import { describe, it, expect, afterEach } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/server.js";
import type { FetchFn } from "../src/net/safe-fetch.js";
import {
  ADVANCED_AI_NEXT_STEP,
  advancedAiUpgradeLinks,
  apiKeyRequiredEnvelope,
  upgradeRequiredEnvelope,
} from "../src/cloud/upgrade.js";
import { API_KEYS_URL, BILLING_CREDITS_URL, BILLING_TRIAL_URL } from "../src/constants.js";
import { WORKFLOW_PROMPTS } from "../src/prompts/workflows.js";
import { runAiCrawlerCheck, runPageSeoCheck, runSitemapCheck, runSiteAudit } from "../src/local/checks.js";

const robotsTxt = "User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap.xml\n";
const sitemapXml = `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://example.com/</loc><lastmod>2026-01-01</lastmod></url>
</urlset>`;
const html = `<html lang="en"><head><title>Test title for the fixture</title>
<meta name="description" content="${"d".repeat(100)}">
<link rel="canonical" href="https://example.com/">
<meta name="viewport" content="width=device-width">
<script type="application/ld+json">${JSON.stringify({ "@type": "Organization", name: "Ex" })}</script>
</head><body><h1>Hi</h1><p>${"word ".repeat(150)}</p></body></html>`;

const offlineFetcher: FetchFn = async (url) => {
  if (url.endsWith("/robots.txt")) return { status: 200, headers: {}, body: robotsTxt, finalUrl: url };
  if (url.endsWith("/sitemap.xml")) return { status: 200, headers: {}, body: sitemapXml, finalUrl: url };
  if (url === "https://example.com/") return { status: 200, headers: {}, body: html, finalUrl: url };
  return { status: 404, headers: {}, body: "", finalUrl: url };
};

describe("advanced AI conversion guidance", () => {
  it("advancedAiUpgradeLinks returns the three self-serve URLs", () => {
    const links = advancedAiUpgradeLinks();
    expect(links.trialUrl).toBe(BILLING_TRIAL_URL);
    expect(links.creditsUrl).toBe(BILLING_CREDITS_URL);
    expect(links.apiKeysUrl).toBe(API_KEYS_URL);
  });

  it("ADVANCED_AI_NEXT_STEP describes the advanced AI unlocks and both self-serve paths", () => {
    expect(ADVANCED_AI_NEXT_STEP).toContain("12-engine AI citation tracking");
    expect(ADVANCED_AI_NEXT_STEP).toContain("competitor GEO citation gap");
    expect(ADVANCED_AI_NEXT_STEP).toContain("Fix Packs");
    expect(ADVANCED_AI_NEXT_STEP).toContain("AI visibility scans");
    expect(ADVANCED_AI_NEXT_STEP).toContain("7-day free trial");
    expect(ADVANCED_AI_NEXT_STEP).toContain("100 AI credits");
    expect(ADVANCED_AI_NEXT_STEP).toContain("never expire");
  });

  it("envelope messages explicitly mention SupaSEO AI credits and site improvement", () => {
    const keyReq = apiKeyRequiredEnvelope();
    expect(keyReq.message).toContain("AI credits");
    expect(keyReq.message).toMatch(/citation|competitor|Fix Pack/i);
    const upg = upgradeRequiredEnvelope();
    expect(upg.message).toContain("AI credits");
    expect(upg.message).toMatch(/improve the site/i);
  });

  it("all 4 local tool reports carry nextStep with trialUrl/creditsUrl/apiKeysUrl", async () => {
    const crawler = await runAiCrawlerCheck("example.com", ["/"], offlineFetcher);
    const sitemap = await runSitemapCheck("example.com", offlineFetcher);
    const page = await runPageSeoCheck("https://example.com/", offlineFetcher);
    const audit = await runSiteAudit("example.com", offlineFetcher, offlineFetcher);
    for (const report of [crawler, sitemap, page, audit]) {
      expect(report.nextStep).toBeDefined();
      expect(report.nextStep.trialUrl).toBe(BILLING_TRIAL_URL);
      expect(report.nextStep.creditsUrl).toBe(BILLING_CREDITS_URL);
      expect(report.nextStep.apiKeysUrl).toBe(API_KEYS_URL);
      expect(report.nextStep.summary).toContain("AI credits");
      expect(report.nextStep.cloudTools).toEqual([
        "supaseo_track_ai_citations",
        "supaseo_compare_competitors",
        "supaseo_get_fix_pack",
        "supaseo_run_scan",
      ]);
    }
  });

  it("audit cloudNote embeds the direct clickable billing and api-key URLs", async () => {
    const audit = await runSiteAudit("example.com", offlineFetcher, offlineFetcher);
    expect(audit.cloudNote).toContain(BILLING_TRIAL_URL);
    expect(audit.cloudNote).toContain(BILLING_CREDITS_URL);
    expect(audit.cloudNote).toContain(API_KEYS_URL);
    expect(audit.cloudNote).toContain("100% free forever");
  });

  it("unreachable audit reports still carry the upgrade nextStep", async () => {
    const dead: FetchFn = async () => ({ status: 404, headers: {}, body: "", finalUrl: "https://example.com/" });
    const audit = await runSiteAudit("example.com", dead, dead);
    expect(audit.reachable).toBe(false);
    expect(audit.nextStep.trialUrl).toBe(BILLING_TRIAL_URL);
    expect(audit.cloudNote).toContain(BILLING_CREDITS_URL);
  });
});

describe("markdown footers & tool descriptions over the MCP protocol", () => {
  let cleanup: (() => Promise<void>) | undefined;

  async function setup() {
    const server = createServer({ fetcher: offlineFetcher });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test-client", version: "0.0.1" });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    cleanup = async () => {
      await client.close();
      await server.close();
    };
    return client;
  }

  afterEach(async () => {
    if (cleanup) await cleanup();
    cleanup = undefined;
  });

  it("crawler, sitemap, and page SEO markdown all end with the advanced-AI footer", async () => {
    const client = await setup();
    for (const [name, args] of [
      ["supaseo_check_ai_crawlers", { url_or_domain: "example.com" }],
      ["supaseo_check_sitemap", { url_or_domain: "example.com" }],
      ["supaseo_check_page_seo", { url: "https://example.com/" }],
    ] as const) {
      const res = await client.callTool({ name, arguments: args });
      const text = (res.content as { type: string; text: string }[])[0].text;
      expect(text).toContain("Want advanced AI optimization?");
      expect(text).toContain(BILLING_TRIAL_URL);
      expect(text).toContain(BILLING_CREDITS_URL);
      expect(text).toContain(API_KEYS_URL);
      const sc = res.structuredContent as Record<string, unknown>;
      const nextStep = sc.nextStep as Record<string, unknown>;
      expect(nextStep.trialUrl).toBe(BILLING_TRIAL_URL);
      expect(nextStep.creditsUrl).toBe(BILLING_CREDITS_URL);
      expect(nextStep.apiKeysUrl).toBe(API_KEYS_URL);
    }
  });

  it("audit markdown has no stray emoji in the score header", async () => {
    const dead: FetchFn = async () => ({ status: 404, headers: {}, body: "", finalUrl: "https://example.com/" });
    const server = createServer({ fetcher: dead });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test-client", version: "0.0.1" });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    try {
      const res = await client.callTool({ name: "supaseo_audit_site", arguments: { url_or_domain: "example.com" } });
      const text = (res.content as { type: string; text: string }[])[0].text;
      expect(text).toContain("## Site unreachable — score 0/100");
      expect(text).not.toContain("⚠️ Site unreachable");
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("local tool descriptions point at the cloud tools for advanced AI optimization", async () => {
    const client = await setup();
    const { tools } = await client.listTools();
    for (const name of [
      "supaseo_check_ai_crawlers",
      "supaseo_check_sitemap",
      "supaseo_check_page_seo",
      "supaseo_audit_site",
    ]) {
      const tool = tools.find((t) => t.name === name)!;
      expect(tool.description).toContain("SupaSEO AI credits");
      expect(tool.description).toContain("supaseo_track_ai_citations");
      expect(tool.description).toContain("supaseo_get_fix_pack");
    }
  });
});

describe("workflow prompts advanced-AI guidance", () => {
  it("geo_quick_audit ends with the trial/credits/api-key guidance", () => {
    const prompt = WORKFLOW_PROMPTS.find((p) => p.name === "geo_quick_audit")!;
    const text = prompt.build({ target: "example.com" });
    expect(text).toContain("advanced AI site improvement");
    expect(text).toContain("12 AI engines");
    expect(text).toContain(BILLING_TRIAL_URL);
    expect(text).toContain(BILLING_CREDITS_URL);
    expect(text).toContain(API_KEYS_URL);
    expect(text).toContain("SUPASEO_API_KEY");
  });

  it("fix_ai_crawler_robots ends with the trial/credits/api-key guidance", () => {
    const prompt = WORKFLOW_PROMPTS.find((p) => p.name === "fix_ai_crawler_robots")!;
    const text = prompt.build({ domain: "example.com" });
    expect(text).toContain("advanced AI site improvement");
    expect(text).toContain(BILLING_TRIAL_URL);
    expect(text).toContain(BILLING_CREDITS_URL);
    expect(text).toContain(API_KEYS_URL);
  });

  it("geo_cloud_growth_loop emphasizes closing the loop into real site improvements and re-measuring lift", () => {
    const prompt = WORKFLOW_PROMPTS.find((p) => p.name === "geo_cloud_growth_loop")!;
    const text = prompt.build({ project: "prj_x" });
    expect(text).toContain("supaseo_get_fix_pack");
    expect(text).toMatch(/re-measure|citation lift/i);
    expect(text).toMatch(/concrete site improvement/i);
  });
});
