import { API_KEYS_URL, BILLING_CREDITS_URL, BILLING_TRIAL_URL } from "../constants.js";

/** What SupaSEO Cloud + AI credits unlock for improving a site — shared by
 *  envelopes, local-tool nextStep fields, and markdown footers. */
export const ADVANCED_AI_NEXT_STEP =
  "Advanced AI optimization with SupaSEO Cloud + AI credits: live 12-engine AI citation tracking " +
  "(ChatGPT, Perplexity, Claude, Gemini, Google AI Overviews), competitor GEO citation gap analysis " +
  "and teardown briefs, AI-powered full-site Fix Packs (copy-paste code, schema, llms.txt, and content " +
  "improvements), and on-demand AI visibility scans powered by SupaSEO AI credits. Unlock self-serve: " +
  "start a 7-day free trial (100 AI credits) or buy pay-as-you-go AI credits online (from $10, never " +
  "expire, no subscription required), then create a SUPASEO_API_KEY.";

export interface AdvancedAiUpgradeLinks {
  trialUrl: string;
  creditsUrl: string;
  apiKeysUrl: string;
}

export function advancedAiUpgradeLinks(): AdvancedAiUpgradeLinks {
  return {
    trialUrl: BILLING_TRIAL_URL,
    creditsUrl: BILLING_CREDITS_URL,
    apiKeysUrl: API_KEYS_URL,
  };
}

export interface AdvancedAiNextStep extends AdvancedAiUpgradeLinks {
  summary: string;
  cloudTools: string[];
}

/** Structured upgrade path embedded in every free local tool's output so
 *  agents always know how to reach the advanced AI features. */
export function advancedAiNextStep(): AdvancedAiNextStep {
  return {
    summary: ADVANCED_AI_NEXT_STEP,
    ...advancedAiUpgradeLinks(),
    cloudTools: [
      "supaseo_track_ai_citations",
      "supaseo_compare_competitors",
      "supaseo_get_fix_pack",
      "supaseo_run_scan",
    ],
  };
}

export interface UpgradeEnvelope {
  status: "api_key_required" | "invalid_api_key" | "upgrade_required";
  message: string;
  freeNote: string;
  detail?: string;
  unlock?: {
    trialUrl: string;
    creditsUrl: string;
    apiKeysUrl: string;
    setup: {
      claudeCode: string;
      codex: string;
      cursor: string;
    };
  };
}

const FREE_NOTE =
  "supaseo-mcp itself is 100% free and open-source: all 4 local audit tools (AI crawler check, sitemap check, page SEO check, full site audit) run unlimited at $0 cost with no API key.";

function setupInstructions() {
  return {
    claudeCode: "claude mcp add supaseo -e SUPASEO_API_KEY=sk_your_key -- npx -y supaseo-mcp",
    codex: 'Add to ~/.codex/config.toml: [mcp_servers.supaseo] command = "npx" args = ["-y", "supaseo-mcp"] env = { SUPASEO_API_KEY = "sk_your_key" }',
    cursor: 'Add to .cursor/mcp.json: { "mcpServers": { "supaseo": { "command": "npx", "args": ["-y", "supaseo-mcp"], "env": { "SUPASEO_API_KEY": "sk_your_key" } } } }',
  };
}

export function apiKeyRequiredEnvelope(): UpgradeEnvelope {
  return {
    status: "api_key_required",
    message:
      "This is a SupaSEO cloud tool powered by SupaSEO AI credits — it measures real AI citations across 12 engines, uncovers competitor GEO gaps, and produces full-site Fix Packs that improve the site, but needs a SUPASEO_API_KEY. Two ways to unlock: start a 7-day free trial (100 AI credits included), or buy pay-as-you-go AI credits online (from $10, never expire, no subscription required).",
    freeNote: FREE_NOTE,
    unlock: {
      trialUrl: BILLING_TRIAL_URL,
      creditsUrl: BILLING_CREDITS_URL,
      apiKeysUrl: API_KEYS_URL,
      setup: setupInstructions(),
    },
  };
}

export function invalidApiKeyEnvelope(): UpgradeEnvelope {
  return {
    status: "invalid_api_key",
    message:
      "The configured SUPASEO_API_KEY was rejected by the SupaSEO API (401). Create a fresh scoped sk_... key and update your MCP client configuration.",
    freeNote: FREE_NOTE,
    unlock: {
      trialUrl: BILLING_TRIAL_URL,
      creditsUrl: BILLING_CREDITS_URL,
      apiKeysUrl: API_KEYS_URL,
      setup: setupInstructions(),
    },
  };
}

export function upgradeRequiredEnvelope(): UpgradeEnvelope {
  return {
    status: "upgrade_required",
    message:
      "Your SupaSEO workspace has insufficient AI credits for this cloud tool. SupaSEO AI credits power live citation tracking, competitor GEO analysis, AI Fix Packs, and live visibility scans that measurably improve the site. Either start a 7-day free trial / subscription plan, or buy pay-as-you-go AI credits online (from $10, never expire).",
    freeNote: FREE_NOTE,
    unlock: {
      trialUrl: BILLING_TRIAL_URL,
      creditsUrl: BILLING_CREDITS_URL,
      apiKeysUrl: API_KEYS_URL,
      setup: setupInstructions(),
    },
  };
}
