// Local (free, zero-key) audit implementations. All network access flows
// through the injected FetchFn seam so tests run fully offline.

import {
  normalizeTargetUrl,
  safeFetchWithHttpFallback,
  type FetchFn,
} from "../net/safe-fetch.js";
import {
  buildRobotsFixSnippet,
  checkLlmsTxt,
  evaluateCrawlers,
  parseRobots,
  type CrawlerAccess,
} from "./robots.js";
import { analyzeSitemapEntries, parseSitemapXml, sameDomain, type SitemapUrlEntry } from "./sitemap.js";
import { analyzePage, type PageSeoReport } from "./page-seo.js";
import { HTML_PAGE_CAP_BYTES, TEXT_FILE_CAP_BYTES } from "../constants.js";
import { advancedAiNextStep, type AdvancedAiNextStep } from "../cloud/upgrade.js";

export function defaultTextFetcher(): FetchFn {
  return (url) => safeFetchWithHttpFallback(url, { maxBytes: TEXT_FILE_CAP_BYTES });
}

export function defaultHtmlFetcher(): FetchFn {
  return (url) => safeFetchWithHttpFallback(url, { maxBytes: HTML_PAGE_CAP_BYTES });
}

/** SPA catch-all routes often answer every path with a 200 HTML shell —
 *  a text file that comes back as HTML is not a real text file. */
function looksLikeHtml(status: number, headers: Record<string, string>, body: string): boolean {
  if (status < 200 || status >= 300) return false;
  const ct = headers["content-type"] ?? "";
  if (ct.includes("text/html")) return true;
  return body.trimStart().startsWith("<") && !/^\s*<\?xml/i.test(body);
}

// ---------- AI crawlers ----------

export interface AiCrawlerReport {
  target: string;
  robotsTxtFound: boolean;
  robotsTxtUrl: string;
  checkedPaths: string[];
  crawlers: CrawlerAccess[];
  summary: {
    searchBlocked: string[];
    groundingBlocked: string[];
    trainingBlocked: string[];
    p0LiveSearchBlocks: string[];
    p1GroundingBlocks: string[];
    trainingOptOuts: string[];
  };
  llmsTxt: ReturnType<typeof checkLlmsTxt>;
  fixSnippet: string | null;
  fixes: string[];
  note?: string;
  nextStep: AdvancedAiNextStep;
}

