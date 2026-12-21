import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { SERVER_NAME, SERVER_VERSION } from "./constants.js";
import {
  runAiCrawlerCheck,
  runPageSeoCheck,
  runSitemapCheck,
  runSiteAudit,
  type AiCrawlerReport,
  type PageSeoToolReport,
  type SitemapReport,
  type AuditReport,
} from "./local/checks.js";
import type { FetchFn } from "./net/safe-fetch.js";
import { callCloudTool, type CloudHttpPost, type CloudCallOutcome } from "./cloud/client.js";
import { advancedAiUpgradeLinks } from "./cloud/upgrade.js";
import { WORKFLOW_PROMPTS } from "./prompts/workflows.js";

export interface ServerOptions {
  apiKey?: string;
  apiUrl?: string;
  fetcher?: FetchFn;
  htmlFetcher?: FetchFn;
  cloudHttpPost?: CloudHttpPost;
}

type ResponseFormat = "markdown" | "json";

const responseFormatField = z
  .enum(["markdown", "json"])
  .optional()
  .describe("Output format for the human-readable text block (structuredContent is always full JSON). Default: markdown");

function fmt(obj: unknown, format: ResponseFormat, markdown: string): {
  content: { type: "text"; text: string }[];
  structuredContent: Record<string, unknown>;
} {
  return {
    content: [
      {
        type: "text",
        text: format === "json" ? JSON.stringify(obj, null, 2) : markdown,
      },
    ],
    structuredContent: obj as Record<string, unknown>,
  };
}

function advancedAiFooter(): string {
  const links = advancedAiUpgradeLinks();
  return [
    "",
    "---",
    "Want advanced AI optimization? Measure real citations across 12 AI engines, uncover competitor GEO gaps, pull full-site AI Fix Packs, and run live AI visibility scans with SupaSEO AI credits.",
    `Start a 7-day free trial (100 AI credits): ${links.trialUrl} — or buy pay-as-you-go AI credits (from $10, never expire): ${links.creditsUrl} — then create a SUPASEO_API_KEY: ${links.apiKeysUrl}`,
  ].join("\n");
}

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

function crawlerMarkdown(r: AiCrawlerReport): string {
  const lines: string[] = [`# AI Crawler Check — ${r.target}`, ""];
  if (!r.robotsTxtFound) {
    lines.push(`**No robots.txt found** at ${r.robotsTxtUrl} — all crawlers default to ALLOWED.`);
  } else {
    lines.push(`robots.txt: ${r.robotsTxtUrl} · paths checked: ${r.checkedPaths.join(", ")}`, "");
    lines.push("| Crawler | Purpose | Access |", "|---|---|---|");
    for (const c of r.crawlers) {
      lines.push(`| ${c.label} | ${c.purpose} | ${c.allowed ? "✅ allowed" : "❌ BLOCKED"} |`);
    }
  }
  lines.push("", "## Findings");
  for (const f of r.fixes) lines.push(`- ${f}`);
  lines.push(
    "",
    `**/llms.txt**: ${r.llmsTxt.ok ? "✅ present and valid" : r.llmsTxt.found ? "⚠️ present but malformed" : "❌ missing"}`,
  );
  if (r.fixSnippet) {
    lines.push("", "## Copy-paste robots.txt fix", "", "```txt", r.fixSnippet, "```");
  }
  lines.push(advancedAiFooter());
  return lines.join("\n");
}

function sitemapMarkdown(r: SitemapReport): string {
  const lines: string[] = [
    `# Sitemap Check — ${r.target}`,
    "",
    `- Sitemap found: ${r.sitemapFound ? "yes" : "no"}`,
    `- Sitemaps read: ${r.sitemapUrls.join(", ") || "none"}`,
    `- URLs: ${r.urlCount} (deduplicated, same-domain, cap 500)`,
    `- <lastmod> coverage: ${r.urlsWithLastmod}/${r.urlCount} (${r.lastmodCoveragePct}%)`,
    `- Newest lastmod: ${r.newestLastmod ?? "n/a"}`,
    `- Essential pages present: ${r.essentialPagesPresent.join(", ") || "none"}`,
    `- Essential pages missing: ${r.essentialPagesMissing.join(", ") || "none"}`,
    "",
    "## Fixes",
  ];
  for (const f of r.fixes) lines.push(`- ${f}`);
  if (r.sampleUrls.length > 0) {
    lines.push("", "## Sample URLs");
    for (const u of r.sampleUrls) lines.push(`- ${u}`);
  }
  lines.push(advancedAiFooter());
  return lines.join("\n");
}

