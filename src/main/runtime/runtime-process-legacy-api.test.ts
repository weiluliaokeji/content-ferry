import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("../server/create-server", () => ({
  createServer: vi.fn(async () => ({ close: async () => undefined })),
  resumeServerStartupRecovery: vi.fn()
}));

import { createServer } from "../server/create-server";
import { OpenAICodexProvider } from "../ai/openai-codex-provider";
import { UnavailableModelProvider } from "../ai/model-provider";
import { startRuntimeProcessLegacyApi } from "./runtime-process-legacy-api";

describe("runtime legacy API model provider wiring", () => {
  it("injects the real Codex provider so skills defaulting to openai_codex can generate content", async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "contentferry-legacy-api-"));
    try {
      const close = await startRuntimeProcessLegacyApi({} as never, directory, path.join(directory, "app-settings.json"));
      const calls = vi.mocked(createServer).mock.calls;
      expect(calls).toHaveLength(1);
      const provider = calls[0]?.[3];
      expect(provider).toBeDefined();
      expect(provider).not.toBeInstanceOf(UnavailableModelProvider);
      expect(provider).toBeInstanceOf(OpenAICodexProvider);
      expect(provider?.id).toBe("openai-codex");
      await close();
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it("constructs the Codex provider without Electron app APIs", async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "contentferry-codex-provider-"));
    try {
      // Runtime processes start with ELECTRON_RUN_AS_NODE=1: `app` is undefined.
      expect(() => new OpenAICodexProvider(path.join(directory, "ai-sandbox"))).not.toThrow();
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
});