export async function runAiCrawlerCheck(
  urlOrDomain: string,
  paths: string[] = ["/"],
  fetchImpl?: FetchFn,
): Promise<AiCrawlerReport> {
  const fetcher = fetchImpl ?? defaultTextFetcher();
  const base = normalizeTargetUrl(urlOrDomain);
  const origin = `${base.protocol}//${base.hostname}`;
  const checkedPaths = paths.length > 0 ? paths.slice(0, 5) : ["/"];
  const robotsUrl = `${origin}/robots.txt`;
  const llmsUrl = `${origin}/llms.txt`;

  let robotsBody: string | null = null;
  let robotsErr: string | null = null;
  try {
    const res = await fetcher(robotsUrl);
    if (res.status >= 200 && res.status < 300 && !looksLikeHtml(res.status, res.headers, res.body)) {
      robotsBody = res.body;
    }
  } catch (err) {
    robotsErr = (err as Error).message;
  }

  let llmsBody: string | null = null;
  try {
    const res = await fetcher(llmsUrl);
    if (res.status >= 200 && res.status < 300 && !looksLikeHtml(res.status, res.headers, res.body)) {
      llmsBody = res.body;
    }
  } catch {
    llmsBody = null;
  }

  const llms = checkLlmsTxt(llmsBody);

  if (robotsBody === null) {
    return {
      target: base.hostname,
      robotsTxtFound: false,
      robotsTxtUrl: robotsUrl,
      checkedPaths,
      crawlers: [],
      summary: {
        searchBlocked: [],
        groundingBlocked: [],
        trainingBlocked: [],
        p0LiveSearchBlocks: [],
        p1GroundingBlocks: [],
        trainingOptOuts: [],
      },
      llmsTxt: llms,
      fixSnippet: null,
      fixes: [
        `No robots.txt found at ${robotsUrl}${robotsErr ? ` (${robotsErr})` : ""}. AI crawlers default to ALLOWED when no robots.txt exists, but shipping an explicit one is best practice.`,
        ...(llms.ok
          ? []
          : [`Add a /llms.txt file (Markdown with a # title and - [Title](url) page links) so AI agents get a clean map of your key content.`]),
      ],
      note: "Without robots.txt every crawler is technically allowed — the risk is lack of control, not blocking.",
      nextStep: advancedAiNextStep(),
    };
  }

  const parsed = parseRobots(robotsBody);
  const crawlers = evaluateCrawlers(parsed, checkedPaths);
  const blocked = crawlers.filter((c) => !c.allowed);
  const searchBlocked = blocked.filter((c) => c.purpose === "search").map((c) => c.token);
  const groundingBlocked = blocked.filter((c) => c.purpose === "grounding").map((c) => c.token);
  const trainingBlocked = blocked.filter((c) => c.purpose === "training").map((c) => c.token);

  const fixes: string[] = [];
  if (searchBlocked.length > 0) {
    fixes.push(
      `P0 — LIVE AI SEARCH BLOCKED: ${searchBlocked.join(", ")} cannot crawl your site. Your pages are invisible in ChatGPT/Perplexity/Claude/Google/Bing AI answers RIGHT NOW. This is almost always accidental — allow these crawlers immediately (see fixSnippet).`,
    );
  }
  if (groundingBlocked.length > 0) {
    fixes.push(
      `P1 — GROUNDING BLOCKED: ${groundingBlocked.join(", ")} is blocked. Google's AI features cannot use your content for grounding/citations. Unless intentional, allow it.`,
    );
  }
  if (trainingBlocked.length > 0) {
    fixes.push(
      `INFO — Training opt-outs active: ${trainingBlocked.join(", ")}. This only affects future model TRAINING, not live AI search citations. This is often intentional — no action needed unless you want AI models trained on your content.`,
    );
  }
  if (!llms.ok) {
    fixes.push(
      llms.found
        ? "P2 — /llms.txt exists but is malformed: it needs a Markdown '# Title' and at least one '- [Title](url)' page link."
        : "P2 — Add a /llms.txt file (Markdown with a # title and - [Title](url) page links) so AI agents get a clean map of your key content.",
    );
  }
  if (fixes.length === 0) {
    fixes.push("All 16 AI/search crawlers can access your site and /llms.txt is healthy. Nothing to fix.");
  }

  const urgentBlocked = [...searchBlocked, ...groundingBlocked];
  return {
    target: base.hostname,
    robotsTxtFound: true,
    robotsTxtUrl: robotsUrl,
    checkedPaths,
    crawlers,
    summary: {
      searchBlocked,
      groundingBlocked,
      trainingBlocked,
      p0LiveSearchBlocks: searchBlocked,
      p1GroundingBlocks: groundingBlocked,
      trainingOptOuts: trainingBlocked,
    },
    llmsTxt: llms,
    fixSnippet: urgentBlocked.length > 0 ? buildRobotsFixSnippet(urgentBlocked) : null,
    fixes,
    nextStep: advancedAiNextStep(),
  };
}

// ---------- Sitemap ----------

export interface SitemapReport {
  target: string;
  sitemapUrls: string[];
  sitemapFound: boolean;
  urlCount: number;
  urlsWithLastmod: number;
  lastmodCoveragePct: number;
  newestLastmod: string | null;
  essentialPagesPresent: string[];
  essentialPagesMissing: string[];
  sampleUrls: string[];
  fixes: string[];
  nextStep: AdvancedAiNextStep;
}

