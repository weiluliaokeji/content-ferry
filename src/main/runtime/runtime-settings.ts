import type { AppSettings, CodexStatus } from "../../shared/contracts";

export interface DirectoryResolution {
  ok: boolean;
  path?: string;
  reason?: string;
}

/** Host-owned settings and directory operations required by the domain API. */
export interface RuntimeSettingsPort {
  load(): AppSettings;
  save(patch: Partial<AppSettings>): AppSettings;
  resolveDataDirectory(candidate: string): DirectoryResolution;
  resolveAgentWorkspaceDirectory(candidate: string): DirectoryResolution;
  completeFirstRun(dataDirectory: string): AppSettings;
  detectCodexBinary(): CodexStatus;
  markCodexReady(binaryPath: string): AppSettings;
  markCodexLoginRequired(): AppSettings;
  markCodexBinaryMissing(): AppSettings;
}
