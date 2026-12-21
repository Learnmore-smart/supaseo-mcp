import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/server.js";
import type { FetchFn } from "../src/net/safe-fetch.js";
import type { CloudHttpPost } from "../src/cloud/client.js";

const EXPECTED_TOOLS = [
  "supaseo_check_ai_crawlers",
  "supaseo_check_sitemap",
  "supaseo_check_page_seo",
  "supaseo_audit_site",
  "supaseo_account_status",
  "supaseo_list_projects",
  "supaseo_track_ai_citations",
  "supaseo_compare_competitors",
  "supaseo_get_fix_pack",
  "supaseo_run_scan",
];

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

describe("MCP protocol over InMemoryTransport", () => {
  let client: Client;
  let cleanup: () => Promise<void>;

  async function setup(serverOpts: Parameters<typeof createServer>[0]) {
    const server = createServer(serverOpts);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: "test-client", version: "0.0.1" });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    cleanup = async () => {
      await client.close();
      await server.close();
    };
  }

  afterEach(async () => {
    if (cleanup) await cleanup();
  });

  it("lists exactly the 10 tools with correct annotations", async () => {
    await setup({ fetcher: offlineFetcher });
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual([...EXPECTED_TOOLS].sort());
    const audit = tools.find((t) => t.name === "supaseo_audit_site")!;
    expect(audit.annotations?.readOnlyHint).toBe(true);
    expect(audit.annotations?.idempotentHint).toBe(true);
    const scan = tools.find((t) => t.name === "supaseo_run_scan")!;
    expect(scan.annotations?.readOnlyHint).toBe(false);
    expect(scan.annotations?.idempotentHint).toBe(false);
  });

  it("lists exactly the 3 prompts", async () => {
    await setup({ fetcher: offlineFetcher });
    const { prompts } = await client.listPrompts();
    expect(prompts.map((p) => p.name).sort()).toEqual(
      ["fix_ai_crawler_robots", "geo_cloud_growth_loop", "geo_quick_audit"].sort(),
    );
  });

  it("geo_quick_audit prompt renders with the target", async () => {
    await setup({ fetcher: offlineFetcher });
    const res = await client.getPrompt({ name: "geo_quick_audit", arguments: { target: "example.com" } });
    expect(res.messages[0].content.type).toBe("text");
    const text = (res.messages[0].content as { type: "text"; text: string }).text;
    expect(text).toContain("example.com");
    expect(text).toContain("supaseo_audit_site");
  });

  it("calls a free local tool end-to-end with content + structuredContent", async () => {
    await setup({ fetcher: offlineFetcher });
    const res = await client.callTool({ name: "supaseo_check_ai_crawlers", arguments: { url_or_domain: "example.com" } });
    expect(res.isError).toBeFalsy();
    const text = (res.content as { type: string; text: string }[])[0].text;
    expect(text).toContain("AI Crawler Check");
    const sc = res.structuredContent as Record<string, unknown>;
    expect(sc.target).toBe("example.com");
    expect(sc.robotsTxtFound).toBe(true);
    expect(Array.isArray(sc.crawlers)).toBe(true);
    expect((sc.crawlers as unknown[]).length).toBe(16);
  });

  it("audit tool returns score and priorities end-to-end", async () => {
    await setup({ fetcher: offlineFetcher });
    const res = await client.callTool({ name: "supaseo_audit_site", arguments: { url_or_domain: "example.com" } });
    const sc = res.structuredContent as { score: number; subscores: Record<string, number> };
    expect(sc.score).toBeGreaterThan(50);
    expect(sc.subscores.aiCrawlers).toBeLessThanOrEqual(30);
  });

  it("json response_format returns JSON text", async () => {
    await setup({ fetcher: offlineFetcher });
    const res = await client.callTool({
      name: "supaseo_check_sitemap",
      arguments: { url_or_domain: "example.com", response_format: "json" },
    });
    const text = (res.content as { type: string; text: string }[])[0].text;
    expect(() => JSON.parse(text)).not.toThrow();
    expect(JSON.parse(text).urlCount).toBe(1);
  });

  it("cloud tool without key returns api_key_required envelope", async () => {
    await setup({ fetcher: offlineFetcher });
    const res = await client.callTool({ name: "supaseo_list_projects", arguments: {} });
    const sc = res.structuredContent as { status: string; unlock: { trialUrl: string; creditsUrl: string } };
    expect(sc.status).toBe("api_key_required");
    expect(sc.unlock.trialUrl).toContain("plan=starter");
    expect(sc.unlock.creditsUrl).toContain("/billing");
  });

  it("cloud tool proxies to remote and unwraps result", async () => {
    const cloudHttpPost: CloudHttpPost = async (_url, init) => {
      const body = JSON.parse(init.body) as { params: { name: string } };
      expect(body.params.name).toBe("seo_projects");
      return {
        status: 200,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: {
            content: [{ type: "text", text: "2 projects" }],
            structuredContent: { projects: [{ id: "p1" }] },
          },
        }),
        contentType: "application/json",
      };
    };
    await setup({ fetcher: offlineFetcher, apiKey: "sk_test", cloudHttpPost });
    const res = await client.callTool({ name: "supaseo_list_projects", arguments: {} });
    const sc = res.structuredContent as { projects: { id: string }[] };
    expect(sc.projects).toHaveLength(1);
    const text = (res.content as { type: string; text: string }[])[0].text;
    expect(text).toContain("2 projects");
  });

  it("run_scan sends confirmProviderCharge and project/kind", async () => {
    let capturedArgs: Record<string, unknown> | null = null;
    const cloudHttpPost: CloudHttpPost = async (_url, init) => {
      const body = JSON.parse(init.body) as { params: { name: string; arguments: Record<string, unknown> } };
      capturedArgs = body.params.arguments;
      return {
        status: 200,
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, result: { structuredContent: { scanId: "s1" } } }),
        contentType: "application/json",
      };
    };
    await setup({ fetcher: offlineFetcher, apiKey: "sk_test", cloudHttpPost });
    await client.callTool({
      name: "supaseo_run_scan",
      arguments: { project: "p1", kind: "audit", confirm_credit_spend: true },
    });
    expect(capturedArgs).toMatchObject({ project: "p1", kind: "audit", confirmProviderCharge: true });
  });

  it("run_scan rejects without confirm_credit_spend", async () => {
    await setup({ fetcher: offlineFetcher, apiKey: "sk_test" });
    const res = await client.callTool({
      name: "supaseo_run_scan",
      arguments: { project: "p1", kind: "audit" },
    });
    expect(res.isError).toBe(true);
  });

  it("track_ai_citations mode metrics routes to seo_aeo_metrics", async () => {
    let toolName = "";
    const cloudHttpPost: CloudHttpPost = async (_url, init) => {
      toolName = (JSON.parse(init.body) as { params: { name: string } }).params.name;
      return {
        status: 200,
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, result: { structuredContent: {} } }),
        contentType: "application/json",
      };
    };
    await setup({ fetcher: offlineFetcher, apiKey: "sk_test", cloudHttpPost });
    await client.callTool({ name: "supaseo_track_ai_citations", arguments: { project: "p1", mode: "metrics", keyword: "best crm" } });
    expect(toolName).toBe("seo_aeo_metrics");
    await client.callTool({ name: "supaseo_track_ai_citations", arguments: { project: "p1", mode: "audit_bundle" } });
    expect(toolName).toBe("seo_aeo_audit_bundle");
    await client.callTool({ name: "supaseo_track_ai_citations", arguments: { project: "p1" } });
    expect(toolName).toBe("seo_report");
  });

  it("metrics mode without keyword returns actionable error without calling remote", async () => {
    let called = false;
    const cloudHttpPost: CloudHttpPost = async () => {
      called = true;
      return { status: 200, body: "{}", contentType: "application/json" };
    };
    await setup({ fetcher: offlineFetcher, apiKey: "sk_test", cloudHttpPost });
    const res = await client.callTool({ name: "supaseo_track_ai_citations", arguments: { project: "p1", mode: "metrics" } });
    expect(res.isError).toBe(true);
    const text = (res.content as { type: string; text: string }[])[0].text;
    expect(text).toContain("keyword");
    expect(called).toBe(false);
  });

  it("strict remote arg mapping: overview sends ONLY { project }", async () => {
    let captured: Record<string, unknown> | null = null;
    const cloudHttpPost: CloudHttpPost = async (_url, init) => {
      captured = (JSON.parse(init.body) as { params: { arguments: Record<string, unknown> } }).params.arguments;
      return {
        status: 200,
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, result: { structuredContent: {} } }),
        contentType: "application/json",
      };
    };
    await setup({ fetcher: offlineFetcher, apiKey: "sk_test", cloudHttpPost });
    await client.callTool({
      name: "supaseo_track_ai_citations",
      arguments: { project: "p1", mode: "overview", keyword: "ignored?", engine: "ignored?" },
    });
    expect(captured).toEqual({ project: "p1" });
  });

  it("strict remote arg mapping: competitor gap renames competitor to competitorId", async () => {
    let captured: Record<string, unknown> | null = null;
    let toolName = "";
    const cloudHttpPost: CloudHttpPost = async (_url, init) => {
      const body = JSON.parse(init.body) as { params: { name: string; arguments: Record<string, unknown> } };
      captured = body.params.arguments;
      toolName = body.params.name;
      return {
        status: 200,
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, result: { structuredContent: {} } }),
        contentType: "application/json",
      };
    };
    await setup({ fetcher: offlineFetcher, apiKey: "sk_test", cloudHttpPost });
    await client.callTool({
      name: "supaseo_compare_competitors",
      arguments: { project: "p1", mode: "gap", competitor: "comp-9", keyword: "ignored" },
    });
    expect(toolName).toBe("supaseo_competitor_gap");
    expect(captured).toEqual({ project: "p1", competitorId: "comp-9" });

    await client.callTool({
      name: "supaseo_compare_competitors",
      arguments: { project: "p1", mode: "compare", keyword: "best crm", competitor: "ignored" },
    });
    expect(toolName).toBe("seo_competitor_compare");
    expect(captured).toEqual({ project: "p1", keyword: "best crm" });

    const noKeyword = await client.callTool({ name: "supaseo_compare_competitors", arguments: { project: "p1", mode: "compare" } });
    expect(noKeyword.isError).toBe(true);

    await client.callTool({ name: "supaseo_get_fix_pack", arguments: { project: "p1", mode: "fixes", format: "json", include_pending: true } });
    expect(toolName).toBe("seo_fixes");
    expect(captured).toEqual({ project: "p1" });

    await client.callTool({ name: "supaseo_get_fix_pack", arguments: { project: "p1", format: "both", include_pending: true } });
    expect(toolName).toBe("seo_fix_pack");
    expect(captured).toEqual({ project: "p1", format: "both", includePending: true });

    await client.callTool({
      name: "supaseo_track_ai_citations",
      arguments: { project: "p1", mode: "audit_bundle", include_raw_answers: true, limit: 30 },
    });
    expect(toolName).toBe("seo_aeo_audit_bundle");
    expect(captured).toEqual({ project: "p1", includeRawAnswers: true, limit: 30 });
  });

  it("account_status on free tier keeps profile AND shows both upgrade urls", async () => {
    const cloudHttpPost: CloudHttpPost = async (_url, init) => {
      const body = JSON.parse(init.body) as { params: { name: string } };
      if (body.params.name === "get_user_profile") {
        return {
          status: 200,
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: {
              content: [{ type: "text", text: JSON.stringify({ email: "me@example.com", plan: "free", workspace: "My WS" }) }],
            },
          }),
          contentType: "application/json",
        };
      }
      return {
        status: 200,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: { isError: true, content: [{ type: "text", text: "Upgrade required: insufficient credits" }] },
        }),
        contentType: "application/json",
      };
    };
    await setup({ fetcher: offlineFetcher, apiKey: "sk_test", cloudHttpPost });
    const res = await client.callTool({ name: "supaseo_account_status", arguments: {} });
    const sc = res.structuredContent as {
      status: string;
      profile: { email: string };
      upgrade: { status: string; unlock: { trialUrl: string; creditsUrl: string } };
    };
    expect(sc.status).toBe("free_tier");
    expect(sc.profile.email).toBe("me@example.com");
    expect(sc.upgrade.status).toBe("upgrade_required");
    const text = (res.content as { type: string; text: string }[])[0].text;
    expect(text).toContain("me@example.com");
    expect(text).toContain("plan=starter");
    expect(text).toContain("Pay-as-you-go");
  });
});
