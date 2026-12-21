# Submission copy — supaseo-mcp

Ready-to-paste titles, descriptions, categories, and tags for each directory/registry.

## GitHub repository

- **Repo name:** `supaseo-mcp`
- **Description:** Free open-source GEO/SEO audit MCP server — AI crawler robots.txt checks, sitemaps, on-page SEO + optional SupaSEO cloud tools.
- **Topics:** `mcp`, `model-context-protocol`, `seo`, `geo`, `aeo`, `ai-crawlers`, `robots-txt`, `sitemap`, `llms-txt`, `structured-data`, `claude`, `chatgpt`, `perplexity`, `mcp-server`, `typescript`
- **Website:** https://supaseo.dev

## npm

- **Package:** `supaseo-mcp`
- `npm publish` (after `npm run build`), the `README.md` renders as-is.

## Smithery (smithery.ai)

- **Title:** SupaSEO MCP
- **Short description:** Free local GEO/SEO audit — AI crawler robots.txt, sitemap & page SEO checks, plus optional cloud citation tracking.
- **Long description:**

  SupaSEO MCP is a free, open-source (MIT) MCP server that audits whether AI answer engines (ChatGPT, Perplexity, Claude, Google, Bing) can crawl, read, and cite your site. The 4 local audit tools — AI crawler robots.txt analysis per RFC 9309, sitemap health, on-page SEO with JSON-LD/JS-shell detection, and a combined 0–100 readiness score — run entirely on your machine at zero cost with no API key. An optional cloud layer (SUPASEO_API_KEY) adds AI citation tracking, competitor gap analysis, and copy-paste fix packs. SSRF-hardened fetching, zero telemetry, zero embedded keys.

- **Categories:** SEO, Developer Tools, Marketing
- `smithery.yaml` is included in the repo (container runtime, HTTP start command).

## Glama (glama.ai)

- **Title:** SupaSEO MCP
- **Description:** Free open-source GEO/SEO technical audit for AI answer engines — robots.txt AI crawler checks, sitemaps, on-page SEO, 0–100 readiness score. Optional SupaSEO cloud citation tracking.
- `glama.json` is included in the repo.

## PulseMCP (pulsemcp.com)

- **Name:** SupaSEO MCP
- **Tagline:** Audit whether AI answer engines can crawl and cite your site — free, local, open-source.
- **Description:** Four free local audit tools (AI crawler robots.txt per RFC 9309, sitemap health, on-page SEO/JSON-LD/JS-shell risk, combined 0–100 GEO readiness score) plus optional SupaSEO cloud tools for citation tracking, competitor gaps and fix packs.
- **Category:** SEO / Marketing
- **GitHub:** https://github.com/Learnmore-smart/supaseo-mcp

## Official MCP Registry / Anthropic Claude MCP directory

- `server.json` at the repo root is the registry manifest (`io.github.Learnmore-smart/supaseo-mcp`). Publish with the `mcp-publisher` CLI:
  ```bash
  mcp-publisher login github
  mcp-publisher publish
  ```
- **Title:** SupaSEO MCP
- **Description:** (≤100 chars, matches server.json) Free local GEO/SEO audit: AI crawler robots.txt, sitemap & page SEO checks.

## OpenAI / Codex tool lists

- **Name:** supaseo-mcp
- **One-liner:** Free local GEO/SEO audit MCP — checks if ChatGPT, Perplexity, Claude & Google AI can crawl and cite a site.
- **Install:** `npx -y supaseo-mcp` (stdio), config snippet in README.
- **Why it fits:** zero-config, zero-key default experience; Node ≥ 20; two runtime deps.

## awesome-mcp-servers PR snippet

```markdown
- [supaseo-mcp](https://github.com/Learnmore-smart/supaseo-mcp) 📇 ☁️ - Free open-source GEO/SEO technical audit: AI crawler robots.txt analysis (RFC 9309), sitemap health, on-page SEO with JSON-LD & JS-shell detection, 0–100 AI-readiness score. Optional SupaSEO cloud tools for AI citation tracking and competitor gaps.
```

PR title: `Add supaseo-mcp — free GEO/SEO audit server`