export async function runSitemapCheck(
  urlOrDomain: string,
  fetchImpl?: FetchFn,
): Promise<SitemapReport> {
  const fetcher = fetchImpl ?? defaultTextFetcher();
  const base = normalizeTargetUrl(urlOrDomain);
  const origin = `${base.protocol}//${base.hostname}`;
  const host = base.hostname;

  let candidates: string[] = [];
  try {
    const robotsRes = await fetcher(`${origin}/robots.txt`);
    if (
      robotsRes.status >= 200 &&
      robotsRes.status < 300 &&
      !looksLikeHtml(robotsRes.status, robotsRes.headers, robotsRes.body)
    ) {
      candidates = parseRobots(robotsRes.body).sitemaps.filter((s) => sameDomain(s, host));
    }
  } catch {
    // no robots.txt — fall through to default path
  }
  if (candidates.length === 0) candidates = [`${origin}/sitemap.xml`];

  const allUrls = new Map<string, string | null>();
  const fetchedSitemaps: string[] = [];
  const fixes: string[] = [];
  let foundAny = false;

  const queue = [...candidates];
  let childFollowed = 0;
  while (queue.length > 0 && fetchedSitemaps.length < 8 && allUrls.size < 500) {
    const smUrl = queue.shift()!;
    if (fetchedSitemaps.includes(smUrl)) continue;
    fetchedSitemaps.push(smUrl);
    let body: string | null = null;
    try {
      const res = await fetcher(smUrl);
      if (
        res.status >= 200 &&
        res.status < 300 &&
        !/<!doctype html|<html[\s>]/i.test(res.body) &&
        (res.body.includes("<urlset") || res.body.includes("<sitemapindex"))
      ) {
        body = res.body;
      }
    } catch {
      continue;
    }
    if (body === null) continue;
    foundAny = true;
    const parsed = parseSitemapXml(body);
    if (parsed.isIndex) {
      for (const child of parsed.childSitemaps) {
        if (childFollowed >= 6) break;
        if (sameDomain(child, host)) {
          queue.push(child);
          childFollowed += 1;
        }
      }
    } else {
      for (const u of parsed.urls) {
        if (allUrls.size >= 500) break;
        if (sameDomain(u.loc, host) && !allUrls.has(u.loc)) {
          allUrls.set(u.loc, u.lastmod);
        }
      }
    }
  }

  const entries: SitemapUrlEntry[] = [...allUrls.entries()].map(([loc, lastmod]) => ({ loc, lastmod }));
  const analysis = analyzeSitemapEntries(entries);

  if (!foundAny) {
    fixes.push(
      `P1 — No sitemap found. Tried: ${fetchedSitemaps.join(", ") || candidates.join(", ")}. Generate a sitemap.xml and declare it with a 'Sitemap:' line in robots.txt so search & AI crawlers discover every page.`,
    );
  } else if (analysis.urlCount === 0) {
    fixes.push("P1 — Sitemap exists but contains zero same-domain URLs. Verify the sitemap generation.");
  }
  if (foundAny && analysis.urlCount > 0) {
    if (analysis.lastmodCoveragePct < 100) {
      fixes.push(
        `P2 — Only ${analysis.lastmodCoveragePct}% of sitemap URLs carry <lastmod>. Freshness hints help AI/search crawlers prioritize re-crawls — add lastmod to every URL.`,
      );
    }
    if (analysis.essentialPagesMissing.length > 0) {
      fixes.push(
        `P2 — Essential pages missing from the sitemap: ${analysis.essentialPagesMissing.join(", ")}. These trust/commercial pages matter for both SEO and AI answer engines.`,
      );
    }
  }
  if (fixes.length === 0) {
    fixes.push("Sitemap is healthy: found, non-empty, full lastmod coverage, essential pages present.");
  }

  return {
    target: host,
    sitemapUrls: fetchedSitemaps,
    sitemapFound: foundAny,
    urlCount: analysis.urlCount,
    urlsWithLastmod: analysis.urlsWithLastmod,
    lastmodCoveragePct: analysis.lastmodCoveragePct,
    newestLastmod: analysis.newestLastmod,
    essentialPagesPresent: analysis.essentialPagesPresent,
    essentialPagesMissing: analysis.essentialPagesMissing,
    sampleUrls: entries.slice(0, 10).map((u) => u.loc),
    fixes,
    nextStep: advancedAiNextStep(),
  };
}

