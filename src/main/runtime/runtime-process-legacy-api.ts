import path from "node:path";
import { createServer, resumeServerStartupRecovery } from "../server/create-server";
import { OpenAICodexProvider } from "../ai/openai-codex-provider";
import { WindowsDpapiCredentialVault } from "../security/windows-dpapi-credential-vault";
import { LocalAssetStore } from "../content/local-asset-store";
import { createRuntimeProcessSettings } from "./runtime-process-settings";
import type { CredentialMigrationService } from "./credential-migration-service";
import type { AppDatabase } from "../db/database";
import type { ContentFerryPublishingServices } from "../core/contentferry-core";

/** Host the existing desktop API beside the versioned runtime API in the same owner process. */
export async function startRuntimeProcessLegacyApi(
  database: AppDatabase,
  dataDirectory: string,
  settingsPath = path.join(dataDirectory, "app-settings.json"),
  credentialMigration?: CredentialMigrationService,
  publishingServices?: ContentFerryPublishingServices,
  modelProvider?: { setDelegate(provider: import("../ai/model-provider").ModelProvider): void }
): Promise<() => Promise<void>> {
  const settings = createRuntimeProcessSettings(settingsPath, dataDirectory);
  // The compatibility API must own a real model adapter. Skills defaulting to
  // openai_codex (article summary, cover prompt, …) dispatch to it; passing
  // undefined silently installed an UnavailableModelProvider and turned every
  // AI call into HTTP 503 "AI 模型尚未在当前运行环境中启用".
  const codexModelProvider = new OpenAICodexProvider(path.join(dataDirectory, "ai-sandbox"), {
    codexBinaryPath: settings.load().codexBinaryPath
  });
  const server = await createServer(
    new Date().toISOString(),
    database,
    new WindowsDpapiCredentialVault(),
    codexModelProvider,
    new LocalAssetStore(path.join(dataDirectory, "content-assets")),
    path.join(dataDirectory, "logs", "runtime-api.log"),
    path.join(dataDirectory, "skills"),
    undefined,
    undefined,
    undefined,
    "0.4.0-runtime",
    undefined,
    settings,
    dataDirectory,
    undefined,
    undefined,
    true,
    publishingServices,
    false,
    modelProvider ? (provider) => modelProvider.setDelegate(provider) : undefined
  );
  if (credentialMigration) {
    credentialMigration.setCompletionHandler(() => resumeServerStartupRecovery(server));
    credentialMigration.completeIfNoLegacyCiphertextsRemain();
  }
  return () => server.close();
}
