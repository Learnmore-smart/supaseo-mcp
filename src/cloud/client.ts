import { DEFAULT_API_URL, SERVER_NAME, SERVER_VERSION } from "../constants.js";
import {
  apiKeyRequiredEnvelope,
  invalidApiKeyEnvelope,
  upgradeRequiredEnvelope,
  type UpgradeEnvelope,
} from "./upgrade.js";

export type CloudHttpPost = (
  url: string,
  init: { headers: Record<string, string>; body: string },
) => Promise<{ status: number; body: string; contentType: string }>;

export interface CloudCallSuccess {
  status: "ok";
  result: unknown;
}

export interface CloudCallError {
  status: "error";
  message: string;
}

export type CloudCallOutcome = CloudCallSuccess | UpgradeEnvelope | CloudCallError;

let requestCounter = 0;

function nextId(): number {
  requestCounter += 1;
  return requestCounter;
}

/** Extract the JSON-RPC result/error payload from a body that may be plain JSON or SSE framed. */
export function parseCloudResponseBody(body: string, contentType: string): unknown {
  if (!contentType.includes("text/event-stream")) {
    return JSON.parse(body);
  }
  // SSE: concatenate `data:` lines of the last event block carrying JSON.
  let lastData: string | null = null;
  let current = "";
  for (const line of body.split(/\r?\n/)) {
    if (line.startsWith("data:")) {
      current += (current ? "\n" : "") + line.slice(5).trimStart();
    } else if (line.trim() === "") {
      if (current) {
        lastData = current;
        current = "";
      }
    }
  }
  if (current) lastData = current;
  if (lastData === null) throw new Error("Empty SSE response");
  return JSON.parse(lastData);
}

async function defaultHttpPost(
  url: string,
  init: { headers: Record<string, string>; body: string },
): Promise<{ status: number; body: string; contentType: string }> {
  const res = await fetch(url, {
    method: "POST",
    headers: init.headers,
    body: init.body,
    signal: AbortSignal.timeout(30_000),
  });
  return {
    status: res.status,
    body: await res.text(),
    contentType: res.headers.get("content-type") ?? "",
  };
}

export interface CloudClientOptions {
  apiKey: string | undefined;
  apiUrl?: string;
  httpPost?: CloudHttpPost;
}

/**
 * Proxy one MCP `tools/call` to the SupaSEO cloud endpoint as JSON-RPC.
 * Handles JSON and SSE responses, plus key/billing failure envelopes.
 */
export async function callCloudTool(
  tool: string,
  args: Record<string, unknown>,
  opts: CloudClientOptions,
): Promise<CloudCallOutcome> {
  if (!opts.apiKey) {
    return apiKeyRequiredEnvelope();
  }
  const apiUrl = opts.apiUrl ?? DEFAULT_API_URL;
  const post = opts.httpPost ?? defaultHttpPost;
  const payload = {
    jsonrpc: "2.0",
    id: nextId(),
    method: "tools/call",
    params: { name: tool, arguments: args },
  };
  let res: { status: number; body: string; contentType: string };
  try {
    res = await post(apiUrl, {
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${opts.apiKey}`,
        "User-Agent": `${SERVER_NAME}/${SERVER_VERSION}`,
      },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    return { status: "error", message: `Network error reaching SupaSEO API: ${(err as Error).message}` };
  }
  if (res.status === 401 || res.status === 403) {
    return invalidApiKeyEnvelope();
  }
  if (res.status === 402) {
    return upgradeRequiredEnvelope();
  }
  if (res.status >= 400) {
    return { status: "error", message: `SupaSEO API responded with HTTP ${res.status}` };
  }
  let rpc: Record<string, unknown>;
  try {
    rpc = parseCloudResponseBody(res.body, res.contentType) as Record<string, unknown>;
  } catch {
    return { status: "error", message: "Could not parse SupaSEO API response" };
  }
  if (rpc.error && typeof rpc.error === "object") {
    const errObj = rpc.error as { code?: number; message?: string; data?: unknown };
    const text = `${errObj.message ?? "cloud error"}`;
    if (/insufficient|credits|payment|upgrade/i.test(text) || errObj.code === 402) {
      return upgradeRequiredEnvelope();
    }
    if (/unauthorized|invalid.*key|api.?key/i.test(text)) {
      return invalidApiKeyEnvelope();
    }
    return { status: "error", message: `SupaSEO cloud error: ${text}` };
  }
  const result = rpc.result as Record<string, unknown> | undefined;
  if (result && typeof result === "object") {
    // SupaSEO's /api/mcp reports tool-level failures (including billing rejections)
    // as HTTP 200 + result.isError with the message in content[0].text.
    if (result.isError === true) {
      const content = result.content as { type: string; text?: string }[] | undefined;
      const text = content?.map((c) => c.text ?? "").join("\n").trim() || "SupaSEO cloud tool error";
      if (/lifetime access required|active access required|paid plan|free trial|insufficient|credits|payment|upgrade|402/i.test(text)) {
        const env = upgradeRequiredEnvelope();
        return { ...env, detail: text };
      }
      if (/unauthorized|invalid.*key|api.?key/i.test(text)) {
        const env = invalidApiKeyEnvelope();
        return { ...env, detail: text };
      }
      return { status: "error", message: text };
    }
    const sc = result.structuredContent as Record<string, unknown> | undefined;
    const statusField = sc && typeof sc.status === "string" ? sc.status : undefined;
    if (statusField === "upgrade_required") return upgradeRequiredEnvelope();
    if (statusField === "invalid_api_key") return invalidApiKeyEnvelope();
    // SupaSEO returns tool output as JSON inside content[0].text with no
    // structuredContent — parse it so callers always get structured data.
    if (!sc) {
      const content = result.content as { type: string; text?: string }[] | undefined;
      const textBlock = content?.find((c) => c.type === "text" && c.text)?.text;
      if (textBlock) {
        try {
          const parsed = JSON.parse(textBlock) as unknown;
          const structured =
            parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
              ? (parsed as Record<string, unknown>)
              : { data: parsed };
          return { status: "ok", result: { ...result, structuredContent: structured } };
        } catch {
          // not JSON — leave as-is
        }
      }
    }
    return { status: "ok", result };
  }
  return { status: "ok", result: rpc.result ?? null };
}
