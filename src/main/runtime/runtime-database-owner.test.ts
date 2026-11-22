import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "../db/database";
import { inspectRuntimeDatabaseUpgrade, openRuntimeDatabaseOwner, RuntimeDatabaseUpgradeRequiredError } from "./runtime-database-owner";

describe("runtime database migration consent", () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
  });

  it("previews a new data directory without creating the business database", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "contentferry-db-preview-empty-"));
    roots.push(root);
    const dataDirectory = path.join(root, "data");

    const preview = inspectRuntimeDatabaseUpgrade(dataDirectory);

    expect(preview).toMatchObject({ databaseExists: false, currentSchemaVersion: 0, requiresUpgrade: false, unsupportedFutureSchema: false });
    expect(fs.existsSync(path.join(dataDirectory, "contentferry.db"))).toBe(false);
  });

  it("requires explicit consent before an existing database is migrated", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "contentferry-db-preview-existing-"));
    roots.push(root);
    const dataDirectory = path.join(root, "data");
    const database = openDatabase(dataDirectory);
    database.connection.prepare("DELETE FROM schema_migrations WHERE version = 14").run();
    database.close();

    const preview = inspectRuntimeDatabaseUpgrade(dataDirectory);
    expect(preview).toMatchObject({ databaseExists: true, currentSchemaVersion: 13, targetSchemaVersion: 14, requiresUpgrade: true });
    expect(() => openRuntimeDatabaseOwner(dataDirectory)).toThrow(RuntimeDatabaseUpgradeRequiredError);
    expect(inspectRuntimeDatabaseUpgrade(dataDirectory).currentSchemaVersion).toBe(13);
    expect(fs.existsSync(path.join(dataDirectory, "backups"))).toBe(false);

    const approvedOwner = openRuntimeDatabaseOwner(dataDirectory, { allowSchemaUpgrade: true });
    expect(approvedOwner.database.connection.prepare("SELECT MAX(version) AS version FROM schema_migrations").get()).toEqual({ version: 14 });
    approvedOwner.close();
    expect(fs.readdirSync(path.join(dataDirectory, "backups")).some((file) => file.endsWith(".db"))).toBe(true);
  });

  it("reads committed WAL schema state without applying it or creating an upgrade backup", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "contentferry-db-preview-wal-"));
    roots.push(root);
    const dataDirectory = path.join(root, "data");
    const database = openDatabase(dataDirectory);
    database.connection.prepare("DELETE FROM schema_migrations WHERE version = 14").run();
    expect(fs.existsSync(path.join(dataDirectory, "contentferry.db-wal"))).toBe(true);

    const preview = inspectRuntimeDatabaseUpgrade(dataDirectory);

    expect(preview).toMatchObject({ currentSchemaVersion: 13, targetSchemaVersion: 14, requiresUpgrade: true });
    expect(database.connection.prepare("SELECT MAX(version) AS version FROM schema_migrations").get()).toEqual({ version: 13 });
    expect(fs.existsSync(path.join(dataDirectory, "backups"))).toBe(false);
    database.close();
  });

  it("does not mutate a future schema during its compatibility preview", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "contentferry-db-preview-future-"));
    roots.push(root);
    const dataDirectory = path.join(root, "data");
    const database = openDatabase(dataDirectory);
    database.connection.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (999, ?)").run(new Date().toISOString());
    database.close();

    const preview = inspectRuntimeDatabaseUpgrade(dataDirectory);
    expect(preview).toMatchObject({ databaseExists: true, currentSchemaVersion: 999, requiresUpgrade: false, unsupportedFutureSchema: true });
    expect(inspectRuntimeDatabaseUpgrade(dataDirectory).currentSchemaVersion).toBe(999);
  });
});
