import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import Database from "better-sqlite3";

export interface RuntimeOwnershipLock {
  readonly instanceId: string;
  release(): void;
}

export class RuntimeAlreadyOwnsWorkspaceError extends Error {
  constructor() {
    super("该文渡工作区已有运行时持有独占访问权。请连接到现有运行时，或先正常关闭它再重试。");
    this.name = "RuntimeAlreadyOwnsWorkspaceError";
  }
}

/**
 * Keep an exclusive SQLite transaction open for the runtime lifetime. SQLite
 * releases it after a crash, avoiding stale PID-file reclamation races.
 */
export function acquireRuntimeOwnershipLock(dataDirectory: string): RuntimeOwnershipLock {
  fs.mkdirSync(dataDirectory, { recursive: true });
  const lockDatabase = new Database(path.join(dataDirectory, "runtime-owner.sqlite"), { timeout: 0 });
  const instanceId = randomUUID();
  try {
    lockDatabase.exec("BEGIN EXCLUSIVE");
    lockDatabase.pragma("user_version = 1");
  } catch (error) {
    lockDatabase.close();
    const code = error && typeof error === "object" && "code" in error
      ? (error as { code?: unknown }).code
      : undefined;
    if (code === "SQLITE_BUSY" || code === "SQLITE_LOCKED") {
      throw new RuntimeAlreadyOwnsWorkspaceError();
    }
    throw error;
  }

  let released = false;
  return {
    instanceId,
    release() {
      if (released) return;
      released = true;
      try {
        lockDatabase.exec("ROLLBACK");
      } finally {
        lockDatabase.close();
      }
    }
  };
}
