import type Database from "better-sqlite3";
import path from "node:path";
import { createContentFerryCore } from "./contentferry-core";
import { UnavailableModelProvider, type ModelProvider, type GenerateStructuredRequest, type GenerateStructuredResult, type WebResearchOptions } from "../ai/model-provider";
import type { ReviewImageRequest } from "../ai/model-provider";
import type { ResearchCard, WebResearchContext } from "../ai/research-prompts";
import { LocalAssetStore } from "../content/local-asset-store";
import { WindowsDpapiCredentialVault } from "../security/windows-dpapi-credential-vault";
import { CredentialMigrationService } from "../runtime/credential-migration-service";

/** Runtime-owned services can use the host's configured model adapter without owning the UI/model setup. */
export class RuntimeModelProvider implements ModelProvider {
  private delegate: ModelProvider = new UnavailableModelProvider();
  reviewImage?: <T>(request: ReviewImageRequest<T>) => Promise<GenerateStructuredResult<T>>;
  generateMarkdownStream?: ModelProvider["generateMarkdownStream"];

  get id(): string { return this.delegate.id; }

  setDelegate(delegate: ModelProvider): void {
    this.delegate = delegate;
    this.reviewImage = delegate.reviewImage
      ? (request) => delegate.reviewImage!(request)
      : undefined;
    this.generateMarkdownStream = delegate.generateMarkdownStream
      ? (request) => delegate.generateMarkdownStream!(request)
      : undefined;
  }

  generateStructured<T>(request: GenerateStructuredRequest<T>): Promise<GenerateStructuredResult<T>> {
    return this.delegate.generateStructured(request);
  }

  webResearch(context: WebResearchContext, onStatus?: (message: string) => void, options?: WebResearchOptions): Promise<GenerateStructuredResult<ResearchCard>> {
    return this.delegate.webResearch(context, onStatus, options);
  }
}

/** Host-neutral runtime services, including the single publishing task module used by every client. */
export function createContentFerryRuntimeCore(database: Database.Database, dataDirectory?: string) {
  const core = createContentFerryCore(database);
  const modelProvider = new RuntimeModelProvider();
  const publishingServices = core.createPublishingServices({
    vault: new WindowsDpapiCredentialVault(),
    modelProvider,
    ...(dataDirectory ? { assetStore: new LocalAssetStore(path.join(dataDirectory, "content-assets")) } : {})
  });
  return {
    ...core,
    modelProvider,
    publishingServices,
    ...(dataDirectory ? { credentialMigration: new CredentialMigrationService(database, dataDirectory) } : {})
  };
}
