import type { CredentialVault } from "../security/credential-vault";

export interface LegacyCredentialReference {
  secretId: string;
  ciphertextSha256: string;
  encryptedValue: string;
  accountReferences: Array<{ accountId: string; kind: string }>;
  appReferences: string[];
}

export interface FailedCredentialMigrationReference {
  secretId: string;
  accountReferences: Array<{ accountId: string; kind: string }>;
  appReferences: string[];
}

export interface CredentialMigrationOutcome {
  failedCredentials: FailedCredentialMigrationReference[];
  retryRequired: boolean;
  deferred: boolean;
}

export interface CredentialMigrationClient {
  request<T>(method: "GET" | "POST" | "PUT", route: string, body?: unknown): Promise<T>;
}

/** Migrate legacy Electron credentials only after explicit user consent. */
export async function migrateLegacyCredentials(
  runtimeClient: CredentialMigrationClient,
  legacyVault: CredentialVault,
  protectedVault: CredentialVault,
  confirmMigration: (credentialCount: number) => Promise<boolean>,
  onError: (error: unknown, message: string) => void = () => undefined
): Promise<CredentialMigrationOutcome> {
  let report: { credentials: LegacyCredentialReference[] };
  try {
    report = await runtimeClient.request("GET", "/api/runtime/v1/credentials/migration");
  } catch (error) {
    onError(error, "读取旧凭据迁移清单失败");
    return { failedCredentials: [], retryRequired: true, deferred: false };
  }

  if (report.credentials.length > 0 && !(await confirmMigration(report.credentials.length))) {
    return { failedCredentials: [], retryRequired: false, deferred: true };
  }

  const converted: Array<{ secretId: string; expectedCiphertextSha256: string; encryptedValue: string }> = [];
  const failed: FailedCredentialMigrationReference[] = [];
  const referenceBySecretId = new Map(report.credentials.map(({ secretId, accountReferences, appReferences }) => [
    secretId,
    { secretId, accountReferences, appReferences }
  ]));
  for (const credential of report.credentials) {
    try {
      const plainText = legacyVault.decrypt(Buffer.from(credential.encryptedValue, "base64"));
      converted.push({
        secretId: credential.secretId,
        expectedCiphertextSha256: credential.ciphertextSha256,
        encryptedValue: protectedVault.encrypt(plainText).toString("base64")
      });
    } catch {
      failed.push({
        secretId: credential.secretId,
        accountReferences: credential.accountReferences,
        appReferences: credential.appReferences
      });
    }
  }

  if (converted.length > 0) {
    try {
      await runtimeClient.request("PUT", "/api/runtime/v1/credentials/migration", { credentials: converted });
    } catch (error) {
      onError(error, "旧凭据安全迁移未完成");
      for (const { secretId } of converted) {
        const reference = referenceBySecretId.get(secretId);
        if (reference && !failed.some((item) => item.secretId === secretId)) failed.push(reference);
      }
      return { failedCredentials: failed, retryRequired: true, deferred: false };
    }
  }

  if (failed.length === 0) {
    try {
      await runtimeClient.request("POST", "/api/runtime/v1/credentials/migration/complete");
    } catch (error) {
      onError(error, "旧凭据迁移完成状态未能确认");
      return { failedCredentials: [], retryRequired: true, deferred: false };
    }
  }
  return { failedCredentials: failed, retryRequired: false, deferred: false };
}
