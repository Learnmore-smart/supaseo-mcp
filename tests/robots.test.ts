import { describe, it, expect } from "vitest";
import {
  parseRobots,
  isPathAllowed,
  evaluateCrawlers,
  buildRobotsFixSnippet,
  checkLlmsTxt,
  AI_CRAWLERS,
} from "../src/local/robots.js";
import { runAiCrawlerCheck } from "../src/local/checks.js";
import type { FetchFn } from "../src/net/safe-fetch.js";

function makeFetcher(map: Record<string, string>): FetchFn {
  return async (url: string) => {
    for (const [key, body] of Object.entries(map)) {
      if (url.endsWith(key) || url === key) {
        return { status: 200, headers: {}, body, finalUrl: url };
      }
    }
    return { status: 404, headers: {}, body: "", finalUrl: url };
  };
}

describe("parseRobots + RFC 9309 evaluation", () => {
  it("case-insensitive user-agent matching and star fallback", () => {
    const parsed = parseRobots("User-agent: GPTBot\nDisallow: /\nUser-agent: *\nAllow: /\n");
    expect(isPathAllowed(parsed, "gptbot", "/")).toBe(false);
    expect(isPathAllowed(parsed, "GPTBOT", "/")).toBe(false);
    expect(isPathAllowed(parsed, "SomeRandomBot", "/")).toBe(true);
  });

  it("wildcard * and $ end-anchor", () => {
    const parsed = parseRobots("User-agent: *\nDisallow: /private/*\nDisallow: /*.pdf$\n");
    expect(isPathAllowed(parsed, "x", "/private/secret")).toBe(false);
    expect(isPathAllowed(parsed, "x", "/private")).toBe(true); // no trailing slash segment match
    expect(isPathAllowed(parsed, "x", "/doc/file.pdf")).toBe(false);
    expect(isPathAllowed(parsed, "x", "/doc/file.pdfx")).toBe(true);
    expect(isPathAllowed(parsed, "x", "/public/page")).toBe(true);
  });

  it("longest-match specificity", () => {
    const parsed = parseRobots("User-agent: *\nDisallow: /\nAllow: /public/\n");
    expect(isPathAllowed(parsed, "x", "/public/page")).toBe(true);
    expect(isPathAllowed(parsed, "x", "/other")).toBe(false);
  });

  it("Allow wins tie over Disallow", () => {
    const parsed = parseRobots("User-agent: *\nDisallow: /page\nAllow: /page\n");
    expect(isPathAllowed(parsed, "x", "/page")).toBe(true);
  });

  it("percent-encoding normalization (case-insensitive hex)", () => {
    const parsed = parseRobots("User-agent: *\nDisallow: /%2fsecure\n");
    expect(isPathAllowed(parsed, "x", "/%2Fsecure")).toBe(false);
  });

  it("empty disallow means allow all", () => {
    const parsed = parseRobots("User-agent: *\nDisallow:\n");
    expect(isPathAllowed(parsed, "x", "/anything")).toBe(true);
  });

  it("distinguishes specific crawler groups from star group", () => {
    const robots = [
      "User-agent: *",
      "Disallow: /",
      "User-agent: OAI-SearchBot",
      "Allow: /",
      "",
    ].join("\n");
    const parsed = parseRobots(robots);
    const access = evaluateCrawlers(parsed, ["/"]);
    const byToken = Object.fromEntries(access.map((c) => [c.token, c.allowed]));
    expect(byToken["OAI-SearchBot"]).toBe(true); // specific group overrides '*'
    expect(byToken["PerplexityBot"]).toBe(false); // falls back to '*' disallow
    expect(byToken["ClaudeBot"]).toBe(false);
    expect(byToken["GPTBot"]).toBe(false);
  });

  it("more specific crawler token beats shorter prefix", () => {
    // Perplexity-User must not be caught by a PerplexityBot rule or vice versa;
    // RFC 9309: the crawler uses the group with the longest matching token.
    const robots = [
      "User-agent: PerplexityBot",
      "Disallow: /",
      "User-agent: Perplexity-User",
      "Allow: /",
      "User-agent: *",
      "Allow: /",
      "",
    ].join("\n");
    const parsed = parseRobots(robots);
    const access = evaluateCrawlers(parsed, ["/"]);
    const byToken = Object.fromEntries(access.map((c) => [c.token, c.allowed]));
    expect(byToken["PerplexityBot"]).toBe(false);
    expect(byToken["Perplexity-User"]).toBe(true);
  });

  it("handles all 16 crawlers in the registry", () => {
    expect(AI_CRAWLERS).toHaveLength(16);
    const tokens = AI_CRAWLERS.map((c) => c.token);
    for (const t of [
      "OAI-SearchBot", "ChatGPT-User", "PerplexityBot", "Perplexity-User",
      "Claude-SearchBot", "Claude-User", "Googlebot", "Bingbot", "DuckAssistBot",
      "MistralAI-User", "Google-Extended", "GPTBot", "ClaudeBot",
      "Applebot-Extended", "Meta-ExternalAgent", "Amazonbot",
    ]) {
      expect(tokens).toContain(t);
    }
  });
});

