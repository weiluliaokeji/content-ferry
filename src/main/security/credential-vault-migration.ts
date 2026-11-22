import type Database from "better-sqlite3";
import type { CredentialVault } from "./credential-vault";
import { isWindowsDpapiEnvelope } from "./windows-dpapi-credential-vault";

interface CredentialReferences {
  accounts: Array<{ accountId: string; kind: string }>;
  appKinds: string[];
}

export interface CredentialMigrationResult {
  migratedCount: number;
  alreadyProtectedCount: number;
}

/** Legacy storage remains readable in Electron; all new writes use the supplied Windows DPAPI vault. */
export class ElectronMigratingCredentialVault implements CredentialVault {
  constructor(private readonly legacyVault: CredentialVault, private readonly protectedVault: CredentialVault) {}

  encrypt(plainText: string): Buffer {
    return this.protectedVault.encrypt(plainText);
  }

  decrypt(encryptedValue: Buffer): string {
    return isWindowsDpapiEnvelope(encryptedValue)
      ? this.protectedVault.decrypt(encryptedValue)
      : this.legacyVault.decrypt(encryptedValue);
  }
}

/** Re-protect stored values atomically. Errors identify records but never include plaintext or ciphertext. */
export function migrateStoredCredentialsToDpapi(
  database: Database.Database,
  legacyVault: CredentialVault,
  protectedVault: CredentialVault
): CredentialMigrationResult {
  const rows = database.prepare(`SELECT id AS secretId, encrypted_value AS encryptedValue
    FROM credential_secrets ORDER BY id`).all() as Array<{ secretId: string; encryptedValue: Buffer }>;
  const update = database.prepare("UPDATE credential_secrets SET encrypted_value = ?, updated_at = ? WHERE id = ?");
  const migrate = database.transaction(() => {
    let migratedCount = 0;
    let alreadyProtectedCount = 0;
    for (const row of rows) {
      if (isWindowsDpapiEnvelope(row.encryptedValue)) {
        alreadyProtectedCount += 1;
        continue;
      }
      try {
        const plainText = legacyVault.decrypt(row.encryptedValue);
        const encrypted = protectedVault.encrypt(plainText);
        update.run(encrypted, new Date().toISOString(), row.secretId);
        migratedCount += 1;
      } catch {
        throw new CredentialMigrationError(row.secretId, credentialReferences(database, row.secretId));
      }
    }
    return { migratedCount, alreadyProtectedCount };
  });
  return migrate();
}

function credentialReferences(database: Database.Database, secretId: string): CredentialReferences {
  const accounts = database.prepare("SELECT account_id AS accountId, credential_kind AS kind FROM account_credentials WHERE secret_id = ? ORDER BY account_id, credential_kind")
    .all(secretId) as Array<{ accountId: string; kind: string }>;
  const appKinds = database.prepare("SELECT credential_kind AS kind FROM app_credentials WHERE secret_id = ? ORDER BY credential_kind")
    .all(secretId) as Array<{ kind: string }>;
  return { accounts, appKinds: appKinds.map(({ kind }) => kind) };
}

export class CredentialMigrationError extends Error {
  constructor(readonly secretId: string, readonly references: CredentialReferences) {
    super("部分凭据无法安全解密或重新保护；数据库变更已回滚。请让用户重新连接受影响账号后重试。");
    this.name = "CredentialMigrationError";
  }
}
