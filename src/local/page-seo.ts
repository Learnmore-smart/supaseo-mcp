// On-page SEO extraction from raw SSR HTML (regex-based, zero parser deps).

export interface MetaInfo {
  title: string | null;
  titleLength: number;
  titleOk: boolean;
  description: string | null;
  descriptionLength: number;
  descriptionOk: boolean;
  canonical: string | null;
  canonicalSelfReferencing: boolean | null;
  noindex: boolean;
  noindexSources: string[];
  ogTitle: boolean;
  ogDescription: boolean;
  ogImage: boolean;
  htmlLang: string | null;
  hasViewport: boolean;
}

export interface JsonLdInfo {
  scriptCount: number;
  invalidCount: number;
  types: string[];
  hasEntity: boolean;
  hasFaq: boolean;
}

export interface StructureInfo {
  visibleTextChars: number;
  jsShellRisk: boolean;
  h1Count: number;
  h1Texts: string[];
  headingCounts: Record<string, number>;
  skippedLevels: string[];
  totalImages: number;
  missingAltCount: number;
  internalLinks: number;
  externalLinks: number;
}

export interface PageSeoReport {
  meta: MetaInfo;
  jsonLd: JsonLdInfo;
  structure: StructureInfo;
}

const ENTITY_TYPES = new Set([
  "Organization",
  "LocalBusiness",
  "Corporation",
  "SoftwareApplication",
  "WebApplication",
  "Product",
  "Service",
  "Person",
  "Store",
  "Restaurant",
  "Dentist",
  "FinancialService",
  "LegalService",
  "MedicalBusiness",
  "ProfessionalService",
  "HomeAndConstructionBusiness",
  "AutomotiveBusiness",
  "FoodEstablishment",
  "HealthAndBeautyBusiness",
  "LodgingBusiness",
]);

function stripTags(s: string): string {
  return s.replace(/<[^>]*>/g, "");
}

function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ");
}