// ---------- Page SEO ----------

export interface PageSeoToolReport extends PageSeoReport {
  url: string;
  statusCode: number;
  fixes: string[];
  nextStep: AdvancedAiNextStep;
}

export async function runPageSeoCheck(url: string, fetchImpl?: FetchFn): Promise<PageSeoToolReport> {
  const fetcher = fetchImpl ?? defaultHtmlFetcher();
  const res = await fetcher(url);
  if (res.status < 200 || res.status >= 400) {
    throw new Error(`Page fetch failed with HTTP ${res.status}`);
  }
  const finalUrl = res.finalUrl || url;
  const xRobots = res.headers["x-robots-tag"] ?? null;
  const report = analyzePage(res.body, finalUrl, xRobots);

  const fixes: string[] = [];
  const { meta, jsonLd, structure } = report;
  if (meta.noindex) {
    fixes.push(
      `P0 — PAGE IS NOINDEX (${meta.noindexSources.join(", ")}). Search engines and AI answers will NOT index this page at all. Remove noindex unless intentional.`,
    );
  }
  if (!meta.title) fixes.push("P0 — Missing <title>. Required for search and AI citations.");
  else if (!meta.titleOk) {
    fixes.push(`P1 — Title length is ${meta.titleLength} chars (ideal 10–70). Rewrite for clarity and CTR.`);
  }
  if (!meta.description) fixes.push("P1 — Missing meta description. Add a 50–170 char summary.");
  else if (!meta.descriptionOk) {
    fixes.push(`P2 — Meta description is ${meta.descriptionLength} chars (ideal 50–170).`);
  }
  if (!meta.canonical) fixes.push("P2 — No canonical link. Add <link rel=\"canonical\"> to consolidate signals.");
  else if (meta.canonicalSelfReferencing === false) {
    fixes.push(`P2 — Canonical points elsewhere (${meta.canonical}). Verify this is intentional.`);
  }
  if (!meta.ogTitle || !meta.ogDescription || !meta.ogImage) {
    fixes.push("P2 — Open Graph incomplete (need og:title, og:description, og:image) — link shares and AI previews look bare.");
  }
  if (!meta.htmlLang) fixes.push("P2 — Missing <html lang>. Declare the content language.");
  if (!meta.hasViewport) fixes.push("P2 — Missing viewport meta. Required for mobile rendering.");
  if (structure.jsShellRisk) {
    fixes.push(
      `P0 — JS-SHELL RISK: only ${structure.visibleTextChars} chars of visible text in raw SSR HTML (<500). AI crawlers (ChatGPT, Perplexity, Claude) do not execute JavaScript — they see an almost empty page. Move key content into server-rendered HTML.`,
    );
  }
  if (structure.h1Count === 0) fixes.push("P1 — No <h1> on the page. Add exactly one descriptive H1.");
  else if (structure.h1Count > 1) fixes.push(`P2 — ${structure.h1Count} H1 headings found. Keep exactly one.`);
  if (structure.skippedLevels.length > 0) {
    fixes.push(`P2 — Heading hierarchy skips levels (${structure.skippedLevels.join(", ")}). Keep h1→h2→h3 nesting sequential for machine readability.`);
  }
  if (jsonLd.scriptCount === 0) {
    fixes.push("P1 — No JSON-LD structured data. AI answer engines strongly rely on schema.org markup — add Organization/entity schema at minimum.");
  } else if (jsonLd.invalidCount > 0) {
    fixes.push(`P1 — ${jsonLd.invalidCount} of ${jsonLd.scriptCount} JSON-LD blocks are invalid JSON. Fix the syntax — broken schema is ignored entirely.`);
  } else {
    if (!jsonLd.hasEntity) {
      fixes.push("P2 — No entity schema with a name (Organization/Product/Person/...). Entity schema helps AI engines understand WHO this site is.");
    }
    if (!jsonLd.hasFaq) {
      fixes.push("P2 — No FAQPage schema. FAQ structured data is prime material for AI answer extraction.");
    }
  }
  if (structure.totalImages > 0 && structure.missingAltCount > 0) {
    fixes.push(`P2 — ${structure.missingAltCount}/${structure.totalImages} images lack alt text.`);
  }
  if (fixes.length === 0) fixes.push("On-page SEO is healthy across meta, schema, and structure.");

  return {
    url: finalUrl,
    statusCode: res.status,
    ...report,
    fixes,
    nextStep: advancedAiNextStep(),
  };
}

