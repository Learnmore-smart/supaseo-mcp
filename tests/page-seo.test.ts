import { describe, it, expect } from "vitest";
import { analyzePage, analyzeStructure, extractVisibleText, analyzeJsonLd, analyzeMeta } from "../src/local/page-seo.js";
import { runPageSeoCheck } from "../src/local/checks.js";
import type { FetchFn } from "../src/net/safe-fetch.js";

const URL = "https://example.com/";

function htmlPage(overrides: Partial<{
  title: string | null;
  description: string | null;
  canonical: string | null;
  robotsMeta: string | null;
  body: string;
  lang: string | null;
  jsonLd: string | null;
  og: boolean;
}> = {}): string {
  const o = {
    title: "Example — the best example site for testing",
    description: "This is a solid meta description that is long enough to pass the fifty character minimum rule easily.",
    canonical: "https://example.com/",
    robotsMeta: null as string | null,
    body: `<h1>Welcome to Example</h1><p>${"real content words ".repeat(60)}</p>`,
    lang: "en",
    jsonLd: null as string | null,
    og: true,
    ...overrides,
  };
  return `<!DOCTYPE html>
<html${o.lang ? ` lang="${o.lang}"` : ""}>
<head>
${o.title !== null ? `<title>${o.title}</title>` : ""}
${o.description !== null ? `<meta name="description" content="${o.description}">` : ""}
${o.canonical !== null ? `<link rel="canonical" href="${o.canonical}">` : ""}
${o.robotsMeta ? `<meta name="robots" content="${o.robotsMeta}">` : ""}
${o.og ? `<meta property="og:title" content="t"><meta property="og:description" content="d"><meta property="og:image" content="https://example.com/i.png">` : ""}
<meta name="viewport" content="width=device-width, initial-scale=1">
${o.jsonLd ? `<script type="application/ld+json">${o.jsonLd}</script>` : ""}
</head>
<body>${o.body}</body>
</html>`;
}

describe("meta analysis", () => {
  it("healthy page passes title/description/canonical/og/lang/viewport", () => {
    const meta = analyzeMeta(htmlPage(), URL, null);
    expect(meta.titleOk).toBe(true);
    expect(meta.descriptionOk).toBe(true);
    expect(meta.canonicalSelfReferencing).toBe(true);
    expect(meta.noindex).toBe(false);
    expect(meta.ogTitle).toBe(true);
    expect(meta.ogImage).toBe(true);
    expect(meta.htmlLang).toBe("en");
    expect(meta.hasViewport).toBe(true);
  });

  it("flags too-short and too-long titles", () => {
    expect(analyzeMeta(htmlPage({ title: "Short" }), URL, null).titleOk).toBe(false);
    expect(analyzeMeta(htmlPage({ title: "x".repeat(80) }), URL, null).titleOk).toBe(false);
  });

  it("canonical mismatch detection (different path)", () => {
    const meta = analyzeMeta(htmlPage({ canonical: "https://example.com/other" }), URL, null);
    expect(meta.canonicalSelfReferencing).toBe(false);
  });

  it("canonical self-check tolerates www and trailing slash", () => {
    const meta = analyzeMeta(htmlPage({ canonical: "https://www.example.com/" }), URL, null);
    expect(meta.canonicalSelfReferencing).toBe(true);
  });

  it("detects noindex via meta robots, googlebot, and X-Robots-Tag", () => {
    expect(analyzeMeta(htmlPage({ robotsMeta: "noindex, nofollow" }), URL, null).noindex).toBe(true);
    const g = analyzeMeta(htmlPage(), URL, null);
    expect(g.noindex).toBe(false);
    const viaHeader = analyzeMeta(htmlPage(), URL, "noindex");
    expect(viaHeader.noindex).toBe(true);
    expect(viaHeader.noindexSources).toContain("X-Robots-Tag header");
    const viaGooglebot = analyzeMeta(
      htmlPage().replace("</head>", '<meta name="googlebot" content="noindex"></head>'),
      URL,
      null,
    );
    expect(viaGooglebot.noindex).toBe(true);
  });
});

