import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import { migrateArticlePracticeTasks } from "../content/article-practice-task-migration";
import { ARTICLE_PRACTICE_PROJECT_DIRECTORY_MIGRATION_VERSION, migrateArticlePracticeProjectDirectory } from "../content/article-practice-project-directory-migration";
import { ARTICLE_PRACTICE_LEGACY_EXECUTION_MIGRATION_VERSION, migrateArticlePracticeLegacyExecutions } from "../content/article-practice-legacy-execution-migration";
import { migrateArticlePracticeGapFlag } from "../content/article-practice-gap-flag-migration";
import { ARTICLE_PRACTICE_INDEPENDENT_EDIT_MIGRATION_VERSION, migrateArticlePracticeIndependentEdits } from "../content/article-practice-independent-edit-migration";
import { ACCOUNT_STYLE_PROFILE_MIGRATION_VERSION, ACCOUNT_STYLE_SAMPLE_MIGRATION_VERSION, migrateAccountStyleProfiles, migrateAccountStyleSamples } from "../content/account-style-sample-migration";
import { migrateContentGenerationReviews } from "../content/content-generation-review-migration";
import { CONTENT_GENERATION_REVIEW_REPAIR_ROUNDS_MIGRATION_VERSION, migrateContentGenerationReviewRepairRounds } from "../content/content-generation-review-repair-rounds-migration";
import { migrateArticleDraftRuns } from "../content/article-draft-run-migration";
import { CONTENT_BRIEF_DEPTH_PREFERENCE_MIGRATION_VERSION, migrateContentBriefDepthPreference } from "../content/content-brief-depth-preference-migration";
import { ARTICLE_RESEARCH_LINK_MIGRATION_VERSION, migrateArticleResearchLinks } from "../content/article-research-link-migration";
import { ARTICLE_DRAFT_CANDIDATE_MIGRATION_VERSION, migrateArticleDraftCandidates } from "../content/article-draft-candidate-migration";

const LEGACY_SCHEMA_RECONCILIATION_MIGRATION_VERSION = 14;
const LATEST_SCHEMA_MIGRATION_VERSION = LEGACY_SCHEMA_RECONCILIATION_MIGRATION_VERSION;

export interface AppDatabase {
  connection: Database.Database;
  close(): void;
}

export interface DatabaseUpgradePreview {
  databaseExists: boolean;
  currentSchemaVersion: number;
  targetSchemaVersion: number;
  requiresUpgrade: boolean;
  unsupportedFutureSchema: boolean;
}

/** Inspect an existing database without creating files, changing pragmas, or applying migrations. */
export function inspectDatabaseUpgrade(dataDirectory: string): DatabaseUpgradePreview {
  const databasePath = path.join(dataDirectory, "contentferry.db");
  if (!fs.existsSync(databasePath) || fs.statSync(databasePath).size === 0) {
    return {
      databaseExists: false,
      currentSchemaVersion: 0,
      targetSchemaVersion: LATEST_SCHEMA_MIGRATION_VERSION,
      requiresUpgrade: false,
      unsupportedFutureSchema: false
    };
  }

  const db = new Database(databasePath, { readonly: true, fileMustExist: true });
  try {
    const hasLedger = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'").get());
    const version = hasLedger
      ? (db.prepare("SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations").get() as { version: number }).version
      : 0;
    const unsupportedFutureSchema = version > LATEST_SCHEMA_MIGRATION_VERSION;
    return {
      databaseExists: true,
      currentSchemaVersion: version,
      targetSchemaVersion: LATEST_SCHEMA_MIGRATION_VERSION,
      requiresUpgrade: !unsupportedFutureSchema && needsSchemaUpgrade(db),
      unsupportedFutureSchema
    };
  } finally {
    db.close();
  }
}

export function openDatabase(dataDirectory: string): AppDatabase {
  fs.mkdirSync(dataDirectory, { recursive: true });
  const databasePath = path.join(dataDirectory, "contentferry.db");
  const existingDatabase = fs.existsSync(databasePath) && fs.statSync(databasePath).size > 0;
  const db = new Database(databasePath);
  try {
    assertSupportedSchemaVersion(db);
    if (existingDatabase && needsSchemaUpgrade(db)) {
      // VACUUM INTO creates a consistent SQLite snapshot, including committed
      // WAL pages. Keep it outside the schema transaction for recovery.
      const backupDirectory = path.join(dataDirectory, "backups");
      fs.mkdirSync(backupDirectory, { recursive: true });
      const backupPath = path.join(backupDirectory, `contentferry-before-schema-v${LATEST_SCHEMA_MIGRATION_VERSION}-${Date.now()}-${randomUUID()}.db`);
      db.prepare("VACUUM INTO ?").run(backupPath);
    }
    initialiseDatabase(db);
    validateDatabaseInvariants(db);
    return { connection: db, close: () => db.close() };
  } catch (error) {
    db.close();
    throw error;
  }
}

export function openInMemoryDatabase(): AppDatabase {
  const db = new Database(":memory:");
  initialiseDatabase(db);
  validateDatabaseInvariants(db);

  return {
    connection: db,
    close: () => db.close()
  };
}

/** Refuse to expose a database whose declared foreign-key relationships are inconsistent. */
export function validateDatabaseInvariants(db: Database.Database): void {
  const violations = db.pragma("foreign_key_check") as Array<{
    table: string;
    rowid: number | null;
    parent: string;
    fkid: number;
  }>;
  if (violations.length > 0) {
    const first = violations[0];
    throw new Error(`数据库外键校验失败，共 ${violations.length} 处不一致；首处涉及表 ${first.table}、父表 ${first.parent}。数据库保持关闭状态，请从可恢复备份恢复后再启动。`);
  }
}

