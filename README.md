# supaseo-mcp

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-learnmore-smart-supaseo-mcp-97101ca4/badge.svg)](https://www.tensorblock.co/mcp/servers/github-learnmore-smart-supaseo-mcp-97101ca4)

[![Glama MCP Server](https://glama.ai/mcp/servers/Learnmore-smart/supaseo-mcp/badge)](https://glama.ai/mcp/servers/Learnmore-smart/supaseo-mcp)

Try **supaseo-mcp** before installing on [Glama](https://glama.ai/mcp/servers/Learnmore-smart/supaseo-mcp) to browse the server's tools, check its quality score, and test it online using [MCP Inspector](https://glama.ai/mcp/inspector).

**Free, open-source (MIT) GEO/SEO technical audit MCP server** — check whether AI answer engines (ChatGPT, Perplexity, Claude, Google, Bing) can actually crawl, read, and cite your site, right from your AI coding assistant or agent.

- **100% free local layer**: 4 audit tools that run entirely on your machine. No API key, no account, no cost, no data leaves your machine except the audited site's own public pages.
- **Optional SupaSEO cloud layer**: 6 more tools (AI citation tracking, competitor gaps, fix packs) that unlock with a `SUPASEO_API_KEY`.

## Install

### Claude Code

Free (zero-key, local audit tools only):

```bash
claude mcp add supaseo -- npx -y supaseo-mcp
```

Cloud (with SupaSEO API key):

```bash
claude mcp add supaseo -e SUPASEO_API_KEY=sk_your_key -- npx -y supaseo-mcp
```

### OpenAI Codex

Add to `~/.codex/config.toml`:

```toml
# Free — zero-key local audit tools
[mcp_servers.supaseo]
command = "npx"
args = ["-y", "supaseo-mcp"]
```

```toml
# Cloud — with API key
[mcp_servers.supaseo]
command = "npx"
args = ["-y", "supaseo-mcp"]
env = { SUPASEO_API_KEY = "sk_your_key" }
```

### Cursor

Add to `.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "supaseo": {
      "command": "npx",
      "args": ["-y", "supaseo-mcp"]
    }
  }
}
```

Cloud variant — add an `env` block:

```json
{
  "mcpServers": {
    "supaseo": {
      "command": "npx",
      "args": ["-y", "supaseo-mcp"],
      "env": { "SUPASEO_API_KEY": "sk_your_key" }
    }
  }
}
```

### Claude Desktop

Add to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "supaseo": {
      "command": "npx",
      "args": ["-y", "supaseo-mcp"]
    }
  }
}
```

(Add `"env": { "SUPASEO_API_KEY": "sk_your_key" }` for the cloud tools.)

### Windsurf

Add to `~/.codeium/windsurf/mcp_config.json`:

```json
{
  "mcpServers": {
    "supaseo": {
      "command": "npx",
      "args": ["-y", "supaseo-mcp"]
    }
  }
}
```

(Add `"env": { "SUPASEO_API_KEY": "sk_your_key" }` for the cloud tools.)

### HTTP mode (remote/shared deployments)

```bash
npx -y supaseo-mcp --http --port 8081
# then POST JSON-RPC to http://localhost:8081/mcp
# per-request key: Authorization: Bearer sk_... (header), x-api-key, or ?SUPASEO_API_KEY=...
```

## Tools

### Free local layer — no API key, $0 cost, unlimited

| Tool | What it does |
|---|---|
| `supaseo_check_ai_crawlers` | Parses robots.txt per RFC 9309 and reports which of 16 AI search/grounding/training crawlers can access your site. Separates **P0 live AI search blocks** (accidents costing you citations today) from **P1 grounding blocks** and informational training opt-outs. Checks `/llms.txt`, generates a copy-paste fix snippet. |
| `supaseo_check_sitemap` | Discovers sitemaps via robots.txt, follows sitemap indexes, counts URLs, `<lastmod>` coverage, essential pages (`/about`, `/pricing`, …), with concrete fixes. |
| `supaseo_check_page_seo` | Audits one page's raw SSR HTML: title/meta/canonical/noindex/Open Graph, JSON-LD schema (entity + FAQ detection), **JS-shell risk** (<500 chars visible text = AI crawlers see an empty page), heading hierarchy, image alt, links. |
| `supaseo_audit_site` | Runs all three checks in parallel and computes a transparent **0–100 GEO/SEO readiness score** with a prioritized P0/P1/P2 fix list. |

### Cloud layer — unlocked with `SUPASEO_API_KEY`

| Tool | What it does |
|---|---|
| `supaseo_account_status` | Workspace, plan, remaining credit balance, billing URL. |
| `supaseo_list_projects` | List projects in your workspace. |
| `supaseo_track_ai_citations` | How AI answer engines cite your project — overview, per-engine metrics, or full audit bundle. |
| `supaseo_compare_competitors` | Competitor citation gap analysis, head-to-head compare, strategy brief. |
| `supaseo_get_fix_pack` | Prioritized copy-paste fix pack for your project. |
| `supaseo_run_scan` | ⚠️ Trigger a scan — **spends workspace credits**. Requires explicit `confirm_credit_spend: true`. |

### Prompts

| Prompt | Purpose |
|---|---|
| `geo_quick_audit` | Fast free readiness audit of any domain with prioritized fix plan. |
| `fix_ai_crawler_robots` | Diagnose AI crawler blocks and generate the exact robots.txt fix. |
| `geo_cloud_growth_loop` | Weekly AI-citation growth loop using the cloud tools. |

## Pricing — transparent

**The MCP client itself is 100% free and open-source (MIT), forever.** All 4 local audit tools run unlimited at zero cost with no account.

The optional cloud tools are metered because they run expensive AI-answer scans server-side. Two ways to unlock them — pick either:

1. **7-day free trial / subscription plan** — 100 credits included on Starter/Pro: [start trial](https://supaseo.dev/billing?plan=starter&interval=month&utm_source=supaseo-mcp&utm_medium=mcp&utm_campaign=oss)
2. **Pay-as-you-go credit packs** — from $10 for 100 credits, never expire, no subscription: [buy credits](https://supaseo.dev/billing?utm_source=supaseo-mcp&utm_medium=mcp&utm_campaign=oss)

Then create your scoped `sk_...` API key at [supaseo.dev/agent](https://supaseo.dev/agent?utm_source=supaseo-mcp).

## Security & privacy guarantees

- **SSRF-safe fetching**: only public `http(s)` hostnames — raw IP literals, credentials-in-URL, custom ports, single-label hosts and `.local`/`.internal`/`.corp`/`.lan` are rejected. DNS is resolved and **every** returned IP verified publicly routable (no RFC-1918, loopback, link-local, CG-NAT, ULA, or IPv4-mapped tricks) before connecting, with the validated IP pinned at connect time — DNS-rebinding resistant.
- Max 3 same-domain redirects, re-validated on every hop. Response caps: 512 KB text files, 1.5 MB HTML. 10s timeout. Polite identified `User-Agent`.
- **Zero embedded keys.** The cloud layer is a thin proxy: your key goes only to `supaseo.dev/api/mcp` as a bearer token, never anywhere else, never logged.
- The HTTP transport resolves the API key per request and never mutates process environment.
- No telemetry, no tracking, no analytics in this package.

## Development

```bash
npm install
npm run typecheck
npm test
npm run build
node dist/cli.js --version
```

Requires Node.js ≥ 20. Runtime dependencies: only `@modelcontextprotocol/sdk` and `zod` — everything else is Node built-ins.

## License

MIT © 2026 SupaSEO / Learnmore-smart
