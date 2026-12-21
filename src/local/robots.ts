// RFC 9309 robots.txt parsing and evaluation, plus AI crawler analysis.

export interface RobotsRule {
  type: "allow" | "disallow";
  pattern: string;
}

export interface RobotsGroup {
  agents: string[];
  rules: RobotsRule[];
}

export interface ParsedRobots {
  groups: RobotsGroup[];
  sitemaps: string[];
}

export function parseRobots(txt: string): ParsedRobots {
  const groups: RobotsGroup[] = [];
  const sitemaps: string[] = [];
  let current: RobotsGroup | null = null;
  let lastWasRule = false;
  for (const rawLine of txt.split(/\r?\n/)) {
    // strip comments (but not inside a value — simplified per common practice)
    const hashIdx = rawLine.indexOf("#");
    const line = (hashIdx >= 0 ? rawLine.slice(0, hashIdx) : rawLine).trim();
    if (!line) continue;
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (field === "user-agent") {
      const agent = value.toLowerCase();
      if (!current || lastWasRule) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      if (!current.agents.includes(agent)) current.agents.push(agent);
      lastWasRule = false;
    } else if (field === "allow" || field === "disallow") {
      if (!current) continue; // rules before any user-agent are ignored
      current.rules.push({ type: field, pattern: normalizePctEncoding(value) });
      lastWasRule = true;
    } else if (field === "sitemap") {
      if (value) sitemaps.push(value);
    }
  }
  return { groups, sitemaps };
}

function normalizePctEncoding(p: string): string {
  // Uppercase hex in percent-encoding; leave octets as-is per RFC 9309 comparison semantics.
  return p.replace(/%[0-9a-fA-F]{2}/g, (m) => m.toUpperCase());
}