describe("json-ld analysis", () => {
  it("extracts types, detects entity and faq", () => {
    const jsonLd = JSON.stringify({
      "@context": "https://schema.org",
      "@type": "Organization",
      name: "Example Inc",
    });
    const faq = JSON.stringify({
      "@type": "FAQPage",
      mainEntity: [{ "@type": "Question", name: "Q?" }],
    });
    const html = htmlPage({ jsonLd }).replace("</head>", `<script type="application/ld+json">${faq}</script></head>`);
    const info = analyzeJsonLd(html);
    expect(info.scriptCount).toBe(2);
    expect(info.invalidCount).toBe(0);
    expect(info.types).toContain("Organization");
    expect(info.types).toContain("FAQPage");
    expect(info.hasEntity).toBe(true);
    expect(info.hasFaq).toBe(true);
  });

  it("strips schema.org prefix from types", () => {
    const jsonLd = JSON.stringify({ "@type": "https://schema.org/Product", name: "P" });
    expect(analyzeJsonLd(htmlPage({ jsonLd })).types).toContain("Product");
  });

  it("counts invalid JSON blocks", () => {
    const info = analyzeJsonLd(htmlPage({ jsonLd: "{not valid json" }));
    expect(info.invalidCount).toBe(1);
    expect(info.hasEntity).toBe(false);
  });

  it("entity without a name does not count", () => {
    const jsonLd = JSON.stringify({ "@type": "Organization" });
    expect(analyzeJsonLd(htmlPage({ jsonLd })).hasEntity).toBe(false);
  });

  it("FAQPage with empty mainEntity does not count", () => {
    const jsonLd = JSON.stringify({ "@type": "FAQPage", mainEntity: [] });
    expect(analyzeJsonLd(htmlPage({ jsonLd })).hasFaq).toBe(false);
  });

  it("detects nested types inside @graph", () => {
    const jsonLd = JSON.stringify({
      "@context": "https://schema.org",
      "@graph": [{ "@type": "SoftwareApplication", name: "App" }],
    });
    const info = analyzeJsonLd(htmlPage({ jsonLd }));
    expect(info.types).toContain("SoftwareApplication");
    expect(info.hasEntity).toBe(true);
  });
});