function getAttr(tag: string, name: string): string | null {
  const re = new RegExp(`${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i");
  const m = tag.match(re);
  if (!m) return null;
  return decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
}

function metaContent(html: string, key: string, attr: "name" | "property"): string | null {
  const tagRe = /<meta\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(html))) {
    const tag = m[0];
    const attrVal = getAttr(tag, attr);
    if (attrVal && attrVal.toLowerCase() === key.toLowerCase()) {
      return getAttr(tag, "content");
    }
  }
  return null;
}

export function extractVisibleText(html: string): string {
  let s = html;
  s = s.replace(/<!--[\s\S]*?-->/g, " ");
  s = s.replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1>/gi, " ");
  s = stripTags(s);
  s = decodeEntities(s);
  return s.replace(/\s+/g, " ").trim();
}

export function extractJsonLd(html: string): unknown[] {
  const blocks: string[] = [];
  const re = /<script\b[^>]*type\s*=\s*("application\/ld\+json"|'application\/ld\+json'|application\/ld\+json)[^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    blocks.push(m[2]);
  }
  const parsed: unknown[] = [];
  for (const b of blocks) {
    try {
      parsed.push(JSON.parse(b.trim()));
    } catch {
      parsed.push(Symbol.for("invalid") as unknown);
    }
  }
  return parsed;
}

function collectTypes(node: unknown, out: Set<string>, depth: number): void {
  if (depth > 8 || node === null || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) collectTypes(item, out, depth + 1);
    return;
  }
  const obj = node as Record<string, unknown>;
  const t = obj["@type"];
  const addType = (val: string) => {
    out.add(val.replace(/^https?:\/\/schema\.org\//i, ""));
  };
  if (typeof t === "string") addType(t);
  else if (Array.isArray(t)) for (const x of t) if (typeof x === "string") addType(x);
  for (const v of Object.values(obj)) {
    if (v !== null && typeof v === "object") collectTypes(v, out, depth + 1);
  }
}

function findNodes(node: unknown, predicate: (obj: Record<string, unknown>) => boolean, depth: number, results: Record<string, unknown>[]): void {
  if (depth > 8 || node === null || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) findNodes(item, predicate, depth + 1, results);
    return;
  }
  const obj = node as Record<string, unknown>;
  if (predicate(obj)) results.push(obj);
  for (const v of Object.values(obj)) {
    if (v !== null && typeof v === "object") findNodes(v, predicate, depth + 1, results);
  }
}

function nodeTypes(obj: Record<string, unknown>): string[] {
  const t = obj["@type"];
  const arr = Array.isArray(t) ? t : [t];
  return arr.filter((x): x is string => typeof x === "string").map((x) => x.replace(/^https?:\/\/schema\.org\//i, ""));
}

export function analyzeJsonLd(html: string): JsonLdInfo {
  const raw = extractJsonLd(html);
  const scriptCount = raw.length;
  const invalidCount = raw.filter((x) => typeof x === "symbol").length;
  const valid = raw.filter((x) => typeof x !== "symbol");
  const types = new Set<string>();
  for (const doc of valid) collectTypes(doc, types, 0);

  let hasEntity = false;
  const entityNodes: Record<string, unknown>[] = [];
  for (const doc of valid) {
    findNodes(
      doc,
      (obj) => nodeTypes(obj).some((t) => ENTITY_TYPES.has(t)),
      0,
      entityNodes,
    );
  }
  for (const n of entityNodes) {
    if (typeof n.name === "string" && n.name.trim().length > 0) {
      hasEntity = true;
      break;
    }
  }

  let hasFaq = false;
  const faqNodes: Record<string, unknown>[] = [];
  for (const doc of valid) {
    findNodes(doc, (obj) => nodeTypes(obj).includes("FAQPage"), 0, faqNodes);
  }
  for (const n of faqNodes) {
    if (Array.isArray(n.mainEntity) && n.mainEntity.length > 0) {
      hasFaq = true;
      break;
    }
  }

  return {
    scriptCount,
    invalidCount,
    types: [...types].sort(),
    hasEntity,
    hasFaq,
  };
}

function normalizeForCanonicalCompare(u: string): string | null {
  try {
    const url = new URL(u);
    let host = url.hostname.toLowerCase();
    if (host.startsWith("www.")) host = host.slice(4);
    let path = url.pathname.replace(/\/+$/, "") || "/";
    return host + path;
  } catch {
    return null;
  }
}

export function analyzeMeta(rawHtml: string, pageUrl: string, xRobotsTag: string | null): MetaInfo {
  const html = rawHtml.replace(/<!--[\s\S]*?-->/g, " ");
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeEntities(stripTags(titleMatch[1])).trim() : null;
  const titleLength = title?.length ?? 0;
  const description = metaContent(html, "description", "name");
  const descriptionLength = description?.length ?? 0;

  let canonical: string | null = null;
  const linkRe = /<link\b[^>]*>/gi;
  let lm: RegExpExecArray | null;
  while ((lm = linkRe.exec(html))) {
    const tag = lm[0];
    const rel = getAttr(tag, "rel");
    if (rel && rel.toLowerCase().split(/\s+/).includes("canonical")) {
      canonical = getAttr(tag, "href");
      break;
    }
  }
  let canonicalSelfReferencing: boolean | null = null;
  if (canonical) {
    try {
      const abs = new URL(canonical, pageUrl).toString();
      const a = normalizeForCanonicalCompare(abs);
      const b = normalizeForCanonicalCompare(pageUrl);
      canonicalSelfReferencing = a !== null && b !== null && a === b;
    } catch {
      canonicalSelfReferencing = false;
    }
  }

  const noindexSources: string[] = [];
  const robotsMeta = metaContent(html, "robots", "name");
  if (robotsMeta && /noindex/i.test(robotsMeta)) noindexSources.push('meta name="robots"');
  const googlebotMeta = metaContent(html, "googlebot", "name");
  if (googlebotMeta && /noindex/i.test(googlebotMeta)) noindexSources.push('meta name="googlebot"');
  if (xRobotsTag && /noindex/i.test(xRobotsTag)) noindexSources.push("X-Robots-Tag header");
  const noindex = noindexSources.length > 0;

  const htmlTagMatch = html.match(/<html\b[^>]*>/i);
  const htmlLang = htmlTagMatch ? getAttr(htmlTagMatch[0], "lang") : null;
  const hasViewport = metaContent(html, "viewport", "name") !== null;

  return {
    title,
    titleLength,
    titleOk: title !== null && titleLength >= 10 && titleLength <= 70,
    description,
    descriptionLength,
    descriptionOk: description !== null && descriptionLength >= 50 && descriptionLength <= 170,
    canonical,
    canonicalSelfReferencing,
    noindex,
    noindexSources,
    ogTitle: metaContent(html, "og:title", "property") !== null,
    ogDescription: metaContent(html, "og:description", "property") !== null,
    ogImage: metaContent(html, "og:image", "property") !== null,
    htmlLang,
    hasViewport,
  };
}

/** Remove comments and non-rendered embedded payloads so JS hydration data
 *  (e.g. __NEXT_DATA__, RSC flight scripts) never produces false matches. */
function stripNonRendered(html: string): string {
  let s = html.replace(/<!--[\s\S]*?-->/g, " ");
  s = s.replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1>/gi, " ");
  return s;
}

export function analyzeStructure(html: string, pageUrl: string): StructureInfo {
  const visibleText = extractVisibleText(html);
  const visibleTextChars = visibleText.length;
  const cleaned = stripNonRendered(html);

  const headingCounts: Record<string, number> = { h1: 0, h2: 0, h3: 0, h4: 0, h5: 0, h6: 0 };
  const h1Texts: string[] = [];
  const headingOrder: number[] = [];
  const headRe = /<(h[1-6])\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let hm: RegExpExecArray | null;
  while ((hm = headRe.exec(cleaned))) {
    const level = hm[1].toLowerCase();
    headingCounts[level] += 1;
    headingOrder.push(Number(level[1]));
    if (level === "h1" && h1Texts.length < 3) {
      h1Texts.push(decodeEntities(stripTags(hm[2])).trim().slice(0, 120));
    }
  }
  const skippedLevels: string[] = [];
  for (let i = 1; i < headingOrder.length; i++) {
    const prev = headingOrder[i - 1];
    const cur = headingOrder[i];
    if (cur > prev + 1) {
      const skip = `h${prev} -> h${cur}`;
      if (!skippedLevels.includes(skip)) skippedLevels.push(skip);
    }
  }

  let totalImages = 0;
  let missingAltCount = 0;
  const imgRe = /<img\b[^>]*>/gi;
  let im: RegExpExecArray | null;
  while ((im = imgRe.exec(cleaned))) {
    totalImages += 1;
    const alt = getAttr(im[0], "alt");
    if (alt === null || alt.trim() === "") missingAltCount += 1;
  }

  let internalLinks = 0;
  let externalLinks = 0;
  let pageHost = "";
  try {
    pageHost = new URL(pageUrl).hostname.replace(/^www\./, "");
  } catch {
    pageHost = "";
  }
  const aRe = /<a\b[^>]*href\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>/gi;
  let am: RegExpExecArray | null;
  while ((am = aRe.exec(cleaned))) {
    const href = decodeEntities(am[2] ?? am[3] ?? am[4] ?? "").trim();
    if (!href || href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:") || href.startsWith("javascript:")) continue;
    if (href.startsWith("/") || href.startsWith("./") || href.startsWith("../") || !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href)) {
      internalLinks += 1;
      continue;
    }
    try {
      const host = new URL(href).hostname.replace(/^www\./, "");
      if (host === pageHost) internalLinks += 1;
      else externalLinks += 1;
    } catch {
      internalLinks += 1;
    }
  }

  return {
    visibleTextChars,
    jsShellRisk: visibleTextChars < 500,
    h1Count: headingCounts.h1,
    h1Texts,
    headingCounts,
    skippedLevels,
    totalImages,
    missingAltCount,
    internalLinks,
    externalLinks,
  };
}

export function analyzePage(html: string, pageUrl: string, xRobotsTag: string | null): PageSeoReport {
  return {
    meta: analyzeMeta(html, pageUrl, xRobotsTag),
    jsonLd: analyzeJsonLd(html),
    structure: analyzeStructure(html, pageUrl),
  };
}
