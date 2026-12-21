#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.js";
import { createHttpServer } from "./http.js";
import { SERVER_NAME, SERVER_VERSION } from "./constants.js";

const HELP = `${SERVER_NAME} v${SERVER_VERSION} — free open-source GEO/SEO audit MCP server

Usage:
  supaseo-mcp                 Start on stdio (default — for MCP clients)
  supaseo-mcp --http          Start a stateless Streamable HTTP server
  supaseo-mcp --port <n>      HTTP port (default 8081, or PORT env var)
  supaseo-mcp --version       Print version
  supaseo-mcp --help          Show this help

Environment:
  SUPASEO_API_KEY             Optional — unlocks the 6 cloud tools. The 4 local
                              audit tools are 100% free and need no key.
  MCP_TRANSPORT=http          Same as --http
`;

function argValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx >= 0 && idx + 1 < args.length) return args[idx + 1];
  return undefined;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--version") || args.includes("-v")) {
    process.stdout.write(`${SERVER_VERSION}\n`);
    return;
  }
  if (args.includes("--help") || args.includes("-h")) {
    process.stdout.write(HELP);
    return;
  }
  const useHttp = args.includes("--http") || process.env.MCP_TRANSPORT === "http";
  if (useHttp) {
    const port = Number(argValue(args, "--port") ?? process.env.PORT ?? 8081);
    const handle = createHttpServer({ apiKey: process.env.SUPASEO_API_KEY, apiUrl: process.env.SUPASEO_API_URL });
    await new Promise<void>((resolve) => handle.server.listen(port, resolve));
    process.stderr.write(`${SERVER_NAME} v${SERVER_VERSION} listening on http://0.0.0.0:${port}/mcp\n`);
    const shutdown = () => {
      handle.close().then(() => process.exit(0));
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
    return;
  }
  const server = createServer({ apiKey: process.env.SUPASEO_API_KEY, apiUrl: process.env.SUPASEO_API_URL });
  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write(`${SERVER_NAME} v${SERVER_VERSION} running on stdio\n`);
}

main().catch((err) => {
  process.stderr.write(`Fatal: ${(err as Error).message}\n`);
  process.exit(1);
});