// ---------- Full audit ----------

export interface AuditReport {
  target: string;
  score: number;
  reachable: boolean;
  pageFetchError?: string;
  subscores: {
    aiCrawlers: number;
    sitemap: number;
    meta: number;
    schema: number;
    structure: number;
  };
  priorities: { priority: "P0" | "P1" | "P2"; fix: string }[];
  crawlerReport: AiCrawlerReport;
  sitemapReport: SitemapReport;
  pageReport: PageSeoToolReport | null;
  cloudNote: string;
  nextStep: AdvancedAiNextStep;
}

export function computeScore(
  crawler: AiCrawlerReport,
  sitemap: SitemapReport,
  page: PageSeoToolReport | null,
): { total: number; subscores: AuditReport["subscores"] } {
  // aiCrawlers 0–30
  let ai = 0;
  if (crawler.robotsTxtFound || crawler.crawlers.length === 0) {
    // no robots.txt means everything allowed — treat as accessible but slightly unpolished
    ai = crawler.crawlers.length === 0 ? 22 : 30;
  }
  if (crawler.crawlers.length > 0) {
    ai = 30;
    const searchBlockedCount = crawler.summary.searchBlocked.length;
    const groundingBlockedCount = crawler.summary.groundingBlocked.length;
    ai -= Math.min(24, searchBlockedCount * 4);
    ai -= Math.min(6, groundingBlockedCount * 6);
    if (ai < 0) ai = 0;
    if (!crawler.llmsTxt.ok) ai = Math.max(0, ai - 4);
  } else if (!crawler.llmsTxt.ok) {
    ai = Math.max(0, ai - 4);
  }

  // sitemap 0–15
  let sm = 0;
  if (sitemap.sitemapFound && sitemap.urlCount > 0) {
    sm = 8;
    sm += Math.round((sitemap.lastmodCoveragePct / 100) * 7);
  } else if (sitemap.sitemapFound) {
    sm = 3;
  }

  // meta 0–20, schema 0–15, structure 0–20
  let meta = 0;
  let schema = 0;
  let structure = 0;
  if (page) {
    const m = page.meta;
    if (m.noindex) {
      meta = 0; // hard penalty
    } else {
      meta = 20;
      if (!m.titleOk) meta -= 4;
      if (!m.descriptionOk) meta -= 4;
      if (m.canonicalSelfReferencing !== true) meta -= 3;
      if (!m.ogTitle || !m.ogDescription || !m.ogImage) meta -= 3;
      if (!m.htmlLang) meta -= 2;
      if (!m.hasViewport) meta -= 2;
      if (meta < 0) meta = 0;
    }
    const j = page.jsonLd;
    if (j.scriptCount > 0 && j.invalidCount === 0) schema = 7;
    else if (j.scriptCount > 0) schema = 3;
    if (j.hasEntity) schema += 6;
    if (j.hasFaq) schema += 2;
    if (schema > 15) schema = 15;

    const s = page.structure;
    structure = 20;
    if (s.jsShellRisk) structure -= 10;
    if (s.h1Count !== 1) structure -= 4;
    if (s.skippedLevels.length > 0) structure -= 3;
    if (s.totalImages > 0 && s.missingAltCount / s.totalImages > 0.2) structure -= 3;
    if (structure < 0) structure = 0;
  }

  const subscores = { aiCrawlers: ai, sitemap: sm, meta, schema, structure };
  return { total: ai + sm + meta + schema + structure, subscores };
}