function patternToRegex(pattern: string): RegExp {
  let out = "";
  let anchoredEnd = false;
  let p = pattern;
  if (p.endsWith("$")) {
    anchoredEnd = true;
    p = p.slice(0, -1);
  }
  for (const ch of p) {
    if (ch === "*") out += ".*";
    else out += ch.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp("^" + out + (anchoredEnd ? "$" : ""));
}

export function ruleMatches(pattern: string, path: string): boolean {
  if (pattern === "") return false;
  try {
    return patternToRegex(pattern).test(normalizePctEncoding(path));
  } catch {
    return false;
  }
}

export function groupForAgent(parsed: ParsedRobots, ua: string): RobotsGroup | null {
  const lower = ua.toLowerCase();
  // Most specific match wins: exact match, then longest prefix-match token, then "*".
  let best: RobotsGroup | null = null;
  let bestLen = -1;
  let star: RobotsGroup | null = null;
  // Merge groups sharing the same rules by scanning all groups for the agent.
  const matchedGroups: RobotsGroup[] = [];
  for (const g of parsed.groups) {
    for (const agent of g.agents) {
      if (agent === "*") {
        if (!star) star = g;
        else star = mergeGroup(star, g);
      } else if (lower === agent || lower.startsWith(agent)) {
        matchedGroups.push(g);
        if (agent.length > bestLen) bestLen = agent.length;
      }
    }
  }
  if (matchedGroups.length > 0) {
    // keep only groups whose agent token length equals the longest match
    const bestGroups: RobotsGroup[] = [];
    for (const g of parsed.groups) {
      if (
        matchedGroups.includes(g) &&
        g.agents.some((a) => a !== "*" && (lower === a || lower.startsWith(a)) && a.length === bestLen)
      ) {
        bestGroups.push(g);
      }
    }
    best = bestGroups.reduce((acc, g) => (acc ? mergeGroup(acc, g) : g), null as RobotsGroup | null);
  }
  return best ?? star;
}

function mergeGroup(a: RobotsGroup, b: RobotsGroup): RobotsGroup {
  return {
    agents: [...a.agents, ...b.agents.filter((x) => !a.agents.includes(x))],
    rules: [...a.rules, ...b.rules],
  };
}

/** RFC 9309: longest match wins; ties go to Allow. Empty disallow pattern = allow all. */
export function isPathAllowed(parsed: ParsedRobots, ua: string, path: string): boolean {
  const group = groupForAgent(parsed, ua);
  if (!group) return true;
  let bestLen = -1;
  let bestType: "allow" | "disallow" | null = null;
  for (const rule of group.rules) {
    if (rule.pattern === "") continue;
    if (ruleMatches(rule.pattern, path)) {
      const len = rule.pattern.replace(/\*/g, "").replace(/\$$/, "").length;
      if (len > bestLen) {
        bestLen = len;
        bestType = rule.type;
      } else if (len === bestLen && rule.type === "allow") {
        bestType = "allow";
      }
    }
  }
  if (bestType === null) return true;
  return bestType === "allow";
}

export type CrawlerPurpose = "search" | "grounding" | "training";

export interface CrawlerInfo {
  token: string;
  purpose: CrawlerPurpose;
  label: string;
}

export const AI_CRAWLERS: CrawlerInfo[] = [
  { token: "OAI-SearchBot", purpose: "search", label: "OpenAI SearchGPT (OAI-SearchBot)" },
  { token: "ChatGPT-User", purpose: "search", label: "ChatGPT user browse (ChatGPT-User)" },
  { token: "PerplexityBot", purpose: "search", label: "Perplexity search (PerplexityBot)" },
  { token: "Perplexity-User", purpose: "search", label: "Perplexity user fetch (Perplexity-User)" },
  { token: "Claude-SearchBot", purpose: "search", label: "Claude search (Claude-SearchBot)" },
  { token: "Claude-User", purpose: "search", label: "Claude user fetch (Claude-User)" },
  { token: "Googlebot", purpose: "search", label: "Google Search (Googlebot)" },
  { token: "Bingbot", purpose: "search", label: "Bing Search (Bingbot)" },
  { token: "DuckAssistBot", purpose: "search", label: "DuckDuckGo AI assist (DuckAssistBot)" },
  { token: "MistralAI-User", purpose: "search", label: "Mistral user fetch (MistralAI-User)" },
  { token: "Google-Extended", purpose: "grounding", label: "Google AI grounding (Google-Extended)" },
  { token: "GPTBot", purpose: "training", label: "OpenAI training (GPTBot)" },
  { token: "ClaudeBot", purpose: "training", label: "Anthropic training (ClaudeBot)" },
  { token: "Applebot-Extended", purpose: "training", label: "Apple AI training (Applebot-Extended)" },
  { token: "Meta-ExternalAgent", purpose: "training", label: "Meta AI training (Meta-ExternalAgent)" },
  { token: "Amazonbot", purpose: "training", label: "Amazon Alexa training (Amazonbot)" },
];

export interface CrawlerAccess {
  token: string;
  purpose: CrawlerPurpose;
  label: string;
  allowed: boolean;
  blockedPaths: string[];
}

export function evaluateCrawlers(
  parsed: ParsedRobots,
  paths: string[] = ["/"],
): CrawlerAccess[] {
  return AI_CRAWLERS.map((c) => {
    const blockedPaths = paths.filter((p) => !isPathAllowed(parsed, c.token, p));
    return {
      token: c.token,
      purpose: c.purpose,
      label: c.label,
      allowed: blockedPaths.length === 0,
      blockedPaths,
    };
  });
}

export function buildRobotsFixSnippet(blockedTokens: string[], opts?: { allowLlms?: boolean }): string {
  const lines: string[] = [
    "# robots.txt — allow AI search & assistant crawlers",
    "# Paste these blocks into your robots.txt. Keep your existing private-path",
    "# disallows (e.g. /admin, /cart, /search) intact — AI crawlers should index",
    "# your public content, not your private or utility pages.",
  ];
  for (const token of blockedTokens) {
    lines.push("", `User-agent: ${token}`, "Allow: /");
  }
  return lines.join("\n");
}

export interface LlmsTxtCheck {
  found: boolean;
  hasTitle: boolean;
  hasPageLinks: boolean;
  ok: boolean;
}

export function checkLlmsTxt(body: string | null): LlmsTxtCheck {
  if (body === null) {
    return { found: false, hasTitle: false, hasPageLinks: false, ok: false };
  }
  const hasTitle = /^#\s+\S/m.test(body);
  const hasPageLinks = /^-\s+\[[^\]]+\]\([^)]+\)/m.test(body);
  return { found: true, hasTitle, hasPageLinks, ok: hasTitle && hasPageLinks };
}
