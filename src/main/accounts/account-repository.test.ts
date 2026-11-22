import { afterEach, describe, expect, it } from "vitest";
import { openInMemoryDatabase, type AppDatabase } from "../db/database";
import { AccountRepository } from "./account-repository";

describe("AccountRepository 51CTO category options", () => {
  let database: AppDatabase | undefined;

  afterEach(() => database?.close());

  const setup = () => {
    database = openInMemoryDatabase();
    const accounts = new AccountRepository(database.connection);
    const workspace = accounts.getOrCreateDefaultWorkspace();
    const account = accounts.createAccount({ workspaceId: workspace.id, platform: "51cto", displayName: "51CTO 账号" });
    return { accounts, accountId: account.id };
  };

  it("persists and reads back the pid-grouped second-level categories", () => {
    const { accounts, accountId } = setup();
    const saved = accounts.saveFiftyoneCtoOptions(
      accountId,
      [{ value: "176", label: "后端" }, { value: "177", label: "前端" }],
      [{ value: "200", label: "Java" }, { value: "201", label: "Vue" }],
      { "176": [{ value: "200", label: "Java" }], "177": [{ value: "201", label: "Vue" }] }
    );

    expect(saved.fiftyoneCtoCateOptionsByPid).toEqual({
      "176": [{ value: "200", label: "Java" }],
      "177": [{ value: "201", label: "Vue" }]
    });
    // 重新读取（走 parseCategoryOptionsMap 解析）必须与写入一致。
    const reread = accounts.requireAccount(accountId);
    expect(reread.fiftyoneCtoCateOptionsByPid["176"]).toEqual([{ value: "200", label: "Java" }]);
    expect(reread.fiftyoneCtoCateOptionsByPid["177"]).toEqual([{ value: "201", label: "Vue" }]);
    // 未分组选项也照旧保留，供老路径降级使用。
    expect(reread.fiftyoneCtoCateOptions).toHaveLength(2);
  });

  it("drops groups whose pid is not in the current first-level options", () => {
    // 一级栏目是会变的：历史残留的分组如果不清掉，下拉里会出现选不到的幽灵选项。
    const { accounts, accountId } = setup();
    const saved = accounts.saveFiftyoneCtoOptions(
      accountId,
      [{ value: "176", label: "后端" }],
      [{ value: "200", label: "Java" }],
      { "176": [{ value: "200", label: "Java" }], "999": [{ value: "888", label: "已下线栏目" }] }
    );
    expect(saved.fiftyoneCtoCateOptionsByPid).toEqual({ "176": [{ value: "200", label: "Java" }] });
    expect(saved.fiftyoneCtoCateOptionsByPid["999"]).toBeUndefined();
  });

  it("returns an empty map when no grouping is given (legacy data degrades gracefully)", () => {
    const { accounts, accountId } = setup();
    const saved = accounts.saveFiftyoneCtoOptions(
      accountId,
      [{ value: "176", label: "后端" }],
      [{ value: "200", label: "Java" }]
    );
    expect(saved.fiftyoneCtoCateOptionsByPid).toEqual({});
    // 老数据仍要有未分组选项可用，否则二级下拉会直接退化成手填。
    expect(saved.fiftyoneCtoCateOptions).toEqual([{ value: "200", label: "Java" }]);
  });

  it("falls back to an empty map for malformed stored JSON", () => {
    const { accounts, accountId, } = setup();
    accounts.saveFiftyoneCtoOptions(accountId, [{ value: "176", label: "后端" }], [{ value: "200", label: "Java" }]);
    // 直接写坏列，模拟数据损坏：解析必须安全回退，不能抛错。
    database?.connection.prepare("UPDATE account_profiles SET fiftyone_cto_cate_options_by_pid = ? WHERE account_id = ?")
      .run("{not json", accountId);
    const account = accounts.requireAccount(accountId);
    expect(account.fiftyoneCtoCateOptionsByPid).toEqual({});
  });

  it("removes the account credential mapping and encrypted secret when deleting an account", () => {
    const { accounts, accountId } = setup();
    const vault = {
      encrypt: (value: string) => Buffer.from(`encrypted:${value}`),
      decrypt: (value: Buffer) => value.toString().replace(/^encrypted:/u, "")
    };
    accounts.saveCredential(accountId, "cookie", "private-session-cookie", vault);

    const secret = database?.connection.prepare(`SELECT s.id, s.encrypted_value
      FROM account_credentials c JOIN credential_secrets s ON s.id = c.secret_id
      WHERE c.account_id = ?`).get(accountId) as { id: string; encrypted_value: Buffer } | undefined;
    expect(secret?.encrypted_value.toString()).toBe("encrypted:private-session-cookie");

    accounts.deleteAccount(accountId);

    expect(database?.connection.prepare("SELECT 1 FROM account_credentials WHERE account_id = ?").get(accountId)).toBeUndefined();
    expect(database?.connection.prepare("SELECT 1 FROM credential_secrets WHERE id = ?").get(secret?.id)).toBeUndefined();
    expect(() => accounts.requireAccount(accountId)).toThrow("Account not found.");
  });

  it("replaces an unreadable legacy credential when the user reconnects the account", () => {
    const { accounts, accountId } = setup();
    const legacyVault = {
      encrypt: (value: string) => Buffer.from(`safe-storage:${value}`),
      decrypt: () => { throw new Error("Legacy credential cannot be decrypted."); }
    };
    accounts.saveCredential(accountId, "fiftyone_cto_cookie", "legacy-placeholder", legacyVault);
    const legacyMapping = database?.connection.prepare(`SELECT c.secret_id AS secretId, s.encrypted_value AS encryptedValue
      FROM account_credentials c JOIN credential_secrets s ON s.id = c.secret_id
      WHERE c.account_id = ? AND c.credential_kind = ?`).get(accountId, "fiftyone_cto_cookie") as
      { secretId: string; encryptedValue: Buffer } | undefined;
    expect(legacyMapping?.encryptedValue.toString()).toBe("safe-storage:legacy-placeholder");

    const currentVault = {
      encrypt: (value: string) => Buffer.from(`dpapi:${value}`),
      decrypt: (value: Buffer) => {
        const stored = value.toString();
        if (!stored.startsWith("dpapi:")) throw new Error("Unexpected legacy ciphertext.");
        return stored.slice("dpapi:".length);
      }
    };
    accounts.saveCredential(accountId, "fiftyone_cto_cookie", "reconnected-placeholder", currentVault);

    const currentMapping = database?.connection.prepare(`SELECT c.secret_id AS secretId, s.encrypted_value AS encryptedValue
      FROM account_credentials c JOIN credential_secrets s ON s.id = c.secret_id
      WHERE c.account_id = ? AND c.credential_kind = ?`).get(accountId, "fiftyone_cto_cookie") as
      { secretId: string; encryptedValue: Buffer } | undefined;
    expect(currentMapping?.secretId).toBe(legacyMapping?.secretId);
    expect(currentMapping?.encryptedValue.toString()).toBe("dpapi:reconnected-placeholder");
    expect(currentVault.decrypt(currentMapping!.encryptedValue)).toBe("reconnected-placeholder");
    expect(accounts.credentialStatus(accountId, currentVault).fiftyoneCtoCookieConfigured).toBe(true);
  });
});