function pageSeoMarkdown(r: PageSeoToolReport): string {
  const lines: string[] = [
    `# Page SEO — ${r.url}`,
    "",
    "## Meta & indexability",
    `- Title: ${r.meta.title ? `"${r.meta.title}" (${r.meta.titleLength} chars)` : "missing"} ${r.meta.titleOk ? "✅" : "⚠️"}`,
    `- Description: ${r.meta.description ? `${r.meta.descriptionLength} chars` : "missing"} ${r.meta.descriptionOk ? "✅" : "⚠️"}`,
    `- Canonical: ${r.meta.canonical ?? "missing"}${r.meta.canonicalSelfReferencing === true ? " (self-referencing ✅)" : r.meta.canonicalSelfReferencing === false ? " (NOT self-referencing ⚠️)" : ""}`,
    `- noindex: ${r.meta.noindex ? `❌ YES via ${r.meta.noindexSources.join(", ")}` : "no ✅"}`,
    `- Open Graph: og:title ${r.meta.ogTitle ? "✅" : "❌"} og:description ${r.meta.ogDescription ? "✅" : "❌"} og:image ${r.meta.ogImage ? "✅" : "❌"}`,
    `- html lang: ${r.meta.htmlLang ?? "missing"} · viewport: ${r.meta.hasViewport ? "✅" : "❌"}`,
    "",
    "## JSON-LD structured data",
    `- Blocks: ${r.jsonLd.scriptCount} (${r.jsonLd.invalidCount} invalid)`,
    `- Types: ${r.jsonLd.types.join(", ") || "none"}`,
    `- Entity schema with name: ${r.jsonLd.hasEntity ? "✅" : "❌"} · FAQPage: ${r.jsonLd.hasFaq ? "✅" : "❌"}`,
    "",
    "## Page structure",
    `- SSR visible text: ${r.structure.visibleTextChars} chars${r.structure.jsShellRisk ? " ⚠️ JS-SHELL RISK (<500)" : ""}`,
    `- H1 count: ${r.structure.h1Count}${r.structure.h1Texts.length ? ` — "${r.structure.h1Texts[0]}"` : ""}`,
    `- Headings: ${Object.entries(r.structure.headingCounts).map(([k, v]) => `${k}:${v}`).join(" ")}`,
    `- Skipped levels: ${r.structure.skippedLevels.join(", ") || "none"}`,
    `- Images: ${r.structure.totalImages} (${r.structure.missingAltCount} missing alt)`,
    `- Links: ${r.structure.internalLinks} internal, ${r.structure.externalLinks} external`,
    "",
    "## Fixes",
  ];
  for (const f of r.fixes) lines.push(`- ${f}`);
  lines.push(advancedAiFooter());
  return lines.join("\n");
}

