import { inspectDatabaseUpgrade, openDatabase, type AppDatabase, type DatabaseUpgradePreview } from "../db/database";
import { acquireRuntimeOwnershipLock } from "./runtime-ownership-lock";

export interface RuntimeDatabaseOwner {
  readonly database: AppDatabase;
  readonly instanceId: string;
  close(): void;
}

export class RuntimeDatabaseUpgradeRequiredError extends Error {
  constructor(readonly preview: DatabaseUpgradePreview) {
    super(`现有文渡数据库需要从 schema v${preview.currentSchemaVersion} 升级到 v${preview.targetSchemaVersion}。确认升级前不会修改原数据库。`);
    this.name = "RuntimeDatabaseUpgradeRequiredError";
  }
}

/** Read-only migration preview coordinated by the same per-data-directory owner lock. */
export function inspectRuntimeDatabaseUpgrade(dataDirectory: string): DatabaseUpgradePreview {
  const lock = acquireRuntimeOwnershipLock(dataDirectory);
  try {
    return inspectDatabaseUpgrade(dataDirectory);
  } finally {
    lock.release();
  }
}

/** The only production entry point that acquires ownership and opens/migrates a data directory database. */
export function openRuntimeDatabaseOwner(
  dataDirectory: string,
  options: { allowSchemaUpgrade?: boolean } = {}
): RuntimeDatabaseOwner {
  const lock = acquireRuntimeOwnershipLock(dataDirectory);
  let database: AppDatabase;
  try {
    const preview = inspectDatabaseUpgrade(dataDirectory);
    if (preview.unsupportedFutureSchema) {
      throw new Error(`数据库版本 ${preview.currentSchemaVersion} 比当前程序支持的版本更新；当前程序不会写入该数据库。`);
    }
    if (preview.requiresUpgrade && options.allowSchemaUpgrade !== true) {
      throw new RuntimeDatabaseUpgradeRequiredError(preview);
    }
    database = openDatabase(dataDirectory);
  } catch (error) {
    lock.release();
    throw error;
  }

  let closed = false;
  return {
    database,
    instanceId: lock.instanceId,
    close() {
      if (closed) return;
      closed = true;
      try {
        database.close();
      } finally {
        lock.release();
      }
    }
  };
}
