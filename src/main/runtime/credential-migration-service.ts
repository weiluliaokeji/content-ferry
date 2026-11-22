import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createHash } from "node:crypto";
import type Database from "better-sqlite3";
import { isWindowsDpapiEnvelope } from "../security/windows-dpapi-credential-vault";

export interface LegacyCredentialCiphertext {
  secretId: string;
  encryptedValue: string;
  ciphertextSha256: string;
  accountReferences: Array<{ accountId: string; kind: string }>;
  appReferences: string[];
}

/** The runtime exposes ciphertext only to a connected Electron client for safeStorage conversion. */
export class CredentialMigrationService {
  private onComplete?: () => void;
  private completionSent = false;

  constructor(private readonly database: Database.Database, private readonly dataDirectory: string) {}

  setCompletionHandler(handler: () => void): void {
    this.onComplete = handler;
  }

  completeIfNoLegacyCiphertextsRemain(): boolean {
    if (this.listLegacyCiphertexts().length > 0) return false;
    if (!this.completionSent) {
      this.completionSent = true;
      this.onComplete?.();
    }
    return true;
  }

  listLegacyCiphertexts(): LegacyCredentialCiphertext[] {
    const rows = this.database.prepare("SELECT id, encrypted_value FROM credential_secrets ORDER BY id")
      .all() as Array<{ id: string; encrypted_value: Buffer }>;
    return rows.filter((row) => !isWindowsDpapiEnvelope(row.encrypted_value)).map((row) => ({
      secretId: row.id,
      encryptedValue: row.encrypted_value.toString("base64"),
      ciphertextSha256: createHash("sha256").update(row.encrypted_value).digest("hex"),
      accountReferences: this.database.prepare("SELECT account_id AS accountId, credential_kind AS kind FROM account_credentials WHERE secret_id = ? ORDER BY account_id, credential_kind")
        .all(row.id) as Array<{ accountId: string; kind: string }>,
      appReferences: (this.database.prepare("SELECT credential_kind AS kind FROM app_credentials WHERE secret_id = ? ORDER BY credential_kind")
        .all(row.id) as Array<{ kind: string }>).map(({ kind }) => kind)
    }));
  }

  replaceLegacyCiphertexts(entries: Array<{ secretId: string; expectedCiphertextSha256: string; encryptedValue: Buffer }>): number {
    if (entries.length === 0) return 0;
    const legacy = this.listLegacyCiphertexts();
    const expectedById = new Map(legacy.map(({ secretId, ciphertextSha256 }) => [secretId, ciphertextSha256]));
    const providedIds = new Set(entries.map(({ secretId }) => secretId));
    if (providedIds.size !== entries.length || entries.some((entry) => expectedById.get(entry.secretId) !== entry.expectedCiphertextSha256 || !isWindowsDpapiEnvelope(entry.encryptedValue))) {
      throw new Error("凭据迁移清单已变化或包含无效保护格式；没有修改任何凭据。");
    }

    const backupDirectory = path.join(this.dataDirectory, "backups");
    fs.mkdirSync(backupDirectory, { recursive: true });
    const backupPath = path.join(backupDirectory, `contentferry-before-credential-migration-${Date.now()}-${randomUUID()}.db`);
    this.database.prepare("VACUUM INTO ?").run(backupPath);

    const update = this.database.prepare("UPDATE credential_secrets SET encrypted_value = ?, updated_at = ? WHERE id = ? AND encrypted_value = ?");
    const currentCiphertext = new Map(legacy.map(({ secretId, encryptedValue }) => [secretId, Buffer.from(encryptedValue, "base64")]));
    const apply = this.database.transaction(() => {
      const updatedAt = new Date().toISOString();
      for (const entry of entries) {
        const result = update.run(entry.encryptedValue, updatedAt, entry.secretId, currentCiphertext.get(entry.secretId));
        if (result.changes !== 1) throw new Error("凭据迁移目标已变化；事务已回滚。");
      }
      const violations = this.database.pragma("foreign_key_check") as unknown[];
      if (violations.length > 0) throw new Error("凭据迁移后外键检查失败；事务已回滚。");
    });
    apply();
    return entries.length;
  }
}
