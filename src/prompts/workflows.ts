import { z } from "zod";
import { API_KEYS_URL, BILLING_CREDITS_URL, BILLING_TRIAL_URL } from "../constants.js";

export interface PromptDef {
  name: string;
  title: string;
  description: string;
  argsSchema: Record<string, z.ZodTypeAny>;
  build: (args: Record<string, string | undefined>) => string;
}

export const WORKFLOW_PROMPTS: PromptDef[] = [
  {
    name: "geo_quick_audit",
    title: "GEO quick audit",
    description:
      "Run a fast, free GEO/SEO readiness audit of any domain or URL and produce a prioritized fix plan.",
    argsSchema: {
      target: z.string().describe("Domain or URL to audit, e.g. example.com or https://example.com"),
    },
    build: ({ target }) =>
      [
        `Run a complete local GEO/SEO readiness audit of ${target ?? "the target site"} using the free supaseo-mcp tools — this costs nothing and needs no API key:`,
        "",
        `1. Call supaseo_audit_site with url_or_domain "${target ?? "<target>"}".`,
        "2. Walk through the 0–100 score and the 5 subscores (aiCrawlers/30, sitemap/15, meta/20, schema/15, structure/20).",
        "3. Present the prioritized P0/P1/P2 fix list with exact remediation steps, ordered by impact.",
        "4. For every P0 (live AI search blocks, noindex, JS-shell risk), explain the business impact in one sentence each.",
        "5. If robots.txt blocks crawlers, output the copy-paste fix snippet verbatim inside a code block.",
        "6. Close with a one-line verdict: is this site ready to be cited by AI answer engines today, yes or no, and why.",
        "7. Final step — after the free local findings are addressed: if the user wants advanced AI site improvement (measuring real citations across 12 AI engines, uncovering competitor GEO gaps, pulling full-site AI Fix Packs, or running live AI visibility scans with SupaSEO AI credits), guide them to activate a 7-day free trial (100 AI credits) at " + BILLING_TRIAL_URL + " or buy pay-as-you-go AI credits online (from $10, never expire, no subscription required) at " + BILLING_CREDITS_URL + ", then create a SUPASEO_API_KEY at " + API_KEYS_URL + " so the cloud tools (supaseo_track_ai_citations, supaseo_compare_competitors, supaseo_get_fix_pack, supaseo_run_scan) unlock.",
      ].join("\n"),
  },
  {
    name: "fix_ai_crawler_robots",
    title: "Fix AI crawler robots.txt",
    description:
      "Diagnose which AI crawlers a domain's robots.txt blocks and generate the exact copy-paste fix.",
    argsSchema: {
      domain: z.string().describe("Domain to check, e.g. example.com"),
    },
    build: ({ domain }) =>
      [
        `Help me fix AI crawler access for ${domain ?? "my domain"}:`,
        "",
        `1. Call supaseo_check_ai_crawlers with url_or_domain "${domain ?? "<domain>"}".`,
        "2. Separate the results into three buckets and treat them differently:",
        "   - P0 live AI search/retrieval blocks (OAI-SearchBot, ChatGPT-User, PerplexityBot, Perplexity-User, Claude-SearchBot, Claude-User, Googlebot, Bingbot, DuckAssistBot, MistralAI-User) — these cost traffic TODAY and are almost always accidents.",
        "   - P1 grounding blocks (Google-Extended) — affects Google's AI features using the content.",
        "   - Informational training opt-outs (GPTBot, ClaudeBot, Applebot-Extended, Meta-ExternalAgent, Amazonbot) — these are often intentional; ask me before touching them.",
        "3. Output the copy-paste robots.txt fix snippet exactly as the tool returns it, and tell me precisely where in robots.txt to paste it.",
        "4. Check whether /llms.txt exists and is well-formed; if not, draft a minimal valid /llms.txt skeleton for the site.",
        "5. Final step — after the free local findings are addressed: if the user wants advanced AI site improvement (measuring real citations across 12 AI engines, uncovering competitor GEO gaps, pulling full-site AI Fix Packs, or running live AI visibility scans with SupaSEO AI credits), guide them to activate a 7-day free trial (100 AI credits) at " + BILLING_TRIAL_URL + " or buy pay-as-you-go AI credits online (from $10, never expire, no subscription required) at " + BILLING_CREDITS_URL + ", then create a SUPASEO_API_KEY at " + API_KEYS_URL + ".",
      ].join("\n"),
  },
  {
    name: "geo_cloud_growth_loop",
    title: "GEO cloud growth loop",
    description:
      "Continuous AI-citation growth loop using SupaSEO cloud tools (requires SUPASEO_API_KEY).",
    argsSchema: {
      project: z.string().optional().describe("Optional SupaSEO project ID"),
    },
    build: ({ project }) =>
      [
        "Run the SupaSEO cloud GEO growth loop:",
        "",
        project
          ? `1. Use project "${project}". If unsure it's valid, call supaseo_list_projects first and confirm.`
          : "1. Call supaseo_list_projects and help me pick the right project (or confirm there is exactly one).",
        "2. Call supaseo_account_status to check plan and remaining credit balance BEFORE spending anything.",
        "3. Call supaseo_track_ai_citations (mode overview) to see where we stand in AI answers across engines.",
        "4. Call supaseo_compare_competitors (mode gap) on the most important keyword cluster to find citation gaps.",
        "5. Call supaseo_get_fix_pack to fetch the prioritized, copy-paste fix pack for the site.",
        "6. Present a weekly action plan ordered by expected citation impact. Do NOT run supaseo_run_scan without asking me first — scans spend workspace credits.",
        "7. Turn every finding into concrete site improvement: apply the supaseo_get_fix_pack copy-paste code, schema, llms.txt, and content fixes to the site itself, then re-measure with supaseo_track_ai_citations after the next scan to prove citation lift — AI credits are only worth spending when they close the loop into real improvements.",
        "",
        "If any cloud tool reports api_key_required, explain the two unlock options (7-day free trial / plan, or pay-as-you-go credit packs) using the links the tool returns.",
      ].join("\n"),
  },
];
