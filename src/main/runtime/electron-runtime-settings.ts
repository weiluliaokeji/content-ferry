import {
  detectCodexBinary,
  loadAppSettings,
  markCodexBinaryMissing,
  markCodexLoginRequired,
  markCodexReady,
  markFirstRunCompleted,
  resolveAgentWorkspaceDir,
  resolveDataDir,
  saveAppSettings
} from "../config/first-run";
import type { RuntimeSettingsPort } from "./runtime-settings";

/** Electron settings adapter; domain and API modules depend only on RuntimeSettingsPort. */
export function createElectronRuntimeSettings(): RuntimeSettingsPort {
  return {
    load: loadAppSettings,
    save: saveAppSettings,
    resolveDataDirectory: resolveDataDir,
    resolveAgentWorkspaceDirectory: resolveAgentWorkspaceDir,
    completeFirstRun: markFirstRunCompleted,
    detectCodexBinary,
    markCodexReady,
    markCodexLoginRequired,
    markCodexBinaryMissing
  };
}
