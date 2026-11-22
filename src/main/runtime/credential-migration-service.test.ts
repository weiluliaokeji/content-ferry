import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openInMemoryDatabase } from "../db/database";
import { AccountRepository } from "../accounts/account-repository";
import { CredentialMigrationService } from "./credential-migration-service";
import { WindowsDpapiCredentialVault } from "../security/windows-dpapi-credential-vault";

describe("runtime credential migration service", () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
  });

  it("backs up before atomically replacing legacy ciphertext and retains account references", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "contentferry-credential-runtime-"));
    roots.push(root);
    const database = openInMemoryDatabase();
    try {
      const accounts = new AccountRepository(database.connection);
      const workspace = accounts.getOrCreateDefaultWorkspace();
      const account = accounts.createAccount({ workspaceId: workspace.id, platform: "csdn", displayName: "迁移测试账号" });
      accounts.saveCredential(account.id, "cookie", "legacy-ciphertext", {
        encrypt: (plainText) => Buffer.from(`legacy:${plainText}`),
        decrypt: (encrypted) => encrypted.toString().replace(/^legacy:/u, "")
      });
      const migration = new CredentialMigrationService(database.connection, root);
      const onComplete = vi.fn();
      migration.setCompletionHandler(onComplete);
      const legacy = migration.listLegacyCiphertexts();
      expect(legacy).toHaveLength(1);
      expect(legacy[0].accountReferences).toEqual([{ accountId: account.id, kind: "cookie" }]);
      expect(migration.completeIfNoLegacyCiphertextsRemain()).toBe(false);
      expect(onComplete).not.toHaveBeenCalled();

      const dpapi = new WindowsDpapiCredentialVault({ execute: (_operation, value) => value }, "win32");
      const migratedCount = migration.replaceLegacyCiphertexts([{
        secretId: legacy[0].secretId,
        expectedCiphertextSha256: legacy[0].ciphertextSha256,
        encryptedValue: dpapi.encrypt("legacy-ciphertext")
      }]);

      expect(migratedCount).toBe(1);
      expect(migration.listLegacyCiphertexts()).toEqual([]);
      expect(migration.completeIfNoLegacyCiphertextsRemain()).toBe(true);
      expect(migration.completeIfNoLegacyCiphertextsRemain()).toBe(true);
      expect(onComplete).toHaveBeenCalledOnce();
      expect(fs.readdirSync(path.join(root, "backups"))).toHaveLength(1);
      const stored = database.connection.prepare("SELECT encrypted_value FROM credential_secrets WHERE id = ?")
        .get(legacy[0].secretId) as { encrypted_value: Buffer };
      expect(stored.encrypted_value).toEqual(dpapi.encrypt("legacy-ciphertext"));
    } finally {
      database.close();
    }
  });

  it("rejects a stale conversion without changing the credential or creating a backup", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "contentferry-credential-runtime-stale-"));
    roots.push(root);
    const database = openInMemoryDatabase();
    try {
      const accounts = new AccountRepository(database.connection);
      const account = accounts.createAccount({ workspaceId: accounts.getOrCreateDefaultWorkspace().id, platform: "csdn", displayName: "旧凭据" });
      accounts.saveCredential(account.id, "cookie", "old", {
        encrypt: (plainText) => Buffer.from(`legacy:${plainText}`),
        decrypt: (encrypted) => encrypted.toString().replace(/^legacy:/u, "")
      });
      const migration = new CredentialMigrationService(database.connection, root);
      const legacy = migration.listLegacyCiphertexts()[0];
      const dpapi = new WindowsDpapiCredentialVault({ execute: (_operation, value) => value }, "win32");
      expect(() => migration.replaceLegacyCiphertexts([{
        secretId: legacy.secretId,
        expectedCiphertextSha256: "0".repeat(64),
        encryptedValue: dpapi.encrypt("replacement")
      }])).toThrow(/清单已变化/u);
      expect(migration.listLegacyCiphertexts()).toHaveLength(1);
      expect(fs.existsSync(path.join(root, "backups"))).toBe(false);
    } finally {
      database.close();
    }
  });

  it("rolls back every ciphertext on a mid-batch failure and leaves a restorable pre-migration backup", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "contentferry-credential-runtime-rollback-"));
    roots.push(root);
    const database = openInMemoryDatabase();
    try {
      const accounts = new AccountRepository(database.connection);
      const workspaceId = accounts.getOrCreateDefaultWorkspace().id;
      const first = accounts.createAccount({ workspaceId, platform: "csdn", displayName: "第一个账号" });
      const second = accounts.createAccount({ workspaceId, platform: "juejin", displayName: "第二个账号" });
      const legacyVault = {
        encrypt: (plainText: string) => Buffer.from(`legacy:${plainText}`),
        decrypt: (encrypted: Buffer) => encrypted.toString().replace(/^legacy:/u, "")
      };
      accounts.saveCredential(first.id, "cookie", "first-secret", legacyVault);
      accounts.saveCredential(second.id, "cookie", "second-secret", legacyVault);
      const migration = new CredentialMigrationService(database.connection, root);
      const legacy = migration.listLegacyCiphertexts();
      expect(legacy).toHaveLength(2);
      const originalCiphertexts = legacy.map(({ encryptedValue }) => encryptedValue);
      const protectedVault = new WindowsDpapiCredentialVault({ execute: (_operation, value) => value }, "win32");
      database.connection.exec(`CREATE TRIGGER fail_second_credential_update
        BEFORE UPDATE ON credential_secrets
        WHEN OLD.id = '${legacy[1].secretId}'
        BEGIN SELECT RAISE(ABORT, 'simulated migration failure'); END;`);

      expect(() => migration.replaceLegacyCiphertexts(legacy.map((credential) => ({
        secretId: credential.secretId,
        expectedCiphertextSha256: credential.ciphertextSha256,
        encryptedValue: protectedVault.encrypt(`converted:${credential.secretId}`)
      })))).toThrow("simulated migration failure");

      expect(migration.listLegacyCiphertexts()).toHaveLength(2);
      const backupNames = fs.readdirSync(path.join(root, "backups"));
      expect(backupNames).toHaveLength(1);
      const backup = new Database(path.join(root, "backups", backupNames[0]), { readonly: true });
      try {
        const backedUpCiphertexts = backup.prepare("SELECT encrypted_value FROM credential_secrets ORDER BY id")
          .all() as Array<{ encrypted_value: Buffer }>;
        const currentCiphertexts = database.connection.prepare("SELECT encrypted_value FROM credential_secrets ORDER BY id")
          .all() as Array<{ encrypted_value: Buffer }>;
        const backupValues = backedUpCiphertexts.map(({ encrypted_value }) => encrypted_value.toString("base64"));
        expect(backupValues).toEqual(currentCiphertexts.map(({ encrypted_value }) => encrypted_value.toString("base64")));
        expect(backupValues).toEqual(originalCiphertexts);
      } finally {
        backup.close();
      }
    } finally {
      database.close();
    }
  });
});
