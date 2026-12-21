import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createHttpServer, type HttpServerHandle } from "../src/http.js";
import type { FetchFn } from "../src/net/safe-fetch.js";
import type { CloudHttpPost } from "../src/cloud/client.js";

const offlineFetcher: FetchFn = async (url) => {
  if (url.endsWith("/robots.txt")) {
    return { status: 200, headers: {}, body: "User-agent: *\nAllow: /\n", finalUrl: url };
  }
  return { status: 404, headers: {}, body: "", finalUrl: url };
};

describe("HTTP transport", () => {
  let handle: HttpServerHandle;
  let port: number;
  let cloudCalls: { auth: string | null }[];

  const cloudHttpPost: CloudHttpPost = async (_url, init) => {
    cloudCalls.push({ auth: init.headers.Authorization ?? null });
    return {
      status: 200,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, result: { structuredContent: { ok: true } } }),
      contentType: "application/json",
    };
  };

  beforeAll(async () => {
    cloudCalls = [];
    handle = createHttpServer({ fetcher: offlineFetcher, cloudHttpPost });
    await new Promise<void>((resolve) => handle.server.listen(0, "127.0.0.1", resolve));
    const addr = handle.server.address();
    port = typeof addr === "object" && addr ? addr.port : 0;
  });

  afterAll(async () => {
    await handle.close();
  });

  function postRpc(body: unknown, headers: Record<string, string> = {}, query = "") {
    return fetch(`http://127.0.0.1:${port}/mcp${query}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
      body: JSON.stringify(body),
    });
  }

  it("GET /healthz returns ok with name+version", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/healthz`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ ok: true, name: "supaseo-mcp", version: "0.1.0" });
  });

  it("GET /mcp returns 405", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/mcp`);
    expect(res.status).toBe(405);
    const body = await res.json();
    expect(body.error).toBeDefined();
  });

  it("DELETE /mcp returns 405", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/mcp`, { method: "DELETE" });
    expect(res.status).toBe(405);
  });

  it("OPTIONS /mcp returns CORS headers", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/mcp`, { method: "OPTIONS" });
    expect(res.status).toBeLessThan(300);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("access-control-allow-headers")).toContain("x-api-key");
  });

  it("POST initialize + tools/list works end-to-end", async () => {
    const initRes = await postRpc({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "t", version: "1" },
      },
    });
    expect(initRes.status).toBe(200);
    const initBody = await initRes.json();
    expect(initBody.result.serverInfo.name).toBe("supaseo-mcp");

    const listRes = await postRpc({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json();
    expect(listBody.result.tools).toHaveLength(10);
  });

  it("per-request api key isolation: bearer header wins and is not shared", async () => {
    cloudCalls = [];
    const call = (key: string | null) =>
      postRpc(
        {
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: { name: "supaseo_list_projects", arguments: {} },
        },
        key ? { Authorization: `Bearer ${key}` } : {},
      );

    const withKey = await call("sk_request_key");
    const bodyWithKey = await withKey.json();
    expect(bodyWithKey.result.structuredContent).toEqual({ ok: true });
    expect(cloudCalls.at(-1)!.auth).toBe("Bearer sk_request_key");

    // a request WITHOUT a key must not inherit the previous key — env is unset in tests
    const without = await call(null);
    const bodyWithout = await without.json();
    expect(bodyWithout.result.structuredContent.status).toBe("api_key_required");
    expect(cloudCalls).toHaveLength(1); // no new cloud call was made
  });

  it("x-api-key header and ?SUPASEO_API_KEY= query both resolve", async () => {
    cloudCalls = [];
    await postRpc(
      { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "supaseo_list_projects", arguments: {} } },
      { "x-api-key": "sk_xheader" },
    );
    expect(cloudCalls.at(-1)!.auth).toBe("Bearer sk_xheader");

    await postRpc(
      { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "supaseo_list_projects", arguments: {} } },
      {},
      "?SUPASEO_API_KEY=sk_querykey",
    );
    expect(cloudCalls.at(-1)!.auth).toBe("Bearer sk_querykey");
  });

  it("POST /mcp with body over 1 MiB returns 413", async () => {
    const big = JSON.stringify({
      jsonrpc: "2.0",
      id: 99,
      method: "tools/call",
      params: { name: "x", arguments: { blob: "a".repeat(1_100_000) } },
    });
    const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: big,
    });
    expect(res.status).toBe(413);
  });

  it("base64 config query param resolves SUPASEO_API_KEY", async () => {
    cloudCalls = [];
    const config = Buffer.from(JSON.stringify({ SUPASEO_API_KEY: "sk_cfg" })).toString("base64");
    await postRpc(
      { jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "supaseo_list_projects", arguments: {} } },
      {},
      `?config=${encodeURIComponent(config)}`,
    );
    expect(cloudCalls.at(-1)!.auth).toBe("Bearer sk_cfg");
  });
});
