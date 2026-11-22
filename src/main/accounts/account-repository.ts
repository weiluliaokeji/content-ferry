import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import type { CredentialVault } from "../security/credential-vault";

export type AccountPlatform = "wechat_official" | "csdn" | "cnblogs" | "juejin" | "51cto";

export interface AccountProfile {
  positioning: string;
  targetAudience: string;
  prohibitedTopics: string;
  writingStyle: string;
  regularColumns: string;
  articleSignature: string;
}

export interface MediaAccount {
  id: string;
  workspaceId: string;
  platform: AccountPlatform;
  displayName: string;
  externalAccountId: string | null;
  capabilityLevel: string;
  credentialsConfigured: boolean;
  profile: AccountProfile;
  /** 博客园个人分类（发布设置里可快速勾选），从创作后台读取后持久化。 */
  cnblogsCategories: string[];
  /** 博客园 Tag 标签（发布设置里可快速勾选），从创作后台读取后持久化。 */
  cnblogsTags: string[];
  /** 51CTO 一级栏目（pid）选项，从发布页读取后持久化，{value,label} 列表。 */
  fiftyoneCtoPidOptions: Array<{ value: string; label: string }>;
  /** 51CTO 授权分类（cate_id）选项，从发布页读取后持久化，{value,label} 列表。 */
  fiftyoneCtoCateOptions: Array<{ value: string; label: string }>;
  /**
   * 51CTO 的「授权分类」随「一级栏目」联动，按 pid 分组保存：{ "<pid>": [{value,label}...] }。
   * 老账号（抓取时尚未支持分组）此字段为空对象，渲染层需降级到 fiftyoneCtoCateOptions。
   */
  fiftyoneCtoCateOptionsByPid: Record<string, Array<{ value: string; label: string }>>;
}

export interface ConfirmedAccountStyleProfile {
  versionNumber: number;
  commonVoice: string;
  genreTraits: Array<{ genre: string; traits: string }>;
  visualTraits: string;
}

export class AccountAlreadyExistsError extends Error {
  constructor() {
    super("该平台下已存在同名账号。");
    this.name = "AccountAlreadyExistsError";
  }
}

const emptyProfile: AccountProfile = {
  positioning: "",
  targetAudience: "",
  prohibitedTopics: "",
  writingStyle: "",
  regularColumns: "",
  articleSignature: ""
};

export class AccountRepository {
  constructor(private readonly db: Database.Database) {}

  getOrCreateDefaultWorkspace(): { id: string; displayName: string; timezone: string } {
    const found = this.db.prepare("SELECT id, display_name, timezone FROM workspaces ORDER BY created_at LIMIT 1").get() as
      | { id: string; display_name: string; timezone: string }
      | undefined;
    if (found) return { id: found.id, displayName: found.display_name, timezone: found.timezone };

    const workspace = { id: "local-default", displayName: "我的内容工作台", timezone: "Asia/Shanghai" };
    this.db.prepare("INSERT INTO workspaces (id, display_name, timezone, created_at) VALUES (?, ?, ?, ?)")
      .run(workspace.id, workspace.displayName, workspace.timezone, new Date().toISOString());
    return workspace;
  }

  getWorkspaceById(workspaceId: string): { id: string; displayName: string; timezone: string } | null {
    const row = this.db.prepare("SELECT id, display_name, timezone FROM workspaces WHERE id = ?")
      .get(workspaceId) as { id: string; display_name: string; timezone: string } | undefined;
    return row ? { id: row.id, displayName: row.display_name, timezone: row.timezone } : null;
  }

  listAccounts(workspaceId: string): MediaAccount[] {
    const rows = this.db.prepare(`
      SELECT a.id, a.workspace_id, a.platform, a.display_name, a.external_account_id, a.capability_level,
             EXISTS(SELECT 1 FROM account_credentials ac WHERE ac.account_id = a.id) AS credentials_configured,
             p.positioning, p.target_audience, p.prohibited_topics, p.writing_style, p.regular_columns, p.article_signature,
             p.cnblogs_categories, p.cnblogs_tags,
             p.fiftyone_cto_pid_options, p.fiftyone_cto_cate_options, p.fiftyone_cto_cate_options_by_pid
      FROM media_accounts a LEFT JOIN account_profiles p ON p.account_id = a.id
      WHERE a.workspace_id = ? AND a.deleted_at IS NULL ORDER BY a.created_at
    `).all(workspaceId) as Array<Record<string, string | null>>;
    return rows.map((row) => this.mapAccount(row));
  }

