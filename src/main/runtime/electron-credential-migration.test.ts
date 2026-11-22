import { describe, expect, it, vi } from "vitest";
import type { CredentialMigrationClient } from "./electron-credential-migration";
import { migrateLegacyCredentials } from "./electron-credential-migration";

function credentialReport() {
  return {
    credentials: [{
      secretId: "4c29c0d0-c9ab-4b8e-9f18-6df9b24ae0e1",
      ciphertextSha256: "a".repeat(64),
      encryptedValue: Buffer.from("legacy-ciphertext").toString("base64"),
      accountReferences: [{ accountId: "account-1", kind: "cookie" }],
      appReferences: []
    }]
  };
}

describe("Electron legacy credential migration consent", () => {
  it("keeps ciphertext and recovery paused when the user defers", async () => {
    const request = vi.fn(async (method: string) => method === "GET" ? credentialReport() : undefined);
    const client = { request } as unknown as CredentialMigrationClient;
    const confirm = vi.fn(async () => false);
    const legacyVault = { decrypt: vi.fn(() => "private-secret"), encrypt: vi.fn() };
    const protectedVault = { encrypt: vi.fn(() => Buffer.from("dpapi-ciphertext")), decrypt: vi.fn() };

    const result = await migrateLegacyCredentials(client, legacyVault, protectedVault, confirm);

    expect(result).toEqual({ failedCredentials: [], retryRequired: false, deferred: true });
    expect(confirm).toHaveBeenCalledWith(1);
    expect(request).toHaveBeenCalledTimes(1);
    expect(legacyVault.decrypt).not.toHaveBeenCalled();
    expect(protectedVault.encrypt).not.toHaveBeenCalled();
  });

  it("migrates only after confirmation and then resumes recovery", async () => {
    const request = vi.fn(async (method: string) => method === "GET" ? credentialReport() : undefined);
    const client = { request } as unknown as CredentialMigrationClient;
    const legacyVault = { decrypt: vi.fn(() => "private-secret"), encrypt: vi.fn() };
    const protectedVault = { encrypt: vi.fn(() => Buffer.from("dpapi-ciphertext")), decrypt: vi.fn() };

    const result = await migrateLegacyCredentials(client, legacyVault, protectedVault, async () => true);

    expect(result).toEqual({ failedCredentials: [], retryRequired: false, deferred: false });
    expect(request.mock.calls.map(([method, route]) => [method, route])).toEqual([
      ["GET", "/api/runtime/v1/credentials/migration"],
      ["PUT", "/api/runtime/v1/credentials/migration"],
      ["POST", "/api/runtime/v1/credentials/migration/complete"]
    ]);
    expect(request.mock.calls[1]?.[2]).toMatchObject({ credentials: [{ expectedCiphertextSha256: "a".repeat(64) }] });
  });

  it("skips confirmation when no legacy credentials exist", async () => {
    const request = vi.fn(async (method: string) => method === "GET" ? { credentials: [] } : undefined);
    const confirm = vi.fn(async () => true);

    const result = await migrateLegacyCredentials(
      { request } as unknown as CredentialMigrationClient,
      { decrypt: vi.fn(), encrypt: vi.fn() },
      { decrypt: vi.fn(), encrypt: vi.fn() },
      confirm
    );

    expect(result).toEqual({ failedCredentials: [], retryRequired: false, deferred: false });
    expect(confirm).not.toHaveBeenCalled();
    expect(request.mock.calls.map(([method]) => method)).toEqual(["GET", "POST"]);
  });

  it("reports only affected account references when legacy decryption fails so the user can reconnect them", async () => {
    const request = vi.fn(async (method: string) => method === "GET" ? credentialReport() : undefined);
    const client = { request } as unknown as CredentialMigrationClient;
    const legacyVault = { decrypt: vi.fn(() => { throw new Error("private decrypt detail"); }), encrypt: vi.fn() };
    const protectedVault = { encrypt: vi.fn(), decrypt: vi.fn() };

    const result = await migrateLegacyCredentials(client, legacyVault, protectedVault, async () => true);

    expect(result).toEqual({
      failedCredentials: [{
        secretId: "4c29c0d0-c9ab-4b8e-9f18-6df9b24ae0e1",
        accountReferences: [{ accountId: "account-1", kind: "cookie" }],
        appReferences: []
      }],
      retryRequired: false,
      deferred: false
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith("GET", "/api/runtime/v1/credentials/migration");
    expect(protectedVault.encrypt).not.toHaveBeenCalled();
  });
});