describe("structure analysis", () => {
  it("strips script/style/noscript/template/svg and counts visible chars", () => {
    const html = `<html><body>
      <script>var x = "${"code ".repeat(200)}";</script>
      <style>.a{${"color:red;".repeat(100)}}</style>
      <noscript>${"no".repeat(300)}</noscript>
      <template>${"t".repeat(600)}</template>
      <svg><text>svgtext</text></svg>
      <!-- a long comment ${"c".repeat(500)} -->
      <p>Hello world this is visible.</p>
    </body></html>`;
    const text = extractVisibleText(html);
    expect(text).not.toContain("code");
    expect(text).not.toContain("color");
    expect(text).not.toContain("svgtext");
    expect(text).toContain("Hello world");
    expect(text.length).toBeLessThan(100);
  });

  it("flags JS-shell risk under 500 chars", () => {
    const s = analyzeStructure("<html><body><div id=\"root\"></div><script src=\"app.js\"></script></body></html>", URL);
    expect(s.jsShellRisk).toBe(true);
    expect(s.visibleTextChars).toBeLessThan(500);
  });

  it("no JS-shell risk with real content", () => {
    const s = analyzeStructure(htmlPage(), URL);
    expect(s.jsShellRisk).toBe(false);
  });

  it("extracts h1 count/texts and skipped levels", () => {
    const s = analyzeStructure(
      `<html><body><h1>Main title</h1><h3>Skipped h2</h3><h2>Late h2</h2><h2>Second</h2></body></html>`,
      URL,
    );
    expect(s.h1Count).toBe(1);
    expect(s.h1Texts[0]).toBe("Main title");
    expect(s.headingCounts.h2).toBe(2);
    expect(s.skippedLevels).toContain("h1 -> h3");
  });

  it("image alt coverage", () => {
    const s = analyzeStructure(
      `<html><body><img src="a.png"><img src="b.png" alt="bee"><img src="c.png" alt=""></body></html>`,
      URL,
    );
    expect(s.totalImages).toBe(3);
    expect(s.missingAltCount).toBe(2);
  });

  it("ignores headings/images/links embedded in script payloads (__NEXT_DATA__, RSC flight)", () => {
    const s = analyzeStructure(
      `<html><body>
        <h1>Real Title</h1>
        <script id="__NEXT_DATA__" type="application/json">{"html":"<h1>Fake Title</h1><img src='x.png'><a href='/fake'>f</a>"}</script>
        <script>self.__next_f.push(["<h2>Also fake</h2><a href=\\"/fake2\\">x</a>"])</script>
      </body></html>`,
      URL,
    );
    expect(s.h1Count).toBe(1);
    expect(s.h1Texts).toEqual(["Real Title"]);
    expect(s.headingCounts.h2).toBe(0);
    expect(s.totalImages).toBe(0);
    expect(s.internalLinks).toBe(0);
  });

  it("ignores markup inside HTML comments", () => {
    const s = analyzeStructure(
      `<html><body><h1>Real</h1><!-- <h1>Commented out</h1> <img src="y.png"> --></body></html>`,
      URL,
    );
    expect(s.h1Count).toBe(1);
    expect(s.totalImages).toBe(0);
  });

  it("internal vs external links", () => {
    const s = analyzeStructure(
      `<html><body>
        <a href="/about">a</a>
        <a href="https://example.com/x">b</a>
        <a href="https://other.com/y">c</a>
        <a href="#frag">d</a>
        <a href="mailto:x@y.z">e</a>
      </body></html>`,
      URL,
    );
    expect(s.internalLinks).toBe(2);
    expect(s.externalLinks).toBe(1);
  });
});

describe("runPageSeoCheck", () => {
  const fetcher: FetchFn = async (url) => ({
    status: 200,
    headers: {},
    body: htmlPage({
      jsonLd: JSON.stringify({ "@type": "Organization", name: "Example" }),
    }),
    finalUrl: url,
  });

  it("healthy page yields no P0/P1 meta fixes", async () => {
    const report = await runPageSeoCheck(URL, fetcher);
    expect(report.statusCode).toBe(200);
    expect(report.meta.titleOk).toBe(true);
    expect(report.fixes.some((f) => f.startsWith("P0"))).toBe(false);
  });

  it("noindex produces a P0 fix", async () => {
    const noindexFetcher: FetchFn = async (url) => ({
      status: 200,
      headers: { "x-robots-tag": "noindex" },
      body: htmlPage(),
      finalUrl: url,
    });
    const report = await runPageSeoCheck(URL, noindexFetcher);
    expect(report.meta.noindex).toBe(true);
    expect(report.fixes.some((f) => f.startsWith("P0 — PAGE IS NOINDEX"))).toBe(true);
  });

  it("JS-shell produces a P0 fix", async () => {
    const shellFetcher: FetchFn = async (url) => ({
      status: 200,
      headers: {},
      body: htmlPage({ body: `<div id="root"></div><script src="/app.js"></script>` }),
      finalUrl: url,
    });
    const report = await runPageSeoCheck(URL, shellFetcher);
    expect(report.structure.jsShellRisk).toBe(true);
    expect(report.fixes.some((f) => f.includes("JS-SHELL RISK"))).toBe(true);
  });

  it("analyzePage combines all sections", () => {
    const report = analyzePage(htmlPage(), URL, null);
    expect(report.meta).toBeDefined();
    expect(report.jsonLd).toBeDefined();
    expect(report.structure).toBeDefined();
  });
});
