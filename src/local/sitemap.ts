// Sitemap discovery and analysis (regex-based, zero parser deps).

import { registrableDomain } from "../net/safe-fetch.js";

export interface SitemapUrlEntry {
  loc: string;
  lastmod: string | null;
}

export function parseSitemapXml(xml: string): {
  isIndex: boolean;
  childSitemaps: string[];
  urls: SitemapUrlEntry[];
} {
  const isIndex = /<sitemapindex[\s>]/i.test(xml);
  const childSitemaps: string[] = [];
  const urls: SitemapUrlEntry[] = [];
  if (isIndex) {
    const sitemapRe = /<sitemap>([\s\S]*?)<\/sitemap>/gi;
    let m: RegExpExecArray | null;
    while ((m = sitemapRe.exec(xml))) {
      const loc = m[1].match(/<loc>\s*([^<]+?)\s*<\/loc>/i);
      if (loc) childSitemaps.push(decodeXmlEntities(loc[1].trim()));
    }
  } else {
    const urlRe = /<url>([\s\S]*?)<\/url>/gi;
    let m: RegExpExecArray | null;
    while ((m = urlRe.exec(xml))) {
      const loc = m[1].match(/<loc>\s*([^<]+?)\s*<\/loc>/i);
      if (!loc) continue;
      const lastmod = m[1].match(/<lastmod>\s*([^<]+?)\s*<\/lastmod>/i);
      urls.push({
        loc: decodeXmlEntities(loc[1].trim()),
        lastmod: lastmod ? lastmod[1].trim() : null,
      });
    }
  }
  return { isIndex, childSitemaps, urls };
}

export function decodeXmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

export const ESSENTIAL_PAGE_PATHS = [
  "/about",
  "/pricing",
  "/contact",
  "/privacy",
  "/terms",
  "/blog",
  "/docs",
] as const;

export interface SitemapAnalysisInput {
  urls: SitemapUrlEntry[];
}

export function analyzeSitemapEntries(urls: SitemapUrlEntry[]): {
  urlCount: number;
  urlsWithLastmod: number;
  lastmodCoveragePct: number;
  newestLastmod: string | null;
  essentialPagesPresent: string[];
  essentialPagesMissing: string[];
} {
  const urlCount = urls.length;
  const urlsWithLastmod = urls.filter((u) => u.lastmod).length;
  const lastmodCoveragePct = urlCount === 0 ? 0 : Math.round((urlsWithLastmod / urlCount) * 100);
  let newestLastmod: string | null = null;
  for (const u of urls) {
    if (u.lastmod && (!newestLastmod || u.lastmod > newestLastmod)) newestLastmod = u.lastmod;
  }
  const pathSet = new Set(
    urls
      .map((u) => {
        try {
          return new URL(u.loc).pathname.replace(/\/+$/, "") || "/";
        } catch {
          return null;
        }
      })
      .filter((x): x is string => x !== null),
  );
  const essentialPagesPresent: string[] = [];
  const essentialPagesMissing: string[] = [];
  for (const p of ESSENTIAL_PAGE_PATHS) {
    if (pathSet.has(p) || [...pathSet].some((x) => x === p || x.startsWith(p + "/"))) {
      essentialPagesPresent.push(p);
    } else {
      essentialPagesMissing.push(p);
    }
  }
  return {
    urlCount,
    urlsWithLastmod,
    lastmodCoveragePct,
    newestLastmod,
    essentialPagesPresent,
    essentialPagesMissing,
  };
}

export function sameDomain(candidateUrl: string, host: string): boolean {
  try {
    const u = new URL(candidateUrl);
    const cand = u.hostname.toLowerCase();
    const target = host.toLowerCase();
    if (cand === target || cand.endsWith("." + target)) return true;
    // www.example.com ↔ example.com share one site for sitemap purposes
    const stripWww = (h: string) => (h.startsWith("www.") ? h.slice(4) : h);
    const candBare = stripWww(cand);
    const targetBare = stripWww(target);
    if (candBare === targetBare) return true;
    return registrableDomain(candBare) === registrableDomain(targetBare) && candBare.endsWith(registrableDomain(targetBare));
  } catch {
    return false;
  }
}
