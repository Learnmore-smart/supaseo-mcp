import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { SERVER_VERSION } from "../src/constants.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

function readJson(rel: string) {
  return JSON.parse(readFileSync(path.join(root, rel), "utf8"));
}

describe("manifest consistency", () => {
  const pkg = readJson("package.json");
  const serverJson = readJson("server.json");
  const glama = readJson("glama.json");

  it("server.json description is <= 100 characters", () => {
    expect(serverJson.description.length).toBeLessThanOrEqual(100);
  });

  it("server.json follows the official registry schema fields", () => {
    expect(serverJson.repository.source).toBe("github");
    expect(serverJson.repository.url).toBe("https://github.com/Learnmore-smart/supaseo-mcp");
    expect(serverJson.websiteUrl).toBe("https://supaseo.dev");
    expect(serverJson.homepage).toBeUndefined();
    expect(serverJson.packages[0].registryBaseUrl).toBe("https://registry.npmjs.org");
  });

  it("mcpName matches server.json name", () => {
    expect(pkg.mcpName).toBe(serverJson.name);
    expect(serverJson.name).toBe("io.github.Learnmore-smart/supaseo-mcp");
  });

  it("version synced across package.json / server.json / src/constants.ts", () => {
    expect(pkg.version).toBe(serverJson.version);
    expect(pkg.version).toBe(SERVER_VERSION);
    expect(serverJson.packages[0].version).toBe(pkg.version);
  });

  it("runtime deps are exactly @modelcontextprotocol/sdk and zod", () => {
    expect(Object.keys(pkg.dependencies).sort()).toEqual(["@modelcontextprotocol/sdk", "zod"]);
  });

  it("package metadata is correct", () => {
    expect(pkg.license).toBe("MIT");
    expect(pkg.type).toBe("module");
    expect(pkg.bin["supaseo-mcp"]).toBe("./dist/cli.js");
    expect(pkg.engines.node).toBe(">=20");
    expect(pkg.files).toEqual(["dist", "README.md", "LICENSE", "server.json"]);
  });

  it("glama.json is valid", () => {
    expect(glama.$schema).toBe("https://glama.ai/mcp/schemas/server.json");
    expect(glama.maintainers).toEqual(["Learnmore-smart"]);
  });

  it("server.json marks SUPASEO_API_KEY optional+secret", () => {
    const env = serverJson.packages[0].environmentVariables.find((e: { name: string }) => e.name === "SUPASEO_API_KEY");
    expect(env.isRequired).toBe(false);
    expect(env.isSecret).toBe(true);
  });

  it("README mentions free positioning and both unlock paths", () => {
    const readme = readFileSync(path.join(root, "README.md"), "utf8");
    expect(readme).toContain("MIT");
    expect(readme).toContain("7-day free trial");
    expect(readme).toMatch(/pay-as-you-go/i);
    expect(readme).toContain("claude mcp add");
  });
});