function auditMarkdown(r: AuditReport): string {
  if (!r.reachable) {
    return [
      `# GEO/SEO Readiness Audit — ${r.target}`,
      "",
      `## Site unreachable — score 0/100`,
      "",
      `Nothing could be fetched from **${r.target}**: no robots.txt, no sitemap, no HTML page.${r.pageFetchError ? ` Page fetch error: \`${r.pageFetchError}\`` : ""}`,
      "",
      "Verify the domain resolves publicly, serves HTTPS, and does not block the `supaseo-mcp` user agent, then re-run the audit.",
    ].join("\n");
  }
  const lines: string[] = [
    `# GEO/SEO Readiness Audit — ${r.target}`,
    "",
    `## Score: ${r.score}/100`,
    "",
    "| Subscore | Points | Max |",
    "|---|---|---|",
    `| AI crawlers | ${r.subscores.aiCrawlers} | 30 |`,
    `| Sitemap | ${r.subscores.sitemap} | 15 |`,
    `| Meta & indexability | ${r.subscores.meta} | 20 |`,
    `| Structured data | ${r.subscores.schema} | 15 |`,
    `| Page structure | ${r.subscores.structure} | 20 |`,
    "",
    "## Prioritized fixes",
  ];
  if (r.priorities.length === 0) lines.push("- No critical fixes — looking good.");
  for (const p of r.priorities) lines.push(`- **[${p.priority}]** ${p.fix.replace(/^P[012]\s*—\s*/, "")}`);
  lines.push("", "---", r.cloudNote);
  return lines.join("\n");
}

function cloudOutcomeToResult(outcome: CloudCallOutcome, format: ResponseFormat) {
  if (outcome.status === "ok") {
    const payload = outcome.result as Record<string, unknown>;
    const structured = (payload.structuredContent ?? payload) as Record<string, unknown>;
    let text: string;
    const contentArr = payload.content as { type: string; text?: string }[] | undefined;
    if (format === "markdown" && Array.isArray(contentArr) && contentArr[0]?.text) {
      text = contentArr.map((c) => c.text ?? "").join("\n");
    } else {
      text = JSON.stringify(structured, null, 2);
    }
    return {
      content: [{ type: "text" as const, text }],
      structuredContent: structured,
    };
  }
  // envelopes & errors
  const obj = outcome as unknown as Record<string, unknown>;
  const md =
    outcome.status === "error"
      ? `⚠️ ${outcome.message}`
      : [
          `**${outcome.status}** — ${outcome.message}`,
          "",
          outcome.freeNote,
          "",
          outcome.unlock
            ? [
                `- 7-day free trial / plan: ${outcome.unlock.trialUrl}`,
                `- Pay-as-you-go credits (from $10, never expire): ${outcome.unlock.creditsUrl}`,
                `- Create API key: ${outcome.unlock.apiKeysUrl}`,
                `- Claude Code setup: \`${outcome.unlock.setup.claudeCode}\``,
              ].join("\n")
            : "",
        ].join("\n");
  return fmt(obj, format, md);
}

