import { describe, it, expect } from "vitest";
import { callCloudTool, parseCloudResponseBody, type CloudHttpPost } from "../src/cloud/client.js";

function jsonRpcResponse(result: unknown): string {
  return JSON.stringify({ jsonrpc: "2.0", id: 1, result });
}

function sseResponse(result: unknown): string {
  return `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: 1, result })}\n\n`;
}

describe("parseCloudResponseBody", () => {
  it("parses plain JSON", () => {
    const body = jsonRpcResponse({ ok: 1 });
    expect((parseCloudResponseBody(body, "application/json") as Record<string, unknown>).result).toEqual({ ok: 1 });
  });
  it("parses SSE-framed data", () => {
    const body = sseResponse({ ok: 2 });
    expect((parseCloudResponseBody(body, "text/event-stream") as Record<string, unknown>).result).toEqual({ ok: 2 });
  });
});

describe("callCloudTool", () => {
  it("missing key returns api_key_required with both unlock paths and setup copy", async () => {
    const outcome = await callCloudTool("seo_projects", {}, { apiKey: undefined });
    expect(outcome.status).toBe("api_key_required");
    if (outcome.status === "api_key_required") {
      expect(outcome.freeNote).toContain("100% free");
      expect(outcome.unlock!.trialUrl).toContain("plan=starter");
      expect(outcome.unlock!.trialUrl).toContain("utm_source=supaseo-mcp");
      expect(outcome.unlock!.creditsUrl).toContain("utm_source=supaseo-mcp");
      expect(outcome.unlock!.creditsUrl).not.toContain("plan=starter");
      expect(outcome.unlock!.apiKeysUrl).toContain("supaseo.dev/agent");
      expect(outcome.unlock!.setup.claudeCode).toContain("claude mcp add");
      expect(outcome.unlock!.setup.codex).toContain("codex");
      expect(outcome.unlock!.setup.cursor).toContain("cursor");
    }
  });

  it("401 returns invalid_api_key", async () => {
    const post: CloudHttpPost = async () => ({ status: 401, body: "unauthorized", contentType: "text/plain" });
    const outcome = await callCloudTool("seo_projects", {}, { apiKey: "sk_x", httpPost: post });
    expect(outcome.status).toBe("invalid_api_key");
    if (outcome.status === "invalid_api_key") {
      expect(outcome.unlock!.apiKeysUrl).toContain("supaseo.dev/agent");
    }
  });

  it("402 returns upgrade_required with BOTH trial and pay-as-you-go links", async () => {
    const post: CloudHttpPost = async () => ({ status: 402, body: "payment required", contentType: "text/plain" });
    const outcome = await callCloudTool("seo_projects", {}, { apiKey: "sk_x", httpPost: post });
    expect(outcome.status).toBe("upgrade_required");
    if (outcome.status === "upgrade_required") {
      expect(outcome.unlock!.trialUrl).toContain("plan=starter");
      expect(outcome.unlock!.creditsUrl).toContain("/billing");
      expect(outcome.message).toMatch(/pay-as-you-go/i);
    }
  });

  it("successful JSON response unwraps result", async () => {
    const resultPayload = {
      content: [{ type: "text", text: "hello" }],
      structuredContent: { projects: [1, 2] },
    };
    const post: CloudHttpPost = async () => ({
      status: 200,
      body: jsonRpcResponse(resultPayload),
      contentType: "application/json",
    });
    const outcome = await callCloudTool("seo_projects", {}, { apiKey: "sk_x", httpPost: post });
    expect(outcome.status).toBe("ok");
    if (outcome.status === "ok") {
      expect((outcome.result as Record<string, unknown>).structuredContent).toEqual({ projects: [1, 2] });
    }
  });

  it("successful SSE response unwraps result", async () => {
    const resultPayload = { content: [{ type: "text", text: "hi" }], structuredContent: { a: 1 } };
    const post: CloudHttpPost = async () => ({
      status: 200,
      body: sseResponse(resultPayload),
      contentType: "text/event-stream",
    });
    const outcome = await callCloudTool("seo_projects", {}, { apiKey: "sk_x", httpPost: post });
    expect(outcome.status).toBe("ok");
  });

  it("sends bearer auth, JSON-RPC method tools/call and correct Accept header", async () => {
    let captured: { url: string; headers: Record<string, string>; body: string } | null = null;
    const post: CloudHttpPost = async (url, init) => {
      captured = { url, headers: init.headers, body: init.body };
      return { status: 200, body: jsonRpcResponse({ ok: true }), contentType: "application/json" };
    };
    await callCloudTool("seo_report", { project: "p1" }, { apiKey: "sk_secret", httpPost: post });
    expect(captured!.headers.Authorization).toBe("Bearer sk_secret");
    expect(captured!.headers.Accept).toBe("application/json, text/event-stream");
    const parsed = JSON.parse(captured!.body);
    expect(parsed.method).toBe("tools/call");
    expect(parsed.params).toEqual({ name: "seo_report", arguments: { project: "p1" } });
    expect(captured!.url).toBe("https://supaseo.dev/api/mcp");
  });

  it("json-rpc error mentioning credits maps to upgrade_required", async () => {
    const post: CloudHttpPost = async () => ({
      status: 200,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32000, message: "insufficient credits in workspace" } }),
      contentType: "application/json",
    });
    const outcome = await callCloudTool("seo_run_scan", {}, { apiKey: "sk_x", httpPost: post });
    expect(outcome.status).toBe("upgrade_required");
  });

  it("network failure returns error status", async () => {
    const post: CloudHttpPost = async () => {
      throw new Error("ECONNREFUSED");
    };
    const outcome = await callCloudTool("seo_projects", {}, { apiKey: "sk_x", httpPost: post });
    expect(outcome.status).toBe("error");
  });

  it("result.isError with billing text (HTTP 200!) maps to upgrade_required with detail", async () => {
    const messages = [
      "Upgrade required: this feature needs a paid plan or credits",
      "insufficient credits in workspace",
      "402 payment required",
      "Active access required to run reports",
      "lifetime access required",
      "start a free trial to continue",
    ];
    for (const message of messages) {
      const post: CloudHttpPost = async () => ({
        status: 200,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: { isError: true, content: [{ type: "text", text: message }] },
        }),
        contentType: "application/json",
      });
      const outcome = await callCloudTool("seo_fix_pack", {}, { apiKey: "sk_x", httpPost: post });
      expect(outcome.status, message).toBe("upgrade_required");
      if (outcome.status === "upgrade_required") {
        expect(outcome.detail).toBe(message);
        expect(outcome.unlock!.trialUrl).toContain("plan=starter");
        expect(outcome.unlock!.creditsUrl).toContain("/billing");
      }
    }
  });

  it("result.isError with auth text maps to invalid_api_key", async () => {
    const post: CloudHttpPost = async () => ({
      status: 200,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        result: { isError: true, content: [{ type: "text", text: "Invalid API key provided" }] },
      }),
      contentType: "application/json",
    });
    const outcome = await callCloudTool("seo_projects", {}, { apiKey: "sk_x", httpPost: post });
    expect(outcome.status).toBe("invalid_api_key");
  });

  it("result.isError with other text maps to error", async () => {
    const post: CloudHttpPost = async () => ({
      status: 200,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        result: { isError: true, content: [{ type: "text", text: "project not found" }] },
      }),
      contentType: "application/json",
    });
    const outcome = await callCloudTool("seo_report", {}, { apiKey: "sk_x", httpPost: post });
    expect(outcome.status).toBe("error");
    if (outcome.status === "error") expect(outcome.message).toBe("project not found");
  });

  it("JSON inside content[0].text is parsed into structuredContent", async () => {
    const toolOutput = { projects: [{ id: "p1" }], total: 1 };
    const post: CloudHttpPost = async () => ({
      status: 200,
      body: jsonRpcResponse({ content: [{ type: "text", text: JSON.stringify(toolOutput) }] }),
      contentType: "application/json",
    });
    const outcome = await callCloudTool("seo_projects", {}, { apiKey: "sk_x", httpPost: post });
    expect(outcome.status).toBe("ok");
    if (outcome.status === "ok") {
      expect((outcome.result as Record<string, unknown>).structuredContent).toEqual(toolOutput);
    }
  });

  it("array/primitive JSON text output is wrapped in { data } so structuredContent stays a Record", async () => {
    const post: CloudHttpPost = async () => ({
      status: 200,
      body: jsonRpcResponse({ content: [{ type: "text", text: JSON.stringify([1, 2, 3]) }] }),
      contentType: "application/json",
    });
    const outcome = await callCloudTool("seo_projects", {}, { apiKey: "sk_x", httpPost: post });
    expect(outcome.status).toBe("ok");
    if (outcome.status === "ok") {
      const sc = (outcome.result as Record<string, unknown>).structuredContent as Record<string, unknown>;
      expect(sc).toEqual({ data: [1, 2, 3] });
      expect(Array.isArray(sc)).toBe(false);
    }
  });

  it("non-JSON text output is left unwrapped", async () => {
    const post: CloudHttpPost = async () => ({
      status: 200,
      body: jsonRpcResponse({ content: [{ type: "text", text: "plain markdown report" }] }),
      contentType: "application/json",
    });
    const outcome = await callCloudTool("seo_report", {}, { apiKey: "sk_x", httpPost: post });
    expect(outcome.status).toBe("ok");
    if (outcome.status === "ok") {
      expect((outcome.result as Record<string, unknown>).structuredContent).toBeUndefined();
    }
  });
});