export function initialiseDatabase(db: Database.Database): void {
  assertSupportedSchemaVersion(db);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");

  db.transaction(() => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workspaces (
      id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL,
      timezone TEXT NOT NULL DEFAULT 'Asia/Shanghai',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS media_accounts (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id),
      platform TEXT NOT NULL,
      display_name TEXT NOT NULL,
      external_account_id TEXT,
      capability_level TEXT NOT NULL DEFAULT 'unverified',
      credential_ref TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(workspace_id, platform, external_account_id)
    );

    CREATE TABLE IF NOT EXISTS account_profiles (
      account_id TEXT PRIMARY KEY REFERENCES media_accounts(id) ON DELETE CASCADE,
      positioning TEXT NOT NULL DEFAULT '',
      target_audience TEXT NOT NULL DEFAULT '',
      prohibited_topics TEXT NOT NULL DEFAULT '',
      writing_style TEXT NOT NULL DEFAULT '',
      regular_columns TEXT NOT NULL DEFAULT '',
      article_signature TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      fiftyone_cto_pid_options TEXT NOT NULL DEFAULT '',
      fiftyone_cto_cate_options TEXT NOT NULL DEFAULT '',
      -- 51CTO 的「授权分类」随「一级栏目」联动：这里按 pid 分组保存
      -- { "<pid>": [{value,label}...] }，切换一级栏目时只展示对应分组。
      fiftyone_cto_cate_options_by_pid TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS credential_secrets (
      id TEXT PRIMARY KEY,
      encrypted_value BLOB NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS account_credentials (
      account_id TEXT NOT NULL REFERENCES media_accounts(id) ON DELETE CASCADE,
      credential_kind TEXT NOT NULL,
      secret_id TEXT NOT NULL REFERENCES credential_secrets(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (account_id, credential_kind)
    );

    CREATE TABLE IF NOT EXISTS app_credentials (
      credential_kind TEXT PRIMARY KEY,
      secret_id TEXT NOT NULL REFERENCES credential_secrets(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS model_connections (
      provider TEXT PRIMARY KEY,
      display_name TEXT NOT NULL,
      model_id TEXT NOT NULL DEFAULT '',
      base_url TEXT NOT NULL DEFAULT '',
      proxy_url TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      built_in_search INTEGER NOT NULL DEFAULT 1,
      custom INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS skill_settings (
      skill_id TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL DEFAULT 1,
      provider TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS content_sources (
      workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
      root_path TEXT NOT NULL,
      source_type TEXT NOT NULL DEFAULT 'vitepress',
      pattern_json TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS content_projects (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id),
      target_account_id TEXT REFERENCES media_accounts(id),
      topic TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'idea',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS content_briefs (
      project_id TEXT PRIMARY KEY REFERENCES content_projects(id) ON DELETE CASCADE,
      topic TEXT NOT NULL DEFAULT '',
      objective TEXT NOT NULL DEFAULT '',
      audience TEXT NOT NULL DEFAULT '',
      angle TEXT NOT NULL DEFAULT '',
      source_notes TEXT NOT NULL DEFAULT '',
      draft_depth_preference TEXT CHECK(draft_depth_preference IS NULL OR draft_depth_preference IN ('concise', 'standard', 'detailed')),
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS content_outlines (
      project_id TEXT PRIMARY KEY REFERENCES content_projects(id) ON DELETE CASCADE,
      markdown TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS content_outline_drafts (
      project_id TEXT PRIMARY KEY REFERENCES content_projects(id) ON DELETE CASCADE,
      markdown TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS content_drafts (
      project_id TEXT PRIMARY KEY REFERENCES content_projects(id) ON DELETE CASCADE,
      markdown TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS content_practice_plans (
      project_id TEXT PRIMARY KEY REFERENCES content_projects(id) ON DELETE CASCADE,
      markdown TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('draft', 'confirmed', 'skipped')),
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS content_research_plans (
      project_id TEXT PRIMARY KEY REFERENCES content_projects(id) ON DELETE CASCADE,
      plan_markdown TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS content_research_plan_states (
      project_id TEXT PRIMARY KEY REFERENCES content_projects(id) ON DELETE CASCADE,
      state_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS content_research_sources (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES content_projects(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      url TEXT NOT NULL,
      excerpt TEXT NOT NULL DEFAULT '',
      claims_json TEXT NOT NULL DEFAULT '[]',
      provenance_json TEXT NOT NULL DEFAULT '{}',
      evidence_json TEXT NOT NULL DEFAULT '{}',
      adoption_history_json TEXT NOT NULL DEFAULT '[]',
      adoption_status TEXT NOT NULL DEFAULT 'recommended' CHECK(adoption_status IN ('recommended', 'adopted', 'rejected', 'pending_verification')),
      source_type TEXT NOT NULL CHECK(source_type IN ('official', 'public')),
      retrieved_at TEXT NOT NULL,
      selected INTEGER NOT NULL DEFAULT 1
    );

    CREATE INDEX IF NOT EXISTS idx_content_research_sources_project
      ON content_research_sources(project_id, retrieved_at DESC);

    CREATE TABLE IF NOT EXISTS content_specified_sources (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES content_projects(id) ON DELETE CASCADE,
      url TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending_manual_verification', 'verified', 'rejected', 'failed')),
      verification_note TEXT NOT NULL DEFAULT '',
      failure_reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(project_id, url)
    );

    CREATE INDEX IF NOT EXISTS idx_content_specified_sources_project
      ON content_specified_sources(project_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS experimental_observations (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES content_projects(id) ON DELETE CASCADE,
      execution_run_id TEXT NOT NULL UNIQUE REFERENCES execution_runs(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      claim TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'accepted', 'rejected')),
      provenance_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_experimental_observations_project
      ON experimental_observations(project_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS research_tasks (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES content_projects(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK(kind IN ('generate', 'follow_up')),
      request_hash TEXT NOT NULL,
      request_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL CHECK(status IN ('queued', 'running', 'waiting_user', 'paused', 'completed', 'completed_with_warnings', 'failed', 'cancelled')),
      result_state TEXT NOT NULL DEFAULT 'proposed',
      current_step_id TEXT,
      cancel_requested INTEGER NOT NULL DEFAULT 0,
      attempt INTEGER NOT NULL DEFAULT 1,
      last_checkpoint TEXT NOT NULL DEFAULT '',
      last_error TEXT NOT NULL DEFAULT '',
      archived_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      last_heartbeat_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_research_tasks_project_updated
      ON research_tasks(project_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS research_task_events (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES research_tasks(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_research_task_events_task_created
      ON research_task_events(task_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS research_runs (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES content_projects(id) ON DELETE CASCADE,
      task_id TEXT NOT NULL UNIQUE REFERENCES research_tasks(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK(kind IN ('generate', 'follow_up', 'refresh')),
      plan_markdown TEXT NOT NULL,
      plan_json TEXT NOT NULL DEFAULT '{}',
      sources_json TEXT NOT NULL DEFAULT '[]',
      specified_sources_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_research_runs_project_created
      ON research_runs(project_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS article_settings (
      context_key TEXT PRIMARY KEY,
      author TEXT NOT NULL DEFAULT '',
      digest TEXT NOT NULL DEFAULT '',
      cover_source TEXT NOT NULL DEFAULT '',
      cover_prompt TEXT NOT NULL DEFAULT '',
      account_id TEXT,
      need_open_comment INTEGER NOT NULL DEFAULT 1,
      only_fans_can_comment INTEGER NOT NULL DEFAULT 0,
      declare_original INTEGER NOT NULL DEFAULT 0,
      enable_reward INTEGER NOT NULL DEFAULT 0,
      is_ai_generated INTEGER NOT NULL DEFAULT 0,
      collection_name TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS article_quality_checks (
      context_key TEXT PRIMARY KEY,
      ai_check_result TEXT NOT NULL DEFAULT '',
      ai_check_report TEXT NOT NULL DEFAULT '',
      override_reason TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS article_chat_threads (
      context_key TEXT PRIMARY KEY,
      memory TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS article_chat_messages (
      id TEXT PRIMARY KEY,
      context_key TEXT NOT NULL REFERENCES article_chat_threads(context_key) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
      content TEXT NOT NULL,
      memory_suggestion TEXT NOT NULL DEFAULT '',
      suggestions_json TEXT NOT NULL DEFAULT '[]',
      image_search_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS writing_memories (
      scope_key TEXT PRIMARY KEY,
      memory TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS agent_events (
      id TEXT PRIMARY KEY,
      scope_key TEXT NOT NULL,
      event_type TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_agent_events_scope_created
      ON agent_events(scope_key, created_at ASC);

    CREATE TABLE IF NOT EXISTS memory_candidates (
      id TEXT PRIMARY KEY,
      scope_key TEXT NOT NULL,
      kind TEXT NOT NULL,
      content TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      source_event_ids_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'candidate',
      support_count INTEGER NOT NULL DEFAULT 1,
      confidence REAL NOT NULL DEFAULT 0,
      importance REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      expires_at TEXT,
      promoted_memory_id TEXT
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_memory_candidates_scope_hash
      ON memory_candidates(scope_key, content_hash);
    CREATE INDEX IF NOT EXISTS idx_memory_candidates_scope_status
      ON memory_candidates(scope_key, status, updated_at DESC);

    CREATE TABLE IF NOT EXISTS agent_memories (
      id TEXT PRIMARY KEY,
      scope_key TEXT NOT NULL,
      kind TEXT NOT NULL,
      content TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      source_event_ids_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'active',
      confidence REAL NOT NULL DEFAULT 0,
      importance REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      last_used_at TEXT,
      recall_count INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT,
      conflict_group TEXT,
      superseded_by TEXT
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_memories_scope_hash
      ON agent_memories(scope_key, content_hash);
    CREATE INDEX IF NOT EXISTS idx_agent_memories_scope_status
      ON agent_memories(scope_key, status, updated_at DESC);

    CREATE TABLE IF NOT EXISTS memory_uses (
      id TEXT PRIMARY KEY,
      memory_id TEXT NOT NULL REFERENCES agent_memories(id) ON DELETE CASCADE,
      task_key TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_memory_uses_memory_created
      ON memory_uses(memory_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS memory_maintenance_state (
      scope_key TEXT PRIMARY KEY,
      watermark TEXT,
      status TEXT NOT NULL DEFAULT 'idle',
      updated_at TEXT NOT NULL,
      last_error TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS execution_runs (
      id TEXT PRIMARY KEY,
      project_id TEXT REFERENCES content_projects(id) ON DELETE SET NULL,
      request_json TEXT NOT NULL,
      preflight_json TEXT NOT NULL,
      status TEXT NOT NULL,
      exit_code INTEGER,
      signal TEXT,
      stdout TEXT NOT NULL DEFAULT '',
      stderr TEXT NOT NULL DEFAULT '',
      truncated INTEGER NOT NULL DEFAULT 0,
      error_message TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      started_at TEXT,
      finished_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_execution_runs_project_created
      ON execution_runs(project_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS execution_artifacts (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL REFERENCES execution_runs(id) ON DELETE CASCADE,
      relative_path TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_execution_artifacts_run
      ON execution_artifacts(run_id, relative_path);

    CREATE TABLE IF NOT EXISTS agent_permission_grants (
      id TEXT PRIMARY KEY,
      scope TEXT NOT NULL CHECK(scope IN ('global', 'project', 'run')),
      decision TEXT NOT NULL CHECK(decision IN ('allow', 'ask', 'deny')),
      tool_id TEXT,
      action TEXT,
      project_id TEXT REFERENCES content_projects(id) ON DELETE CASCADE,
      target_prefix TEXT,
      expires_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_agent_permission_grants_scope
      ON agent_permission_grants(scope, project_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS agent_tool_workflows (
      id TEXT PRIMARY KEY,
      project_id TEXT REFERENCES content_projects(id) ON DELETE SET NULL,
      context_key TEXT NOT NULL,
      input_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL,
      round INTEGER NOT NULL DEFAULT 0,
      user_request TEXT NOT NULL,
      transcript_json TEXT NOT NULL DEFAULT '[]',
      events_json TEXT NOT NULL DEFAULT '[]',
      tool_results_json TEXT NOT NULL DEFAULT '[]',
      pending_permission_json TEXT NOT NULL DEFAULT 'null',
      final_text TEXT,
      warning_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_agent_tool_workflows_context_updated
      ON agent_tool_workflows(context_key, updated_at DESC);

    CREATE INDEX IF NOT EXISTS idx_article_chat_messages_context_created
      ON article_chat_messages(context_key, created_at ASC);

    CREATE TABLE IF NOT EXISTS image_search_history (
      id TEXT PRIMARY KEY,
      context_key TEXT NOT NULL,
      query TEXT NOT NULL,
      provider TEXT,
      items_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_image_search_history_context_created
      ON image_search_history(context_key, created_at DESC);

    CREATE TABLE IF NOT EXISTS content_reviews (
      project_id TEXT PRIMARY KEY REFERENCES content_projects(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'pending',
      fact_checked INTEGER NOT NULL DEFAULT 0,
      account_fit_checked INTEGER NOT NULL DEFAULT 0,
      ai_check_result TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS outbox_jobs (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id),
      job_type TEXT NOT NULL,
      business_key TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      available_at TEXT NOT NULL,
      lease_until TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(workspace_id, job_type, business_key)
    );

    CREATE TABLE IF NOT EXISTS callback_events (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id),
      account_id TEXT REFERENCES media_accounts(id),
      event_fingerprint TEXT NOT NULL,
      signature_status TEXT NOT NULL,
      payload_digest TEXT NOT NULL,
      received_at TEXT NOT NULL,
      processed_at TEXT,
      UNIQUE(workspace_id, event_fingerprint)
    );

    CREATE TABLE IF NOT EXISTS wechat_publish_jobs (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id),
      account_id TEXT NOT NULL REFERENCES media_accounts(id),
      project_id TEXT REFERENCES content_projects(id),
      source_relative_path TEXT,
      mode TEXT NOT NULL,
      title TEXT NOT NULL,
      draft_media_id TEXT,
      publish_id TEXT,
      message_id TEXT,
      status TEXT NOT NULL,
      error_message TEXT,
      status_source TEXT NOT NULL DEFAULT 'system',
      status_note TEXT,
      declare_original INTEGER NOT NULL DEFAULT 0,
      enable_reward INTEGER NOT NULL DEFAULT 0,
      is_ai_generated INTEGER NOT NULL DEFAULT 0,
      collection_name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_wechat_publish_jobs_account_updated
      ON wechat_publish_jobs(account_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS wechat_publish_job_events (
      id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL REFERENCES wechat_publish_jobs(id),
      previous_status TEXT NOT NULL,
      new_status TEXT NOT NULL,
      source TEXT NOT NULL,
      reason TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_wechat_publish_job_events_job_created
      ON wechat_publish_job_events(job_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS channel_drafts (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id),
      account_id TEXT NOT NULL REFERENCES media_accounts(id),
      project_id TEXT REFERENCES content_projects(id),
      source_relative_path TEXT NOT NULL,
      source_hash TEXT NOT NULL,
      generation_mode TEXT NOT NULL DEFAULT 'rewrite' CHECK(generation_mode IN ('rewrite', 'source')),
      title TEXT NOT NULL,
      markdown TEXT NOT NULL,
      author TEXT NOT NULL DEFAULT '',
      digest TEXT NOT NULL DEFAULT '',
      cover_source TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL CHECK(status IN ('draft', 'approved', 'superseded')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_channel_drafts_account_updated
      ON channel_drafts(account_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS csdn_publish_jobs (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id),
      account_id TEXT NOT NULL REFERENCES media_accounts(id),
      channel_draft_id TEXT NOT NULL REFERENCES channel_drafts(id),
      rendered_package_hash TEXT NOT NULL,
      idempotency_key TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL CHECK(status IN (
        'queued', 'needs_login', 'filling', 'ready_for_final_confirmation',
        'submitting', 'published', 'needs_manual_reconciliation',
        'needs_user', 'failed_before_submit', 'failed', 'cancelled'
      )),
      remote_url TEXT,
      remote_content_id TEXT,
      status_note TEXT,
      error_message TEXT,
      status_source TEXT NOT NULL DEFAULT 'system',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_csdn_publish_jobs_account_updated
      ON csdn_publish_jobs(account_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS csdn_publish_job_events (
      id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL REFERENCES csdn_publish_jobs(id) ON DELETE CASCADE,
      previous_status TEXT NOT NULL,
      new_status TEXT NOT NULL,
      source TEXT NOT NULL,
      reason TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_csdn_publish_job_events_job_created
      ON csdn_publish_job_events(job_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS cnblogs_publish_jobs (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id),
      account_id TEXT NOT NULL REFERENCES media_accounts(id),
      channel_draft_id TEXT NOT NULL REFERENCES channel_drafts(id),
      rendered_package_hash TEXT NOT NULL,
      idempotency_key TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL CHECK (status IN (
        'queued', 'draft_creating', 'draft_created', 'confirming',
        'published', 'failed', 'needs_manual_reconciliation', 'cancelled',
        'needs_credentials'
      )),
      remote_url TEXT,
      remote_content_id TEXT,
      status_note TEXT,
      error_message TEXT,
      status_source TEXT NOT NULL DEFAULT 'system' CHECK (status_source IN ('system', 'manual')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_cnblogs_publish_jobs_account_updated
      ON cnblogs_publish_jobs(account_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS cnblogs_publish_job_events (
      id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL REFERENCES cnblogs_publish_jobs(id) ON DELETE CASCADE,
      previous_status TEXT,
      new_status TEXT NOT NULL,
      source TEXT NOT NULL,
      reason TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_cnblogs_publish_job_events_job_created
      ON cnblogs_publish_job_events(job_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS juejin_publish_jobs (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id),
      account_id TEXT NOT NULL REFERENCES media_accounts(id),
      channel_draft_id TEXT NOT NULL REFERENCES channel_drafts(id),
      rendered_package_hash TEXT NOT NULL,
      idempotency_key TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL CHECK (status IN (
        'queued', 'draft_creating', 'draft_created', 'confirming',
        'published', 'failed', 'needs_manual_reconciliation', 'cancelled',
        'needs_credentials'
      )),
      remote_url TEXT,
      remote_content_id TEXT,
      status_note TEXT,
      error_message TEXT,
      status_source TEXT NOT NULL DEFAULT 'system' CHECK (status_source IN ('system', 'manual')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_juejin_publish_jobs_account_updated
      ON juejin_publish_jobs(account_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS juejin_publish_job_events (
      id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL REFERENCES juejin_publish_jobs(id) ON DELETE CASCADE,
      previous_status TEXT,
      new_status TEXT NOT NULL,
      source TEXT NOT NULL,
      reason TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_juejin_publish_job_events_job_created
      ON juejin_publish_job_events(job_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS fiftyone_cto_publish_jobs (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id),
      account_id TEXT NOT NULL REFERENCES media_accounts(id),
      channel_draft_id TEXT NOT NULL REFERENCES channel_drafts(id),
      rendered_package_hash TEXT NOT NULL,
      idempotency_key TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL CHECK (status IN (
        'queued', 'draft_creating', 'draft_created', 'confirming',
        'published', 'failed', 'needs_manual_reconciliation', 'cancelled',
        'needs_credentials'
      )),
      remote_url TEXT,
      remote_content_id TEXT,
      status_note TEXT,
      error_message TEXT,
      status_source TEXT NOT NULL DEFAULT 'system' CHECK (status_source IN ('system', 'manual')),
      -- 发布时的发布参数（pid/cate_id/tags/blog_type）：上次发布用的分类/标签/类型，
      -- 再次进入渠道稿时从这里恢复，避免每次发布都要重新选。pid 与 cate_id 是 51CTO
      -- 后端的不可变 id，不是分类显示文案。
      pid TEXT,
      cate_id TEXT,
      tags TEXT,
      blog_type TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_fiftyone_cto_publish_jobs_account_updated
      ON fiftyone_cto_publish_jobs(account_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS fiftyone_cto_publish_job_events (
      id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL REFERENCES fiftyone_cto_publish_jobs(id) ON DELETE CASCADE,
      previous_status TEXT,
      new_status TEXT NOT NULL,
      source TEXT NOT NULL,
      reason TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_fiftyone_cto_publish_job_events_job_created
      ON fiftyone_cto_publish_job_events(job_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS publish_lifecycle_jobs (
      id TEXT PRIMARY KEY,
      platform TEXT NOT NULL,
      platform_job_id TEXT NOT NULL UNIQUE,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id),
      account_id TEXT NOT NULL REFERENCES media_accounts(id),
      channel_draft_id TEXT NOT NULL REFERENCES channel_drafts(id),
      rendered_package_hash TEXT NOT NULL,
      idempotency_key TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL CHECK(status IN (
        'queued', 'preparing', 'waiting_user', 'ready', 'submitting',
        'published', 'needs_credentials', 'failed',
        'needs_manual_reconciliation', 'cancelled'
      )),
      remote_url TEXT,
      remote_content_id TEXT,
      status_note TEXT,
      error_message TEXT,
      status_source TEXT NOT NULL DEFAULT 'system' CHECK(status_source IN ('system', 'manual', 'legacy_sync')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_publish_lifecycle_jobs_workspace_updated
      ON publish_lifecycle_jobs(workspace_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_publish_lifecycle_jobs_platform_updated
      ON publish_lifecycle_jobs(platform, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_publish_lifecycle_jobs_snapshot
      ON publish_lifecycle_jobs(platform, account_id, channel_draft_id, rendered_package_hash, status, updated_at DESC);

    CREATE TABLE IF NOT EXISTS publish_lifecycle_events (
      id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL REFERENCES publish_lifecycle_jobs(id) ON DELETE CASCADE,
      previous_status TEXT NOT NULL,
      new_status TEXT NOT NULL,
      source TEXT NOT NULL,
      reason TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_publish_lifecycle_events_job_created
      ON publish_lifecycle_events(job_id, created_at DESC);

    -- The public-account web UI is the source of truth. This table is only a
    -- per-account cache of collection names observed by the visible browser,
    -- so the editor can offer real previously-synchronised choices offline.
    CREATE TABLE IF NOT EXISTS wechat_collections (
      account_id TEXT NOT NULL REFERENCES media_accounts(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      wechat_collection_id TEXT,
      observed_at TEXT NOT NULL,
      PRIMARY KEY (account_id, name)
    );

    CREATE INDEX IF NOT EXISTS idx_wechat_collections_account_observed
      ON wechat_collections(account_id, observed_at DESC);
  `);

  const accountColumns = db.prepare("PRAGMA table_info(media_accounts)").all() as Array<{ name: string }>;
  if (!accountColumns.some((column) => column.name === "deleted_at")) {
    db.exec("ALTER TABLE media_accounts ADD COLUMN deleted_at TEXT");
  }

  const accountProfileColumns = db.prepare("PRAGMA table_info(account_profiles)").all() as Array<{ name: string }>;
  if (!accountProfileColumns.some((column) => column.name === "article_signature")) {
    db.exec("ALTER TABLE account_profiles ADD COLUMN article_signature TEXT NOT NULL DEFAULT ''");
  }
  if (!accountProfileColumns.some((column) => column.name === "cnblogs_categories")) {
    db.exec("ALTER TABLE account_profiles ADD COLUMN cnblogs_categories TEXT NOT NULL DEFAULT ''");
  }
  if (!accountProfileColumns.some((column) => column.name === "cnblogs_tags")) {
    db.exec("ALTER TABLE account_profiles ADD COLUMN cnblogs_tags TEXT NOT NULL DEFAULT ''");
  }
  if (!accountProfileColumns.some((column) => column.name === "fiftyone_cto_pid_options")) {
    db.exec("ALTER TABLE account_profiles ADD COLUMN fiftyone_cto_pid_options TEXT NOT NULL DEFAULT ''");
  }
  if (!accountProfileColumns.some((column) => column.name === "fiftyone_cto_cate_options")) {
    db.exec("ALTER TABLE account_profiles ADD COLUMN fiftyone_cto_cate_options TEXT NOT NULL DEFAULT ''");
  }
  if (!accountProfileColumns.some((column) => column.name === "fiftyone_cto_cate_options_by_pid")) {
    db.exec("ALTER TABLE account_profiles ADD COLUMN fiftyone_cto_cate_options_by_pid TEXT NOT NULL DEFAULT ''");
  }

  const projectColumns = db.prepare("PRAGMA table_info(content_projects)").all() as Array<{ name: string }>;
  if (!projectColumns.some((column) => column.name === "source_relative_path")) {
    db.exec("ALTER TABLE content_projects ADD COLUMN source_relative_path TEXT");
  }
  const contentSourceColumns = db.prepare("PRAGMA table_info(content_sources)").all() as Array<{ name: string }>;
  if (!contentSourceColumns.some((column) => column.name === "source_type")) {
    db.exec("ALTER TABLE content_sources ADD COLUMN source_type TEXT NOT NULL DEFAULT 'vitepress'");
  }
  if (!contentSourceColumns.some((column) => column.name === "pattern_json")) {
    db.exec("ALTER TABLE content_sources ADD COLUMN pattern_json TEXT NOT NULL DEFAULT ''");
  }

  const articleSettingColumns = db.prepare("PRAGMA table_info(article_settings)").all() as Array<{ name: string }>;
  if (!articleSettingColumns.some((column) => column.name === "account_id")) {
    db.exec("ALTER TABLE article_settings ADD COLUMN account_id TEXT");
  }
  if (!articleSettingColumns.some((column) => column.name === "need_open_comment")) {
    db.exec("ALTER TABLE article_settings ADD COLUMN need_open_comment INTEGER NOT NULL DEFAULT 1");
  }
  if (!articleSettingColumns.some((column) => column.name === "only_fans_can_comment")) {
    db.exec("ALTER TABLE article_settings ADD COLUMN only_fans_can_comment INTEGER NOT NULL DEFAULT 0");
  }
  if (!articleSettingColumns.some((column) => column.name === "declare_original")) {
    db.exec("ALTER TABLE article_settings ADD COLUMN declare_original INTEGER NOT NULL DEFAULT 0");
  }
  if (!articleSettingColumns.some((column) => column.name === "enable_reward")) {
    db.exec("ALTER TABLE article_settings ADD COLUMN enable_reward INTEGER NOT NULL DEFAULT 0");
  }
  if (!articleSettingColumns.some((column) => column.name === "is_ai_generated")) {
    db.exec("ALTER TABLE article_settings ADD COLUMN is_ai_generated INTEGER NOT NULL DEFAULT 0");
  }
  if (!articleSettingColumns.some((column) => column.name === "collection_name")) {
    db.exec("ALTER TABLE article_settings ADD COLUMN collection_name TEXT NOT NULL DEFAULT ''");
  }
  if (!articleSettingColumns.some((column) => column.name === "cover_prompt")) {
    db.exec("ALTER TABLE article_settings ADD COLUMN cover_prompt TEXT NOT NULL DEFAULT ''");
  }

  const articleQualityColumns = db.prepare("PRAGMA table_info(article_quality_checks)").all() as Array<{ name: string }>;
  if (!articleQualityColumns.some((column) => column.name === "ai_check_report")) {
    db.exec("ALTER TABLE article_quality_checks ADD COLUMN ai_check_report TEXT NOT NULL DEFAULT ''");
  }

  const contentBriefColumns = db.prepare("PRAGMA table_info(content_briefs)").all() as Array<{ name: string }>;
  if (!contentBriefColumns.some((column) => column.name === "topic")) {
    db.exec("ALTER TABLE content_briefs ADD COLUMN topic TEXT NOT NULL DEFAULT ''");
  }

  const researchTaskColumns = db.prepare("PRAGMA table_info(research_tasks)").all() as Array<{ name: string }>;
  if (!researchTaskColumns.some((column) => column.name === "request_json")) {
    db.exec("ALTER TABLE research_tasks ADD COLUMN request_json TEXT NOT NULL DEFAULT '{}'");
  }
  if (!researchTaskColumns.some((column) => column.name === "archived_at")) {
    db.exec("ALTER TABLE research_tasks ADD COLUMN archived_at TEXT");
  }
  const researchSourceColumns = db.prepare("PRAGMA table_info(content_research_sources)").all() as Array<{ name: string }>;
  if (!researchSourceColumns.some((column) => column.name === "provenance_json")) {
    db.exec("ALTER TABLE content_research_sources ADD COLUMN provenance_json TEXT NOT NULL DEFAULT '{}'");
  }
  if (!researchSourceColumns.some((column) => column.name === "evidence_json")) {
    db.exec("ALTER TABLE content_research_sources ADD COLUMN evidence_json TEXT NOT NULL DEFAULT '{}'");
  }
  if (!researchSourceColumns.some((column) => column.name === "adoption_history_json")) {
    db.exec("ALTER TABLE content_research_sources ADD COLUMN adoption_history_json TEXT NOT NULL DEFAULT '[]'");
  }
  if (!researchSourceColumns.some((column) => column.name === "adoption_status")) {
    db.exec("ALTER TABLE content_research_sources ADD COLUMN adoption_status TEXT NOT NULL DEFAULT 'recommended'");
    db.exec("UPDATE content_research_sources SET adoption_status = CASE WHEN selected = 1 THEN 'adopted' ELSE 'rejected' END");
  }

  const articleChatColumns = db.prepare("PRAGMA table_info(article_chat_messages)").all() as Array<{ name: string }>;
  if (!articleChatColumns.some((column) => column.name === "suggestions_json")) {
    db.exec("ALTER TABLE article_chat_messages ADD COLUMN suggestions_json TEXT NOT NULL DEFAULT '[]'");
  }
  if (!articleChatColumns.some((column) => column.name === "image_search_json")) {
    db.exec("ALTER TABLE article_chat_messages ADD COLUMN image_search_json TEXT NOT NULL DEFAULT '{}'");
  }

  const publishJobColumns = db.prepare("PRAGMA table_info(wechat_publish_jobs)").all() as Array<{ name: string }>;
  if (!publishJobColumns.some((column) => column.name === "source_relative_path")) {
    db.exec("ALTER TABLE wechat_publish_jobs ADD COLUMN source_relative_path TEXT");
  }
  if (!publishJobColumns.some((column) => column.name === "status_source")) {
    db.exec("ALTER TABLE wechat_publish_jobs ADD COLUMN status_source TEXT NOT NULL DEFAULT 'system'");
  }
  if (!publishJobColumns.some((column) => column.name === "status_note")) {
    db.exec("ALTER TABLE wechat_publish_jobs ADD COLUMN status_note TEXT");
  }
  if (!publishJobColumns.some((column) => column.name === "declare_original")) {
    db.exec("ALTER TABLE wechat_publish_jobs ADD COLUMN declare_original INTEGER NOT NULL DEFAULT 0");
  }
  if (!publishJobColumns.some((column) => column.name === "enable_reward")) {
    db.exec("ALTER TABLE wechat_publish_jobs ADD COLUMN enable_reward INTEGER NOT NULL DEFAULT 0");
  }
  if (!publishJobColumns.some((column) => column.name === "is_ai_generated")) {
    db.exec("ALTER TABLE wechat_publish_jobs ADD COLUMN is_ai_generated INTEGER NOT NULL DEFAULT 0");
  }
  if (!publishJobColumns.some((column) => column.name === "collection_name")) {
    db.exec("ALTER TABLE wechat_publish_jobs ADD COLUMN collection_name TEXT NOT NULL DEFAULT ''");
  }

  const channelDraftColumns = db.prepare("PRAGMA table_info(channel_drafts)").all() as Array<{ name: string }>;
  if (!channelDraftColumns.some((column) => column.name === "generation_mode")) {
    db.exec("ALTER TABLE channel_drafts ADD COLUMN generation_mode TEXT NOT NULL DEFAULT 'rewrite'");
  }
  if (!channelDraftColumns.some((column) => column.name === "author")) {
    db.exec("ALTER TABLE channel_drafts ADD COLUMN author TEXT NOT NULL DEFAULT ''");
  }
  if (!channelDraftColumns.some((column) => column.name === "digest")) {
    db.exec("ALTER TABLE channel_drafts ADD COLUMN digest TEXT NOT NULL DEFAULT ''");
  }
  if (!channelDraftColumns.some((column) => column.name === "cover_source")) {
    db.exec("ALTER TABLE channel_drafts ADD COLUMN cover_source TEXT NOT NULL DEFAULT ''");
  }
  if (!channelDraftColumns.some((column) => column.name === "suggested_category_id")) {
    db.exec("ALTER TABLE channel_drafts ADD COLUMN suggested_category_id TEXT NOT NULL DEFAULT ''");
  }
  if (!channelDraftColumns.some((column) => column.name === "suggested_tag_ids")) {
    db.exec("ALTER TABLE channel_drafts ADD COLUMN suggested_tag_ids TEXT NOT NULL DEFAULT '[]'");
  }

  // 迁移：给老库的 fiftyone_cto_publish_jobs 补 4 列发布参数。这 4 列之前根本
  // 不存在，导致之前发布的 pid / cate_id / tags / blog_type 全没存盘，重启 dev
  // 后 cache 失效、再次进入渠道稿要重新选。新库直接由 CREATE TABLE IF NOT EXISTS 拿到。
  const fiftyoneCtoJobColumns = db.prepare("PRAGMA table_info(fiftyone_cto_publish_jobs)").all() as Array<{ name: string }>;
  if (!fiftyoneCtoJobColumns.some((column) => column.name === "pid")) {
    db.exec("ALTER TABLE fiftyone_cto_publish_jobs ADD COLUMN pid TEXT");
  }
  if (!fiftyoneCtoJobColumns.some((column) => column.name === "cate_id")) {
    db.exec("ALTER TABLE fiftyone_cto_publish_jobs ADD COLUMN cate_id TEXT");
  }
  if (!fiftyoneCtoJobColumns.some((column) => column.name === "tags")) {
    db.exec("ALTER TABLE fiftyone_cto_publish_jobs ADD COLUMN tags TEXT");
  }
  if (!fiftyoneCtoJobColumns.some((column) => column.name === "blog_type")) {
    db.exec("ALTER TABLE fiftyone_cto_publish_jobs ADD COLUMN blog_type TEXT");
  }

  // 迁移：放宽 csdn_publish_jobs.status 的 CHECK 约束，容纳 needs_user / failed。
  // 早期版本的约束缺少这两个状态，会导致填充失败回写与人工校正失败。幂等：仅在
  // 现有表的 CHECK 尚未包含 needs_user 时重建，保留任务与事件数据。
  const jobTableSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='csdn_publish_jobs'").get() as { sql: string } | undefined;
  if (jobTableSql && !/needs_user/.test(jobTableSql.sql)) {
    db.transaction(() => {
      db.exec(`CREATE TABLE csdn_publish_jobs_new (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id),
        account_id TEXT NOT NULL REFERENCES media_accounts(id),
        channel_draft_id TEXT NOT NULL REFERENCES channel_drafts(id),
        rendered_package_hash TEXT NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL CHECK(status IN (
          'queued', 'needs_login', 'filling', 'ready_for_final_confirmation',
          'submitting', 'published', 'needs_manual_reconciliation',
          'needs_user', 'failed_before_submit', 'failed', 'cancelled'
        )),
        remote_url TEXT,
        remote_content_id TEXT,
        status_note TEXT,
        error_message TEXT,
        status_source TEXT NOT NULL DEFAULT 'system',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`);
      // 旧表没有 status_source 列（该列随本次迁移一同引入），因此这里用字面量
      // 'system' 填充，不能从旧表 SELECT，否则会触发 "no such column: status_source"。
      db.exec(`INSERT INTO csdn_publish_jobs_new (id, workspace_id, account_id, channel_draft_id, rendered_package_hash, idempotency_key, status, remote_url, remote_content_id, status_note, error_message, status_source, created_at, updated_at)
        SELECT id, workspace_id, account_id, channel_draft_id, rendered_package_hash, idempotency_key, status, remote_url, remote_content_id, status_note, error_message, 'system', created_at, updated_at FROM csdn_publish_jobs`);
      db.exec(`CREATE TABLE csdn_publish_job_events_backup AS SELECT * FROM csdn_publish_job_events`);
      db.exec(`DROP TABLE csdn_publish_job_events`);
      db.exec(`DROP TABLE csdn_publish_jobs`);
      db.exec(`ALTER TABLE csdn_publish_jobs_new RENAME TO csdn_publish_jobs`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_csdn_publish_jobs_account_updated ON csdn_publish_jobs(account_id, updated_at DESC)`);
      db.exec(`CREATE TABLE csdn_publish_job_events (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL REFERENCES csdn_publish_jobs(id) ON DELETE CASCADE,
        previous_status TEXT NOT NULL,
        new_status TEXT NOT NULL,
        source TEXT NOT NULL,
        reason TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`);
      db.exec(`INSERT INTO csdn_publish_job_events SELECT * FROM csdn_publish_job_events_backup`);
      db.exec(`DROP TABLE csdn_publish_job_events_backup`);
    })();
  }

  // 迁移：允许博客园发布任务先以 queued 持久化，再由主进程运行器开始创建远端草稿。
  // SQLite 不能直接修改 CHECK 约束，因此重建表并保留现有任务与事件。
  const cnblogsJobTableSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='cnblogs_publish_jobs'").get() as { sql: string } | undefined;
  if (cnblogsJobTableSql && !/\bqueued\b/.test(cnblogsJobTableSql.sql)) {
    db.transaction(() => {
      db.exec(`CREATE TABLE cnblogs_publish_jobs_new (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id),
        account_id TEXT NOT NULL REFERENCES media_accounts(id),
        channel_draft_id TEXT NOT NULL REFERENCES channel_drafts(id),
        rendered_package_hash TEXT NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL CHECK (status IN (
          'queued', 'draft_creating', 'draft_created', 'confirming',
          'published', 'failed', 'needs_manual_reconciliation', 'cancelled',
          'needs_credentials'
        )),
        remote_url TEXT,
        remote_content_id TEXT,
        status_note TEXT,
        error_message TEXT,
        status_source TEXT NOT NULL DEFAULT 'system' CHECK (status_source IN ('system', 'manual')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`);
      db.exec(`INSERT INTO cnblogs_publish_jobs_new
        (id, workspace_id, account_id, channel_draft_id, rendered_package_hash, idempotency_key,
         status, remote_url, remote_content_id, status_note, error_message, status_source, created_at, updated_at)
        SELECT id, workspace_id, account_id, channel_draft_id, rendered_package_hash, idempotency_key,
          status, remote_url, remote_content_id, status_note, error_message, status_source, created_at, updated_at
        FROM cnblogs_publish_jobs`);
      db.exec(`CREATE TABLE cnblogs_publish_job_events_backup AS SELECT * FROM cnblogs_publish_job_events`);
      db.exec(`DROP TABLE cnblogs_publish_job_events`);
      db.exec(`DROP TABLE cnblogs_publish_jobs`);
      db.exec(`ALTER TABLE cnblogs_publish_jobs_new RENAME TO cnblogs_publish_jobs`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_cnblogs_publish_jobs_account_updated ON cnblogs_publish_jobs(account_id, updated_at DESC)`);
      db.exec(`CREATE TABLE cnblogs_publish_job_events (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL REFERENCES cnblogs_publish_jobs(id) ON DELETE CASCADE,
        previous_status TEXT,
        new_status TEXT NOT NULL,
        source TEXT NOT NULL,
        reason TEXT,
        created_at TEXT NOT NULL
      )`);
      db.exec(`INSERT INTO cnblogs_publish_job_events SELECT * FROM cnblogs_publish_job_events_backup`);
      db.exec(`DROP TABLE cnblogs_publish_job_events_backup`);
    })();
  }

  // 迁移：让掘金和 51CTO 发布任务也能先持久化 queued，再由共享任务运行器执行。
  // SQLite 不能直接修改 CHECK 约束，因此分别重建平台表并保留任务与事件。
  const juejinJobTableSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='juejin_publish_jobs'").get() as { sql: string } | undefined;
  if (juejinJobTableSql && !/\bqueued\b/.test(juejinJobTableSql.sql)) {
    db.transaction(() => {
      db.exec(`CREATE TABLE juejin_publish_jobs_new (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id),
        account_id TEXT NOT NULL REFERENCES media_accounts(id),
        channel_draft_id TEXT NOT NULL REFERENCES channel_drafts(id),
        rendered_package_hash TEXT NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL CHECK (status IN (
          'queued', 'draft_creating', 'draft_created', 'confirming',
          'published', 'failed', 'needs_manual_reconciliation', 'cancelled',
          'needs_credentials'
        )),
        remote_url TEXT,
        remote_content_id TEXT,
        status_note TEXT,
        error_message TEXT,
        status_source TEXT NOT NULL DEFAULT 'system' CHECK (status_source IN ('system', 'manual')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`);
      db.exec(`INSERT INTO juejin_publish_jobs_new
        (id, workspace_id, account_id, channel_draft_id, rendered_package_hash, idempotency_key,
         status, remote_url, remote_content_id, status_note, error_message, status_source, created_at, updated_at)
        SELECT id, workspace_id, account_id, channel_draft_id, rendered_package_hash, idempotency_key,
          status, remote_url, remote_content_id, status_note, error_message, status_source, created_at, updated_at
        FROM juejin_publish_jobs`);
      db.exec(`CREATE TABLE juejin_publish_job_events_backup AS SELECT * FROM juejin_publish_job_events`);
      db.exec(`DROP TABLE juejin_publish_job_events`);
      db.exec(`DROP TABLE juejin_publish_jobs`);
      db.exec(`ALTER TABLE juejin_publish_jobs_new RENAME TO juejin_publish_jobs`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_juejin_publish_jobs_account_updated ON juejin_publish_jobs(account_id, updated_at DESC)`);
      db.exec(`CREATE TABLE juejin_publish_job_events (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL REFERENCES juejin_publish_jobs(id) ON DELETE CASCADE,
        previous_status TEXT,
        new_status TEXT NOT NULL,
        source TEXT NOT NULL,
        reason TEXT,
        created_at TEXT NOT NULL
      )`);
      db.exec(`INSERT INTO juejin_publish_job_events SELECT * FROM juejin_publish_job_events_backup`);
      db.exec(`DROP TABLE juejin_publish_job_events_backup`);
    })();
  }

  const fiftyoneCtoJobTableSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='fiftyone_cto_publish_jobs'").get() as { sql: string } | undefined;
  if (fiftyoneCtoJobTableSql && !/\bqueued\b/.test(fiftyoneCtoJobTableSql.sql)) {
    db.transaction(() => {
      db.exec(`CREATE TABLE fiftyone_cto_publish_jobs_new (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id),
        account_id TEXT NOT NULL REFERENCES media_accounts(id),
        channel_draft_id TEXT NOT NULL REFERENCES channel_drafts(id),
        rendered_package_hash TEXT NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL CHECK (status IN (
          'queued', 'draft_creating', 'draft_created', 'confirming',
          'published', 'failed', 'needs_manual_reconciliation', 'cancelled',
          'needs_credentials'
        )),
        remote_url TEXT,
        remote_content_id TEXT,
        status_note TEXT,
        error_message TEXT,
        status_source TEXT NOT NULL DEFAULT 'system' CHECK (status_source IN ('system', 'manual')),
        pid TEXT,
        cate_id TEXT,
        tags TEXT,
        blog_type TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`);
      db.exec(`INSERT INTO fiftyone_cto_publish_jobs_new
        (id, workspace_id, account_id, channel_draft_id, rendered_package_hash, idempotency_key,
         status, remote_url, remote_content_id, status_note, error_message, status_source,
         pid, cate_id, tags, blog_type, created_at, updated_at)
        SELECT id, workspace_id, account_id, channel_draft_id, rendered_package_hash, idempotency_key,
          status, remote_url, remote_content_id, status_note, error_message, status_source,
          pid, cate_id, tags, blog_type, created_at, updated_at
        FROM fiftyone_cto_publish_jobs`);
      db.exec(`CREATE TABLE fiftyone_cto_publish_job_events_backup AS SELECT * FROM fiftyone_cto_publish_job_events`);
      db.exec(`DROP TABLE fiftyone_cto_publish_job_events`);
      db.exec(`DROP TABLE fiftyone_cto_publish_jobs`);
      db.exec(`ALTER TABLE fiftyone_cto_publish_jobs_new RENAME TO fiftyone_cto_publish_jobs`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_fiftyone_cto_publish_jobs_account_updated ON fiftyone_cto_publish_jobs(account_id, updated_at DESC)`);
      db.exec(`CREATE TABLE fiftyone_cto_publish_job_events (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL REFERENCES fiftyone_cto_publish_jobs(id) ON DELETE CASCADE,
        previous_status TEXT,
        new_status TEXT NOT NULL,
        source TEXT NOT NULL,
        reason TEXT,
        created_at TEXT NOT NULL
      )`);
      db.exec(`INSERT INTO fiftyone_cto_publish_job_events SELECT * FROM fiftyone_cto_publish_job_events_backup`);
      db.exec(`DROP TABLE fiftyone_cto_publish_job_events_backup`);
    })();
  }

  migrateArticlePracticeTasks(db);
  migrateArticlePracticeProjectDirectory(db);
  migrateArticlePracticeLegacyExecutions(db);
  migrateArticlePracticeGapFlag(db);
  migrateArticlePracticeIndependentEdits(db);
  migrateAccountStyleSamples(db);
  migrateAccountStyleProfiles(db);
  migrateContentGenerationReviews(db);
  migrateContentGenerationReviewRepairRounds(db);
  migrateArticleDraftRuns(db);
  migrateContentBriefDepthPreference(db);
  migrateArticleResearchLinks(db);
  migrateArticleDraftCandidates(db);
  db.prepare("INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)")
    .run(LEGACY_SCHEMA_RECONCILIATION_MIGRATION_VERSION, new Date().toISOString());
  })();
}

function assertSupportedSchemaVersion(db: Database.Database): void {
  const table = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'").get();
  if (!table) return;
  const row = db.prepare("SELECT MAX(version) AS version FROM schema_migrations").get() as { version: number | null };
  if (row.version !== null && row.version > LATEST_SCHEMA_MIGRATION_VERSION) {
    throw new Error(`数据库版本 ${row.version} 比当前程序支持的版本更新。请使用新版文渡，或从升级前备份恢复；当前程序不会写入该数据库。`);
  }
}

function hasAppliedMigration(db: Database.Database, version: number): boolean {
  const table = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'").get();
  if (!table) return false;
  return Boolean(db.prepare("SELECT 1 FROM schema_migrations WHERE version = ?").get(version));
}

function needsSchemaUpgrade(db: Database.Database): boolean {
  for (let version = 1; version <= LATEST_SCHEMA_MIGRATION_VERSION; version += 1) {
    if (!hasAppliedMigration(db, version)) return true;
  }
  // Migration ledgers can outlive a partially packaged development build.
  // Validate the column used on normal brief reads even when the ledger says
  // the latest migration was applied, and back up before repairing it.
  const tableExists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'content_briefs'").get();
  if (!tableExists) return true;
  const columns = db.prepare("PRAGMA table_info(content_briefs)").all() as Array<{ name: string }>;
  return !columns.some((column) => column.name === "draft_depth_preference");
}
