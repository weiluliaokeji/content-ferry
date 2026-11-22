import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { openInMemoryDatabase } from "../db/database";
import { createContentFerryCore } from "./contentferry-core";
import { UnavailableModelProvider } from "../ai/model-provider";
import { PublishTaskModule } from "../publishing/publish-task-module";

const sourceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const coreEntry = path.join(sourceRoot, "core", "contentferry-core.ts");
const runtimeEntry = path.join(sourceRoot, "runtime", "start-runtime.ts");
const importPattern = /(?:import|export)\s+(?:type\s+)?(?:[^'";]*?\s+from\s+)?["']([^"']+)["']/g;
const dynamicImportPattern = /(?:import|require)\s*\(\s*["']([^"']+)["']\s*\)/g;

function resolveSourceImport(importer: string, specifier: string): string | undefined {
  if (!specifier.startsWith(".")) return undefined;
  const base = path.resolve(path.dirname(importer), specifier);
  for (const candidate of [`${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

function collectCoreSources(entry: string): Map<string, string> {
  const sources = new Map<string, string>();
  const pending = [entry];
  while (pending.length > 0) {
    const filePath = pending.pop();
    if (!filePath || sources.has(filePath)) continue;
    const source = fs.readFileSync(filePath, "utf8");
    sources.set(filePath, source);
    const imports = [
      ...[...source.matchAll(importPattern)].map((match) => match[1] ?? ""),
      ...[...source.matchAll(dynamicImportPattern)].map((match) => match[1] ?? "")
    ];
    for (const specifier of imports) {
      const imported = resolveSourceImport(filePath, specifier);
      if (imported && !sources.has(imported)) pending.push(imported);
    }
  }
  return sources;
}

describe("ContentFerry core host boundary", () => {
  it("composes the shared workspace and content repositories without an application host", () => {
    const database = openInMemoryDatabase();
    try {
      const core = createContentFerryCore(database.connection);
      const workspace = core.accounts.getOrCreateDefaultWorkspace();

      expect(workspace.id).toBeTruthy();
      expect(core.contentProjects.list(workspace.id)).toEqual([]);
    } finally {
      database.close();
    }
  });

  it("composes publishing adapters behind host-provided credentials and rendering", async () => {
    const database = openInMemoryDatabase();
    try {
      const core = createContentFerryCore(database.connection);
      const services = core.createPublishingServices({
        vault: {
          encrypt: (value) => Buffer.from(value),
          decrypt: (value) => value.toString("utf8")
        },
        modelProvider: new UnavailableModelProvider(),
        mermaidRenderer: async (source) => Buffer.from(`png:${source}`)
      });

      expect(services.wechat).toBeDefined();
      expect(services.wechatCallbacks).toBeDefined();
      expect(services.csdnChannels).toBeDefined();
      expect(services.cnblogsChannels).toBeDefined();
      expect(services.juejinChannels).toBeDefined();
      expect(services.fiftyoneCtoChannels).toBeDefined();
      await services.publishTasks.stop();
    } finally {
      database.close();
    }
  });

  it("reuses the runtime-owned publish task module when composing a compatibility API client", async () => {
    const database = openInMemoryDatabase();
    const runtimePublishTasks = new PublishTaskModule(database.connection);
    try {
      const compatibilityCore = createContentFerryCore(database.connection, runtimePublishTasks);
      const services = compatibilityCore.createPublishingServices({
        vault: {
          encrypt: (value) => Buffer.from(value),
          decrypt: (value) => value.toString("utf8")
        },
        modelProvider: new UnavailableModelProvider()
      });

      expect(compatibilityCore.publishTasks).toBe(runtimePublishTasks);
      expect(services.publishTasks).toBe(runtimePublishTasks);
      await runtimePublishTasks.stop();
    } finally {
      database.close();
    }
  });

  it("keeps the core and runtime dependency graphs independent from Electron and DeepSeek Harness", () => {
    const sources = new Map([
      ...collectCoreSources(coreEntry),
      ...collectCoreSources(runtimeEntry)
    ]);
    const forbiddenImports: string[] = [];
    for (const [filePath, source] of sources) {
      for (const match of source.matchAll(importPattern)) {
        const specifier = match[1] ?? "";
        if (specifier === "electron" || /deepseek.?harness/i.test(specifier)) {
          forbiddenImports.push(`${path.relative(sourceRoot, filePath)} -> ${specifier}`);
        }
      }
      for (const match of source.matchAll(dynamicImportPattern)) {
        const specifier = match[1] ?? "";
        if (specifier === "electron" || /deepseek.?harness/i.test(specifier)) {
          forbiddenImports.push(`${path.relative(sourceRoot, filePath)} -> ${specifier}`);
        }
      }
    }

    expect(sources.size).toBeGreaterThan(1);
    expect(forbiddenImports).toEqual([]);
  });
});