  createAccount(input: { workspaceId: string; platform: AccountPlatform; displayName: string; externalAccountId?: string }): MediaAccount {
    const existing = this.db.prepare(`SELECT id FROM media_accounts
      WHERE workspace_id = ? AND platform = ? AND display_name = ? COLLATE NOCASE AND deleted_at IS NULL`).get(
      input.workspaceId, input.platform, input.displayName
    ) as { id: string } | undefined;
    if (existing) throw new AccountAlreadyExistsError();

    const id = randomUUID();
    const now = new Date().toISOString();
    this.db.prepare(`INSERT INTO media_accounts
      (id, workspace_id, platform, display_name, external_account_id, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(id, input.workspaceId, input.platform, input.displayName, input.externalAccountId ?? null, now);
    this.db.prepare(`INSERT INTO account_profiles (account_id, updated_at) VALUES (?, ?)`)
      .run(id, now);
    return this.requireAccount(id);
  }

  updateProfile(accountId: string, profile: AccountProfile): MediaAccount {
    const now = new Date().toISOString();
    const changed = this.db.prepare(`UPDATE account_profiles SET positioning = ?, target_audience = ?, prohibited_topics = ?,
      writing_style = ?, regular_columns = ?, article_signature = ?, updated_at = ? WHERE account_id = ?`)
      .run(profile.positioning, profile.targetAudience, profile.prohibitedTopics, profile.writingStyle, profile.regularColumns, profile.articleSignature, now, accountId);
    if (changed.changes === 0) throw new Error("Account not found.");
    return this.requireAccount(accountId);
  }

  updateDisplayName(accountId: string, displayName: string): MediaAccount {
    const account = this.requireAccount(accountId);
    const duplicate = this.db.prepare(`SELECT id FROM media_accounts
      WHERE workspace_id = ? AND platform = ? AND display_name = ? COLLATE NOCASE AND deleted_at IS NULL AND id <> ?`)
      .get(account.workspaceId, account.platform, displayName, accountId) as { id: string } | undefined;
    if (duplicate) throw new AccountAlreadyExistsError();
    const changed = this.db.prepare("UPDATE media_accounts SET display_name = ? WHERE id = ? AND deleted_at IS NULL")
      .run(displayName, accountId);
    if (changed.changes === 0) throw new Error("Account not found.");
    return this.requireAccount(accountId);
  }

  /** 更新账号绑定的外部账号标识（如博客园博客名/博客地址）。传空字符串会清空为 null。 */
  updateExternalAccountId(accountId: string, externalAccountId: string | null): MediaAccount {
    const value = externalAccountId?.trim() ? externalAccountId.trim() : null;
    const changed = this.db.prepare("UPDATE media_accounts SET external_account_id = ? WHERE id = ? AND deleted_at IS NULL")
      .run(value, accountId);
    if (changed.changes === 0) throw new Error("Account not found.");
    return this.requireAccount(accountId);
  }

  /** 持久化博客园个人分类与 Tag（从创作后台读取后调用）。传空数组即清空。 */
  saveCnblogsOptions(accountId: string, categories: string[], tags: string[]): MediaAccount {
    this.requireAccount(accountId);
    const now = new Date().toISOString();
    const safeCategories = Array.isArray(categories) ? categories.map((value) => String(value).slice(0, 60)).filter(Boolean) : [];
    const safeTags = Array.isArray(tags) ? tags.map((value) => String(value).slice(0, 60)).filter(Boolean) : [];
    const changed = this.db.prepare("UPDATE account_profiles SET cnblogs_categories = ?, cnblogs_tags = ?, updated_at = ? WHERE account_id = ?")
      .run(JSON.stringify(safeCategories), JSON.stringify(safeTags), now, accountId);
    if (changed.changes === 0) throw new Error("Account not found.");
    return this.requireAccount(accountId);
  }

  /**
   * 持久化 51CTO 发布页抓取的一级栏目（pid）与授权分类（cate_id）选项，供发布设置下拉复用。
   * `cateOptionsByPid` 是按一级栏目分组的二级分类（联动关系）；留空表示老数据，渲染层会降级用 `cateOptions`。
   */
  saveFiftyoneCtoOptions(accountId: string, pidOptions: Array<{ value: string; label: string }>, cateOptions: Array<{ value: string; label: string }>, cateOptionsByPid: Record<string, Array<{ value: string; label: string }>> = {}): MediaAccount {
    this.requireAccount(accountId);
    const now = new Date().toISOString();
    const safePid = Array.isArray(pidOptions) ? pidOptions.filter((item) => item && String(item.value ?? "").trim() && String(item.label ?? "").trim()).map((item) => ({ value: String(item.value).slice(0, 12), label: String(item.label).slice(0, 60) })) : [];
    const safeCate = Array.isArray(cateOptions) ? cateOptions.filter((item) => item && String(item.value ?? "").trim() && String(item.label ?? "").trim()).map((item) => ({ value: String(item.value).slice(0, 12), label: String(item.label).slice(0, 60) })) : [];
    // 只保留 pidOptions 里存在的 pid 分组，避免历史残留项在下拉里出现幽灵选项。
    const knownPids = new Set(safePid.map((option) => option.value));
    const safeByPid: Record<string, Array<{ value: string; label: string }>> = {};
    for (const [pid, options] of Object.entries(cateOptionsByPid ?? {})) {
      if (!knownPids.has(pid) || !Array.isArray(options)) continue;
      const cleaned = options
        .filter((item) => item && String(item.value ?? "").trim() && String(item.label ?? "").trim())
        .map((item) => ({ value: String(item.value).slice(0, 12), label: String(item.label).slice(0, 60) }));
      if (cleaned.length > 0) safeByPid[pid] = cleaned;
    }
    const changed = this.db.prepare("UPDATE account_profiles SET fiftyone_cto_pid_options = ?, fiftyone_cto_cate_options = ?, fiftyone_cto_cate_options_by_pid = ?, updated_at = ? WHERE account_id = ?")
      .run(JSON.stringify(safePid), JSON.stringify(safeCate), JSON.stringify(safeByPid), now, accountId);
    if (changed.changes === 0) throw new Error("Account not found.");
    return this.requireAccount(accountId);
  }

  saveCredential(accountId: string, credentialKind: string, secret: string, vault: CredentialVault): void {
    this.requireAccount(accountId);
    const existing = this.db.prepare("SELECT secret_id FROM account_credentials WHERE account_id = ? AND credential_kind = ?")
      .get(accountId, credentialKind) as { secret_id: string } | undefined;
    const id = existing?.secret_id ?? randomUUID();
    const now = new Date().toISOString();
    const encrypted = vault.encrypt(secret);
    this.db.prepare(`INSERT INTO credential_secrets (id, encrypted_value, created_at, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET encrypted_value = excluded.encrypted_value, updated_at = excluded.updated_at`)
      .run(id, encrypted, now, now);
    this.db.prepare(`INSERT INTO account_credentials (account_id, credential_kind, secret_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT(account_id, credential_kind)
      DO UPDATE SET secret_id = excluded.secret_id, updated_at = excluded.updated_at`)
      .run(accountId, credentialKind, id, now, now);
  }

  listCredentialKinds(accountId: string): string[] {
    this.requireAccount(accountId);
    const rows = this.db.prepare("SELECT credential_kind AS credentialKind FROM account_credentials WHERE account_id = ? ORDER BY credential_kind")
      .all(accountId) as Array<{ credentialKind: string }>;
    return rows.map(({ credentialKind }) => credentialKind);
  }

  requireAccount(id: string): MediaAccount {
    const row = this.db.prepare(`SELECT a.id, a.workspace_id, a.platform, a.display_name, a.external_account_id, a.capability_level,
      EXISTS(SELECT 1 FROM account_credentials ac WHERE ac.account_id = a.id) AS credentials_configured,
      p.positioning, p.target_audience, p.prohibited_topics, p.writing_style, p.regular_columns, p.article_signature,
      p.cnblogs_categories, p.cnblogs_tags,
      p.fiftyone_cto_pid_options, p.fiftyone_cto_cate_options, p.fiftyone_cto_cate_options_by_pid
      FROM media_accounts a JOIN account_profiles p ON p.account_id = a.id WHERE a.id = ? AND a.deleted_at IS NULL`).get(id) as Record<string, string | null> | undefined;
    if (!row) throw new Error("Account not found.");
    return this.mapAccount(row);
  }

  publishedArticlePaths(accountId: string): Set<string> {
    const rows = this.db.prepare(`
      SELECT source_relative_path AS relativePath FROM wechat_publish_jobs
        WHERE account_id = ? AND status = 'published' AND source_relative_path IS NOT NULL
      UNION
      SELECT d.source_relative_path AS relativePath FROM publish_lifecycle_jobs p
        JOIN channel_drafts d ON d.id = p.channel_draft_id
        WHERE p.account_id = ? AND p.status = 'published'
      UNION
      SELECT d.source_relative_path AS relativePath FROM csdn_publish_jobs p
        JOIN channel_drafts d ON d.id = p.channel_draft_id
        WHERE p.account_id = ? AND p.status = 'published'
      UNION
      SELECT d.source_relative_path AS relativePath FROM cnblogs_publish_jobs p
        JOIN channel_drafts d ON d.id = p.channel_draft_id
        WHERE p.account_id = ? AND p.status = 'published'
      UNION
      SELECT d.source_relative_path AS relativePath FROM juejin_publish_jobs p
        JOIN channel_drafts d ON d.id = p.channel_draft_id
        WHERE p.account_id = ? AND p.status = 'published'
      UNION
      SELECT d.source_relative_path AS relativePath FROM fiftyone_cto_publish_jobs p
        JOIN channel_drafts d ON d.id = p.channel_draft_id
        WHERE p.account_id = ? AND p.status = 'published'
    `).all(accountId, accountId, accountId, accountId, accountId, accountId) as Array<{ relativePath: string | null }>;
    return new Set(rows.flatMap(({ relativePath }) => relativePath ? [relativePath] : []));
  }

  getConfirmedStyleProfile(accountId: string): ConfirmedAccountStyleProfile | null {
    const row = this.db.prepare(`SELECT v.version_number AS versionNumber, v.profile_json AS profileJson
      FROM account_style_profile_active a JOIN account_style_profile_versions v
        ON v.account_id = a.account_id AND v.id = a.version_id
      WHERE a.account_id = ?`).get(accountId) as { versionNumber: number; profileJson: string } | undefined;
    if (!row) return null;
    try {
      const profile: unknown = JSON.parse(row.profileJson);
      if (!profile || typeof profile !== "object" || Array.isArray(profile)) return null;
      const value = profile as Record<string, unknown>;
      if (typeof value.commonVoice !== "string") return null;
      const genreTraits = Array.isArray(value.genreTraits) ? value.genreTraits.flatMap((item) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) return [];
        const trait = item as Record<string, unknown>;
        return typeof trait.genre === "string" && typeof trait.traits === "string"
          ? [{ genre: trait.genre, traits: trait.traits }]
          : [];
      }) : [];
      return {
        versionNumber: row.versionNumber,
        commonVoice: value.commonVoice,
        genreTraits,
        visualTraits: typeof value.visualTraits === "string" ? value.visualTraits : ""
      };
    } catch {
      return null;
    }
  }

  getCredential(accountId: string, credentialKind: string, vault: CredentialVault): string {
    this.requireAccount(accountId);
    const row = this.db.prepare(`SELECT s.encrypted_value
      FROM account_credentials c JOIN credential_secrets s ON s.id = c.secret_id
      WHERE c.account_id = ? AND c.credential_kind = ?`)
      .get(accountId, credentialKind) as { encrypted_value: Buffer } | undefined;
    if (!row) throw new Error(`账号尚未配置 ${credentialKind}。`);
    return vault.decrypt(row.encrypted_value);
  }

  credentialStatus(accountId: string, vault: CredentialVault): { appId: string; appSecretConfigured: boolean; callbackTokenConfigured: boolean; cnblogsUsername: string; cnblogsApiKeyConfigured: boolean; juejinCookieConfigured: boolean; juejinAidConfigured: boolean; juejinUuidConfigured: boolean; fiftyoneCtoCookieConfigured: boolean } {
    this.requireAccount(accountId);
    const kinds = this.db.prepare("SELECT credential_kind FROM account_credentials WHERE account_id = ?")
      .all(accountId) as Array<{ credential_kind: string }>;
    const configured = new Set(kinds.map((row) => row.credential_kind));
    return {
      appId: configured.has("app_id") ? this.getCredential(accountId, "app_id", vault) : "",
      appSecretConfigured: configured.has("app_secret"),
      callbackTokenConfigured: configured.has("callback_token"),
      cnblogsUsername: configured.has("username") ? this.getCredential(accountId, "username", vault) : "",
      cnblogsApiKeyConfigured: configured.has("api_key"),
      juejinCookieConfigured: configured.has("juejin_cookie"),
      juejinAidConfigured: configured.has("juejin_aid"),
      juejinUuidConfigured: configured.has("juejin_uuid"),
      fiftyoneCtoCookieConfigured: configured.has("fiftyone_cto_cookie")
    };
  }

  deleteAccount(accountId: string): void {
    this.requireAccount(accountId);
    this.db.transaction(() => {
      const secrets = this.db.prepare("SELECT secret_id FROM account_credentials WHERE account_id = ?")
        .all(accountId) as Array<{ secret_id: string }>;
      this.db.prepare("DELETE FROM account_credentials WHERE account_id = ?").run(accountId);
      for (const secret of secrets) this.db.prepare("DELETE FROM credential_secrets WHERE id = ?").run(secret.secret_id);
      this.db.prepare("UPDATE media_accounts SET deleted_at = ? WHERE id = ?").run(new Date().toISOString(), accountId);
    })();
  }

  private mapAccount(row: Record<string, string | null>): MediaAccount {
    return {
      id: row.id as string, workspaceId: row.workspace_id as string, platform: row.platform as AccountPlatform,
      displayName: row.display_name as string, externalAccountId: row.external_account_id,
      capabilityLevel: row.capability_level as string, credentialsConfigured: Boolean(row.credentials_configured),
      profile: { positioning: row.positioning ?? emptyProfile.positioning, targetAudience: row.target_audience ?? emptyProfile.targetAudience,
        prohibitedTopics: row.prohibited_topics ?? emptyProfile.prohibitedTopics, writingStyle: row.writing_style ?? emptyProfile.writingStyle,
        regularColumns: row.regular_columns ?? emptyProfile.regularColumns,
        articleSignature: row.article_signature ?? emptyProfile.articleSignature },
      cnblogsCategories: parseJsonStringArray(row.cnblogs_categories),
      cnblogsTags: parseJsonStringArray(row.cnblogs_tags),
      fiftyoneCtoPidOptions: parseCategoryOptions(row.fiftyone_cto_pid_options),
      fiftyoneCtoCateOptions: parseCategoryOptions(row.fiftyone_cto_cate_options),
      fiftyoneCtoCateOptionsByPid: parseCategoryOptionsMap(row.fiftyone_cto_cate_options_by_pid)
    };
  }
}

/** 把 account_profiles 里存为 JSON 字符串的分类选项列安全地解析回 {value,label}[]；空/非法值回退空数组。 */
function parseCategoryOptions(value: string | null | undefined): Array<{ value: string; label: string }> {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is { value: string; label: string } => item && typeof item === "object" && typeof item.value === "string" && typeof item.label === "string")
      .map((item) => ({ value: item.value, label: item.label }));
  } catch {
    return [];
  }
}

/**
 * 解析「按一级栏目分组的二级分类」列：JSON 对象 { "<pid>": [{value,label}...] }。
 * 空/非法/结构不符一律回退空对象，由渲染层降级到未分组的 cateOptions。
 */
function parseCategoryOptionsMap(value: string | null | undefined): Record<string, Array<{ value: string; label: string }>> {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const result: Record<string, Array<{ value: string; label: string }>> = {};
    for (const [pid, options] of Object.entries(parsed as Record<string, unknown>)) {
      if (!pid || !Array.isArray(options)) continue;
      const cleaned = options
        .filter((item): item is { value: string; label: string } => !!item && typeof item === "object" && typeof (item as { value?: unknown }).value === "string" && typeof (item as { label?: unknown }).label === "string")
        .map((item) => ({ value: item.value, label: item.label }));
      if (cleaned.length > 0) result[pid] = cleaned;
    }
    return result;
  } catch {
    return {};
  }
}

/** 把 account_profiles 里存为 JSON 字符串的数组列安全地解析回 string[]；空/非法值回退空数组。 */
function parseJsonStringArray(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    return [];
  }
}
