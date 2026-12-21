import http from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createServer, type ServerOptions } from "./server.js";
import { SERVER_NAME, SERVER_VERSION } from "./constants.js";

export interface HttpServerHandle {
  server: http.Server;
  close: () => Promise<void>;
}

function resolveApiKey(req: http.IncomingMessage, url: URL, fallback?: string): string | undefined {
  const auth = req.headers.authorization;
  if (auth && auth.toLowerCase().startsWith("bearer ")) {
    const token = auth.slice(7).trim();
    if (token) return token;
  }
  const xKey = req.headers["x-api-key"];
  if (typeof xKey === "string" && xKey.trim()) return xKey.trim();
  const queryKey = url.searchParams.get("SUPASEO_API_KEY");
  if (queryKey) return queryKey;
  const configParam = url.searchParams.get("config");
  if (configParam) {
    try {
      const decoded = JSON.parse(Buffer.from(configParam, "base64").toString("utf8")) as Record<string, unknown>;
      if (typeof decoded.SUPASEO_API_KEY === "string" && decoded.SUPASEO_API_KEY) {
        return decoded.SUPASEO_API_KEY;
      }
    } catch {
      // malformed config — ignore
    }
  }
  return fallback ?? process.env.SUPASEO_API_KEY;
}

const MAX_BODY_BYTES = 1_048_576;

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, x-api-key, mcp-session-id",
};

function sendJson(res: http.ServerResponse, status: number, body: unknown, extraHeaders: Record<string, string> = {}) {
  res.writeHead(status, { "Content-Type": "application/json", ...CORS_HEADERS, ...extraHeaders });
  res.end(JSON.stringify(body));
}

export function createHttpServer(baseOpts: ServerOptions = {}): HttpServerHandle {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");

    if (url.pathname === "/healthz" && req.method === "GET") {
      sendJson(res, 200, { ok: true, name: SERVER_NAME, version: SERVER_VERSION });
      return;
    }

    if (url.pathname === "/mcp" && req.method === "OPTIONS") {
      res.writeHead(204, CORS_HEADERS);
      res.end();
      return;
    }

    if (url.pathname === "/mcp" && (req.method === "GET" || req.method === "DELETE")) {
      sendJson(res, 405, {
        jsonrpc: "2.0",
        error: { code: -32000, message: "Method not allowed: this server is stateless, POST your JSON-RPC messages to /mcp" },
        id: null,
      });
      return;
    }

    if (url.pathname === "/mcp" && req.method === "POST") {
      const apiKey = resolveApiKey(req, url, baseOpts.apiKey);
      const mcpServer = createServer({ ...baseOpts, apiKey });
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      res.on("close", () => {
        transport.close().catch(() => {});
        mcpServer.close().catch(() => {});
      });
      try {
        await mcpServer.connect(transport);
        const chunks: Buffer[] = [];
        let size = 0;
        let oversized = false;
        for await (const chunk of req) {
          size += (chunk as Buffer).length;
          if (size > MAX_BODY_BYTES) {
            oversized = true;
            break;
          }
          chunks.push(chunk as Buffer);
        }
        if (oversized) {
          sendJson(res, 413, {
            jsonrpc: "2.0",
            error: { code: -32000, message: "Request body too large (max 1 MiB)" },
            id: null,
          });
          return;
        }
        const parsedBody = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        for (const [k, v] of Object.entries(CORS_HEADERS)) res.setHeader(k, v);
        await transport.handleRequest(req, res, parsedBody);
      } catch (err) {
        if (!res.headersSent) {
          sendJson(res, 400, {
            jsonrpc: "2.0",
            error: { code: -32700, message: `Parse error: ${(err as Error).message}` },
            id: null,
          });
        } else {
          res.end();
        }
      }
      return;
    }

    sendJson(res, 404, { error: "not found" });
  });

  return {
    server,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
