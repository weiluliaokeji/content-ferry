import { describe, expect, it } from "vitest";
import { AccountRepository } from "../accounts/account-repository";
import { openInMemoryDatabase } from "../db/database";
import type { CredentialVault } from "./credential-vault";
import {
  CredentialMigrationError,
  ElectronMigratingCredentialVault,
  migrateStoredCredentialsToDpapi
} from "./credential-vault-migration";

const envelope = Buffer.from("CFDPAPI\0v1\0", "ascii");

function testVaults(failOn = "", failProtectOn = ""): { legacy: CredentialVault; dpapi: CredentialVault } {
  return {
    legacy: {
      encrypt: (value) => Buffer.from(`legacy:${value}`, "utf8"),
      decrypt: (value) => {
        const plaintext = value.toString("utf8");
        if (plaintext === failOn || !plaintext.startsWith("legacy:")) throw new Error("unreadable");
        return plaintext.slice("legacy:".length);
      }
    },
    dpapi: {
      encrypt: (value) => {
        if (value === failProtectOn) throw new Error("protection failed");
        return Buffer.concat([envelope, Buffer.from(value, "utf8")]);
      },
      decrypt: (value) => value.subarray(envelope.length).toString("utf8")
    }
  };
}

describe("Electron credential vault migration", () => {
  it("re-protects legacy account credentials and is safe to repeat", () => {
    const database = openInMemoryDatabase();
    try {
      const accounts = new AccountRepository(database.connection);
      const workspace = accounts.getOrCreateDefaultWorkspace();
      const account = accounts.createAccount({ workspaceId: workspace.id, platform: "csdn", displayName: "测试账号" });
      const { legacy, dpapi } = testVaults();
      accounts.saveCredential(account.id, "cookie", "legacy-token", legacy);

      expect(migrateStoredCredentialsToDpapi(database.connection, legacy, dpapi)).toEqual({ migratedCount: 1, alreadyProtectedCount: 0 });
      expect(migrateStoredCredentialsToDpapi(database.connection, legacy, dpapi)).toEqual({ migratedCount: 0, alreadyProtectedCount: 1 });
      expect(accounts.getCredential(account.id, "cookie", new ElectronMigratingCredentialVault(legacy, dpapi))).toBe("legacy-token");
    } finally {
      database.close();
    }
  });

  it("rolls back all credential changes and identifies affected accounts when legacy decryption fails", () => {
    const database = openInMemoryDatabase();
    try {
      const accounts = new AccountRepository(database.connection);
      const workspace = accounts.getOrCreateDefaultWorkspace();
      const accountA = accounts.createAccount({ workspaceId: workspace.id, platform: "csdn", displayName: "账号 A" });
      const accountB = accounts.createAccount({ workspaceId: workspace.id, platform: "juejin", displayName: "账号 B" });
      const { legacy, dpapi } = testVaults("legacy:cannot-decrypt");
      accounts.saveCredential(accountA.id, "cookie", "valid-secret", legacy);
      accounts.saveCredential(accountB.id, "cookie", "cannot-decrypt", legacy);
      const before = database.connection.prepare("SELECT encrypted_value AS value FROM credential_secrets ORDER BY id").all() as Array<{ value: Buffer }>;

      let error: unknown;
      try {
        migrateStoredCredentialsToDpapi(database.connection, legacy, dpapi);
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(CredentialMigrationError);
      expect((error as CredentialMigrationError).references.accounts).toEqual([{ accountId: accountB.id, kind: "cookie" }]);
      const after = database.connection.prepare("SELECT encrypted_value AS value FROM credential_secrets ORDER BY id").all() as Array<{ value: Buffer }>;
      expect(after.map(({ value }) => value)).toEqual(before.map(({ value }) => value));
      expect((error as Error).message).not.toContain("cannot-decrypt");
    } finally {
      database.close();
    }
  });

  it("rolls back earlier rows when re-protection is interrupted", () => {
    const database = openInMemoryDatabase();
    try {
      const accounts = new AccountRepository(database.connection);
      const workspace = accounts.getOrCreateDefaultWorkspace();
      const accountA = accounts.createAccount({ workspaceId: workspace.id, platform: "csdn", displayName: "账号 A" });
      const accountB = accounts.createAccount({ workspaceId: workspace.id, platform: "juejin", displayName: "账号 B" });
      const { legacy, dpapi } = testVaults("", "interrupt-protection");
      accounts.saveCredential(accountA.id, "cookie", "first-secret", legacy);
      accounts.saveCredential(accountB.id, "cookie", "interrupt-protection", legacy);
      const before = database.connection.prepare("SELECT encrypted_value AS value FROM credential_secrets ORDER BY id").all() as Array<{ value: Buffer }>;

      let error: unknown;
      try {
        migrateStoredCredentialsToDpapi(database.connection, legacy, dpapi);
      } catch (caught) {
        error = caught;
      }

      expect(error).toBeInstanceOf(CredentialMigrationError);
      expect((error as CredentialMigrationError).references.accounts).toEqual([{ accountId: accountB.id, kind: "cookie" }]);
      const after = database.connection.prepare("SELECT encrypted_value AS value FROM credential_secrets ORDER BY id").all() as Array<{ value: Buffer }>;
      expect(after.map(({ value }) => value)).toEqual(before.map(({ value }) => value));
      expect((error as Error).message).not.toContain("interrupt-protection");
    } finally {
      database.close();
    }
  });
});