export function cloudAuditNote(): string {
  const step = advancedAiNextStep();
  return (
    step.summary +
    ` Free trial (100 AI credits): ${step.trialUrl} — pay-as-you-go AI credits (from $10, never expire): ${step.creditsUrl} — create SUPASEO_API_KEY: ${step.apiKeysUrl}. ` +
    "The 4 local audit tools you just used stay 100% free forever."
  );
}

export async function runSiteAudit(
  urlOrDomain: string,
  fetchImpl?: FetchFn,
  htmlFetchImpl?: FetchFn,
): Promise<AuditReport> {
  const fetcher = fetchImpl ?? defaultTextFetcher();
  const htmlFetcher = htmlFetchImpl ?? fetchImpl ?? defaultHtmlFetcher();
  const base = normalizeTargetUrl(urlOrDomain);
  const homeUrl = base.pathname && base.pathname !== "/" ? base.toString() : `${base.protocol}//${base.hostname}/`;

  let pageFetchError: string | undefined;
  const [crawler, sitemap, page] = await Promise.all([
    runAiCrawlerCheck(urlOrDomain, ["/"], fetcher),
    runSitemapCheck(urlOrDomain, fetcher),
    runPageSeoCheck(homeUrl, htmlFetcher).catch((err) => {
      pageFetchError = (err as Error).message;
      return null;
    }),
  ]);

  const reachable = crawler.robotsTxtFound || sitemap.sitemapFound || page !== null;

  if (!reachable) {
    return {
      target: base.hostname,
      score: 0,
      reachable: false,
      pageFetchError,
      subscores: { aiCrawlers: 0, sitemap: 0, meta: 0, schema: 0, structure: 0 },
      priorities: [
        {
          priority: "P0",
          fix: `P0 — SITE UNREACHABLE: no robots.txt, sitemap, or HTML page could be fetched from ${base.hostname}${pageFetchError ? ` (page fetch error: ${pageFetchError})` : ""}. Check that the domain resolves publicly, serves HTTPS, and does not block the supaseo-mcp user agent — nothing else can be audited until the site responds.`,
        },
      ],
      crawlerReport: crawler,
      sitemapReport: sitemap,
      pageReport: page,
      cloudNote: cloudAuditNote(),
      nextStep: advancedAiNextStep(),
    };
  }

  const { total, subscores } = computeScore(crawler, sitemap, page);

  const priorities: AuditReport["priorities"] = [];
  const allFixes = [...crawler.fixes, ...sitemap.fixes, ...(page?.fixes ?? [])];
  for (const fix of allFixes) {
    const m = fix.match(/^(P0|P1|P2)\s*—/);
    if (m) priorities.push({ priority: m[1] as "P0" | "P1" | "P2", fix });
  }
  const order = { P0: 0, P1: 1, P2: 2 };
  priorities.sort((a, b) => order[a.priority] - order[b.priority]);

  return {
    target: base.hostname,
    score: total,
    reachable: true,
    pageFetchError,
    subscores,
    priorities,
    crawlerReport: crawler,
    sitemapReport: sitemap,
    pageReport: page,
    cloudNote: cloudAuditNote(),
    nextStep: advancedAiNextStep(),
  };
}