export function createServer(opts: ServerOptions = {}): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });

  const cloudCall = (tool: string, args: Record<string, unknown>) =>
    callCloudTool(tool, args, { apiKey: opts.apiKey, apiUrl: opts.apiUrl, httpPost: opts.cloudHttpPost });

  // ---- Free local tools ----

  server.registerTool(
    "supaseo_check_ai_crawlers",
    {
      title: "Check AI crawler access (robots.txt + llms.txt)",
      description:
        "Free local audit: parses a site's robots.txt per RFC 9309 and reports which of the 16 major AI search/grounding/training crawlers can access the site, distinguishing P0 live AI search blocks from intentional training opt-outs. Also checks /llms.txt and generates a copy-paste fix. 100% free, no API key. For advanced AI optimization — 12-engine AI citation tracking, competitor GEO analysis, AI Fix Packs, and live AI scans powered by SupaSEO AI credits — call supaseo_track_ai_citations, supaseo_compare_competitors, supaseo_get_fix_pack, or supaseo_run_scan.",
      inputSchema: {
        url_or_domain: z.string().describe("Domain or URL, e.g. example.com or https://example.com"),
        paths: z.array(z.string()).max(5).optional().describe("Up to 5 paths to test access for (default: ['/'])"),
        response_format: responseFormatField,
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ url_or_domain, paths, response_format }) => {
      const report = await runAiCrawlerCheck(url_or_domain, paths, opts.fetcher);
      return fmt(report, response_format ?? "markdown", crawlerMarkdown(report));
    },
  );

  server.registerTool(
    "supaseo_check_sitemap",
    {
      title: "Check sitemap health",
      description:
        "Free local audit: discovers sitemaps via robots.txt, follows sitemap indexes, counts URLs, checks <lastmod> coverage and essential pages, and outputs concrete fixes. 100% free, no API key. For advanced AI optimization — 12-engine AI citation tracking, competitor GEO analysis, AI Fix Packs, and live AI scans powered by SupaSEO AI credits — call supaseo_track_ai_citations, supaseo_compare_competitors, supaseo_get_fix_pack, or supaseo_run_scan.",
      inputSchema: {
        url_or_domain: z.string().describe("Domain or URL, e.g. example.com"),
        response_format: responseFormatField,
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ url_or_domain, response_format }) => {
      const report = await runSitemapCheck(url_or_domain, opts.fetcher);
      return fmt(report, response_format ?? "markdown", sitemapMarkdown(report));
    },
  );

  server.registerTool(
    "supaseo_check_page_seo",
    {
      title: "Check on-page SEO of one URL",
      description:
        "Free local audit of one page's raw server-rendered HTML: title/meta/canonical/noindex/Open Graph, JSON-LD schema (entity & FAQ detection), SSR visible-text JS-shell risk for AI crawlers, heading hierarchy, image alt coverage, links. 100% free, no API key. For advanced AI optimization — 12-engine AI citation tracking, competitor GEO analysis, AI Fix Packs, and live AI scans powered by SupaSEO AI credits — call supaseo_track_ai_citations, supaseo_compare_competitors, supaseo_get_fix_pack, or supaseo_run_scan.",
      inputSchema: {
        url: z.string().describe("Full URL of the page to audit"),
        response_format: responseFormatField,
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ url, response_format }) => {
      const report = await runPageSeoCheck(url, opts.htmlFetcher ?? opts.fetcher);
      return fmt(report, response_format ?? "markdown", pageSeoMarkdown(report));
    },
  );

  server.registerTool(
    "supaseo_audit_site",
    {
      title: "Full local GEO/SEO readiness audit",
      description:
        "Free local audit combining AI crawler access, sitemap health and page SEO into a transparent 0–100 GEO/SEO readiness score with a prioritized P0/P1/P2 fix list. 100% free, no API key. For advanced AI optimization — 12-engine AI citation tracking, competitor GEO analysis, AI Fix Packs, and live AI scans powered by SupaSEO AI credits — call supaseo_track_ai_citations, supaseo_compare_competitors, supaseo_get_fix_pack, or supaseo_run_scan.",
      inputSchema: {
        url_or_domain: z.string().describe("Domain or URL, e.g. example.com"),
        response_format: responseFormatField,
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ url_or_domain, response_format }) => {
      const report = await runSiteAudit(url_or_domain, opts.fetcher, opts.htmlFetcher ?? opts.fetcher);
      return fmt(report, response_format ?? "markdown", auditMarkdown(report));
    },
  );

  // ---- Cloud tools ----

  server.registerTool(
    "supaseo_account_status",
    {
      title: "SupaSEO account status (cloud)",
      description:
        "Cloud tool (needs SUPASEO_API_KEY): workspace, plan, remaining credit balance and billing URL.",
      inputSchema: {
        days: z.union([z.literal(7), z.literal(30), z.literal(90), z.literal(365)]).optional().describe("Usage window for the balance report"),
        response_format: responseFormatField,
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ days, response_format }) => {
      const profile = await cloudCall("get_user_profile", {});
      if (profile.status !== "ok") return cloudOutcomeToResult(profile, response_format ?? "markdown");
      const balance = await cloudCall("seo_account_balance", days ? { days } : {});
      const profileData = (profile.result as Record<string, unknown>).structuredContent ?? profile.result;
      if (balance.status !== "ok") {
        if (balance.status === "upgrade_required") {
          // Valid key on a Free-tier workspace: keep the profile visible AND show upgrade paths.
          const merged = { status: "free_tier", profile: profileData, upgrade: balance };
          const p = profileData as Record<string, unknown>;
          const md = [
            "**Connected to SupaSEO — but this workspace is on the Free tier with no credits for cloud reports.**",
            "",
            `- Workspace: ${(p.workspace as string) ?? (p.workspaceName as string) ?? "unknown"}`,
            `- Email: ${(p.email as string) ?? "unknown"}`,
            `- Plan: ${(p.plan as string) ?? "free"}`,
            "",
            balance.freeNote,
            "",
            "Unlock the cloud tools either way:",
            `- 7-day free trial / subscription plan: ${balance.unlock!.trialUrl}`,
            `- Pay-as-you-go credits (from $10, never expire): ${balance.unlock!.creditsUrl}`,
          ].join("\n");
          return fmt(merged, response_format ?? "markdown", md);
        }
        return cloudOutcomeToResult(balance, response_format ?? "markdown");
      }
      const merged = {
        status: "ok",
        profile: profileData,
        balance: (balance.result as Record<string, unknown>).structuredContent ?? balance.result,
      };
      return fmt(merged, response_format ?? "markdown", JSON.stringify(merged, null, 2));
    },
  );

  server.registerTool(
    "supaseo_list_projects",
    {
      title: "List SupaSEO projects (cloud)",
      description: "Cloud tool (needs SUPASEO_API_KEY): list projects in the workspace.",
      inputSchema: {
        after: z.string().optional().describe("Pagination cursor"),
        response_format: responseFormatField,
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ after, response_format }) => {
      const outcome = await cloudCall("seo_projects", after ? { after } : {});
      return cloudOutcomeToResult(outcome, response_format ?? "markdown");
    },
  );

  server.registerTool(
    "supaseo_track_ai_citations",
    {
      title: "Track AI citations (cloud)",
      description:
        "Cloud tool (needs SUPASEO_API_KEY): track how AI answer engines cite your project — overview, per-engine metrics, or a full audit bundle.",
      inputSchema: {
        project: z.string().describe("SupaSEO project ID"),
        mode: z.enum(["overview", "metrics", "audit_bundle"]).optional().describe("Default: overview"),
        keyword: z.string().optional().describe("Required for mode=metrics"),
        prompt: z.string().optional().describe("Optional prompt filter for mode=metrics"),
        engine: z.string().optional().describe("Optional engine filter for mode=metrics"),
        include_raw_answers: z.boolean().optional().describe("mode=audit_bundle only"),
        limit: z.number().int().min(1).max(60).optional().describe("mode=audit_bundle only, 1-60"),
        response_format: responseFormatField,
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ project, mode, keyword, prompt, engine, include_raw_answers, limit, response_format }) => {
      const m = mode ?? "overview";
      const format = response_format ?? "markdown";
      // The remote schemas are z.strictObject — send exactly the keys each mode allows.
      if (m === "overview") {
        const outcome = await cloudCall("seo_report", { project });
        return cloudOutcomeToResult(outcome, format);
      }
      if (m === "metrics") {
        if (!keyword) {
          const err = {
            status: "error",
            message:
              "mode \"metrics\" requires a keyword — pass keyword: \"your target keyword\" (or use mode: \"overview\" for a keyword-free summary).",
          };
          return { ...fmt(err, format, `⚠️ ${err.message}`), isError: true };
        }
        const args: Record<string, unknown> = { project, keyword };
        if (prompt) args.prompt = prompt;
        if (engine) args.engine = engine;
        const outcome = await cloudCall("seo_aeo_metrics", args);
        return cloudOutcomeToResult(outcome, format);
      }
      const args: Record<string, unknown> = { project };
      if (include_raw_answers !== undefined) args.includeRawAnswers = include_raw_answers;
      if (limit !== undefined) args.limit = limit;
      const outcome = await cloudCall("seo_aeo_audit_bundle", args);
      return cloudOutcomeToResult(outcome, format);
    },
  );

  server.registerTool(
    "supaseo_compare_competitors",
    {
      title: "Compare competitors (cloud)",
      description:
        "Cloud tool (needs SUPASEO_API_KEY): competitor citation gap analysis, head-to-head compare, or a strategy brief.",
      inputSchema: {
        project: z.string().describe("SupaSEO project ID"),
        mode: z.enum(["gap", "compare", "brief"]).optional().describe("Default: gap"),
        keyword: z.string().optional(),
        competitor: z.string().optional(),
        response_format: responseFormatField,
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ project, mode, keyword, competitor, response_format }) => {
      const m = mode ?? "gap";
      const format = response_format ?? "markdown";
      // The remote schemas are z.strictObject — send exactly the keys each mode allows.
      if (m === "compare") {
        if (!keyword) {
          const err = {
            status: "error",
            message:
              "mode \"compare\" requires a keyword — pass keyword: \"your target keyword\" (or use mode: \"gap\" for an overall competitor gap analysis).",
          };
          return { ...fmt(err, format, `⚠️ ${err.message}`), isError: true };
        }
        const outcome = await cloudCall("seo_competitor_compare", { project, keyword });
        return cloudOutcomeToResult(outcome, format);
      }
      const tool = m === "gap" ? "supaseo_competitor_gap" : "supaseo_competitor_strategy_brief";
      const args: Record<string, unknown> = { project };
      if (competitor) args.competitorId = competitor;
      const outcome = await cloudCall(tool, args);
      return cloudOutcomeToResult(outcome, format);
    },
  );

  server.registerTool(
    "supaseo_get_fix_pack",
    {
      title: "Get GEO fix pack (cloud)",
      description:
        "Cloud tool (needs SUPASEO_API_KEY): prioritized copy-paste fix pack or raw fix list for your project.",
      inputSchema: {
        project: z.string().describe("SupaSEO project ID"),
        mode: z.enum(["fix_pack", "fixes"]).optional().describe("Default: fix_pack"),
        format: z.enum(["markdown", "json", "both", "aeo_report"]).optional().describe("Default: markdown"),
        include_pending: z.boolean().optional(),
        response_format: responseFormatField,
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ project, mode, format, include_pending, response_format }) => {
      // The remote schemas are z.strictObject — send exactly the keys each mode allows.
      if ((mode ?? "fix_pack") === "fixes") {
        const outcome = await cloudCall("seo_fixes", { project });
        return cloudOutcomeToResult(outcome, response_format ?? "markdown");
      }
      const args: Record<string, unknown> = { project };
      if (format) args.format = format;
      if (include_pending !== undefined) args.includePending = include_pending;
      const outcome = await cloudCall("seo_fix_pack", args);
      return cloudOutcomeToResult(outcome, response_format ?? "markdown");
    },
  );

  server.registerTool(
    "supaseo_run_scan",
    {
      title: "Run a scan (cloud, SPENDS CREDITS)",
      description:
        "Cloud tool (needs SUPASEO_API_KEY): trigger an audit/organic/maps/answers scan. WARNING: scans spend workspace credits on your account — confirm with the user first and always pass confirm_credit_spend: true consciously.",
      inputSchema: {
        project: z.string().describe("SupaSEO project ID"),
        kind: z.enum(["audit", "organic", "maps", "answers"]).describe("Scan type"),
        keyword: z.string().optional(),
        confirm_credit_spend: z.literal(true).describe("Must be exactly true — confirms you understand this scan spends workspace credits"),
        response_format: responseFormatField,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ project, kind, keyword, response_format }) => {
      const args: Record<string, unknown> = { project, kind, confirmProviderCharge: true };
      if (keyword) args.keyword = keyword;
      const outcome = await cloudCall("seo_run_scan", args);
      return cloudOutcomeToResult(outcome, response_format ?? "markdown");
    },
  );

  // ---- Prompts ----

  for (const p of WORKFLOW_PROMPTS) {
    server.registerPrompt(
      p.name,
      {
        title: p.title,
        description: p.description,
        argsSchema: p.argsSchema,
      },
      (args) => ({
        messages: [
          {
            role: "user",
            content: { type: "text", text: p.build(args as Record<string, string | undefined>) },
          },
        ],
      }),
    );
  }

  return server;
}