describe("checkLlmsTxt", () => {
  it("valid file passes", () => {
    const r = checkLlmsTxt("# My Site\n\nSome text\n\n- [Docs](https://example.com/docs)\n");
    expect(r).toEqual({ found: true, hasTitle: true, hasPageLinks: true, ok: true });
  });
  it("missing title fails", () => {
    const r = checkLlmsTxt("- [Docs](https://example.com/docs)\n");
    expect(r.ok).toBe(false);
    expect(r.hasTitle).toBe(false);
  });
  it("missing page links fails", () => {
    const r = checkLlmsTxt("# My Site\n\ntext only\n");
    expect(r.ok).toBe(false);
    expect(r.hasPageLinks).toBe(false);
  });
  it("missing file reports not found", () => {
    expect(checkLlmsTxt(null).found).toBe(false);
  });
});

describe("runAiCrawlerCheck integration", () => {
  it("distinguishes P0 search blocks, P1 grounding, training opt-outs; emits fix snippet", async () => {
    const robots = [
      "User-agent: PerplexityBot",
      "Disallow: /",
      "User-agent: Claude-SearchBot",
      "Disallow: /",
      "User-agent: Google-Extended",
      "Disallow: /",
      "User-agent: GPTBot",
      "Disallow: /",
      "User-agent: *",
      "Allow: /",
      "",
    ].join("\n");
    const llms = "# Site\n\n- [Home](https://example.com/)\n";
    const report = await runAiCrawlerCheck("example.com", ["/"], makeFetcher({
      "https://example.com/robots.txt": robots,
      "https://example.com/llms.txt": llms,
    }));
    expect(report.robotsTxtFound).toBe(true);
    expect(report.summary.searchBlocked).toContain("PerplexityBot");
    expect(report.summary.searchBlocked).toContain("Claude-SearchBot");
    expect(report.summary.searchBlocked).not.toContain("GPTBot");
    expect(report.summary.groundingBlocked).toEqual(["Google-Extended"]);
    expect(report.summary.trainingBlocked).toEqual(["GPTBot"]);
    expect(report.fixes.some((f) => f.startsWith("P0"))).toBe(true);
    expect(report.fixes.some((f) => f.startsWith("P1"))).toBe(true);
    expect(report.fixes.some((f) => f.startsWith("INFO"))).toBe(true);
    expect(report.fixSnippet).toBeTruthy();
    expect(report.fixSnippet).toContain("User-agent: PerplexityBot");
    expect(report.fixSnippet).toContain("Allow: /");
    expect(report.llmsTxt.ok).toBe(true);
  });

  it("missing robots.txt: all allowed, advisory output, no fix snippet", async () => {
    const report = await runAiCrawlerCheck("example.com", ["/"], makeFetcher({}));
    expect(report.robotsTxtFound).toBe(false);
    expect(report.fixSnippet).toBeNull();
    expect(report.fixes[0]).toMatch(/No robots\.txt/);
  });

  it("respects multiple checked paths", async () => {
    const robots = "User-agent: *\nDisallow: /admin\n";
    const report = await runAiCrawlerCheck("example.com", ["/", "/admin"], makeFetcher({
      "https://example.com/robots.txt": robots,
    }));
    const gpt = report.crawlers.find((c) => c.token === "GPTBot")!;
    expect(gpt.allowed).toBe(false);
    expect(gpt.blockedPaths).toEqual(["/admin"]);
  });

  it("rejects SPA HTML 200 fallbacks for robots.txt and llms.txt", async () => {
    const spaShell = "<!doctype html><html><body><div id=\"root\"></div></body></html>";
    const report = await runAiCrawlerCheck("example.com", ["/"], makeFetcher({
      "https://example.com/robots.txt": spaShell,
      "https://example.com/llms.txt": spaShell,
    }));
    expect(report.robotsTxtFound).toBe(false);
    expect(report.llmsTxt.found).toBe(false);
  });

  it("fix snippet has no blanket star-allow that could expose private paths", () => {
    const snippet = buildRobotsFixSnippet(["OAI-SearchBot"]);
    expect(snippet).not.toContain("User-agent: *");
    expect(snippet).toContain("User-agent: OAI-SearchBot");
    expect(snippet.toLowerCase()).toContain("private");
  });

  it("buildRobotsFixSnippet outputs per-crawler allow stanzas", () => {
    const snippet = buildRobotsFixSnippet(["OAI-SearchBot", "PerplexityBot"]);
    expect(snippet).toMatch(/User-agent: OAI-SearchBot\nAllow: \//);
    expect(snippet).toMatch(/User-agent: PerplexityBot\nAllow: \//);
  });
});
