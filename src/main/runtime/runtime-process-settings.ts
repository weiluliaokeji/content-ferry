import fs from "node:fs";
import path from "node:path";
import type { AppSettings, CodexStatus } from "../../shared/contracts";
import type { RuntimeSettingsPort } from "./runtime-settings";

/** Settings adapter used when the resident service is running outside Electron. */
export function createRuntimeProcessSettings(settingsPath: string, dataDirectory: string): RuntimeSettingsPort {
  const now = () => new Date().toISOString();
  const defaults = (): AppSettings => ({
    schemaVersion: 1,
    dataDir: dataDirectory,
    agentWorkspaceDir: path.join(dataDirectory, "agent-workspace"),
    firstRunCompleted: true,
    aiInitStatus: "not_initialized",
    codexBinaryPath: null,
    auditAiCalls: false,
    researchProxyUrl: "",
    imageReviewMode: "disabled",
    imageReviewProvider: null,
    legacyArchiveMigrationDone: false,
    createdAt: now(),
    updatedAt: now()
  });
  const write = (value: AppSettings) => {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    const temporary = `${settingsPath}.runtime.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2), "utf8");
    fs.renameSync(temporary, settingsPath);
  };
  const load = (): AppSettings => {
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
      if (typeof parsed === "object" && parsed !== null && (parsed as { schemaVersion?: unknown }).schemaVersion === 1) {
        return { ...defaults(), ...(parsed as Partial<AppSettings>) };
      }
    } catch { /* A missing settings file is normal for Harness-only installs. */ }
    const value = defaults();
    write(value);
    return value;
  };
  const save = (patch: Partial<AppSettings>): AppSettings => {
    const next = { ...load(), ...patch, schemaVersion: 1 as const, updatedAt: now() };
    write(next);
    return next;
  };
  const resolve = (candidate: string) => {
    if (typeof candidate !== "string" || !candidate.trim()) return { ok: false, path: "", reason: "目录不能为空。" };
    const resolved = path.resolve(candidate);
    try {
      fs.mkdirSync(resolved, { recursive: true });
      fs.accessSync(resolved, fs.constants.R_OK | fs.constants.W_OK);
      return { ok: true, path: resolved };
    } catch (error) {
      return { ok: false, path: resolved, reason: `目录不可读写：${error instanceof Error ? error.message : String(error)}` };
    }
  };
  const codexStatus: CodexStatus = { ok: false, binaryPath: null, authenticated: false, reason: "由文渡桌面端管理 Codex 初始化。" };
  return {
    load,
    save,
    resolveDataDirectory: resolve,
    resolveAgentWorkspaceDirectory: resolve,
    completeFirstRun(candidate) {
      const result = resolve(candidate);
      if (!result.ok) throw new Error(result.reason ?? "数据目录不可用。");
      return save({ firstRunCompleted: true, dataDir: result.path });
    },
    detectCodexBinary: () => codexStatus,
    markCodexReady: (binaryPath) => save({ aiInitStatus: "ready", codexBinaryPath: binaryPath }),
    markCodexLoginRequired: () => save({ aiInitStatus: "login_required" }),
    markCodexBinaryMissing: () => save({ aiInitStatus: "binary_missing" })
  };
}
