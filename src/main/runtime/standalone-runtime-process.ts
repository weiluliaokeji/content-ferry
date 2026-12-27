import path from "node:path";
import { startContentFerryRuntime } from "./start-runtime";
import { inspectRuntimeDatabaseUpgrade } from "./runtime-database-owner";
import type { StartRuntimeOptions } from "./start-runtime";

type RuntimeDatabase = Parameters<NonNullable<StartRuntimeOptions["startAdditionalServices"]>>[0];
type RuntimeCore = Parameters<NonNullable<StartRuntimeOptions["startAdditionalServices"]>>[1];

/** Dedicated process entrypoint used by Harness and Electron launchers. */
async function main(): Promise<void> {
  const dataDirectory = process.env.CONTENTFERRY_RUNTIME_DATA_DIRECTORY?.trim();
  if (!dataDirectory) throw new Error("缺少文渡运行时数据目录环境变量。");
  const portValue = process.env.CONTENTFERRY_RUNTIME_PORT?.trim();
  const port = portValue ? Number(portValue) : 4318;
  if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new Error("文渡运行时监听端口配置无效。");
  const runtime = await startContentFerryRuntime({
    dataDirectory: path.resolve(dataDirectory),
    runtimeVersion: process.env.CONTENTFERRY_RUNTIME_VERSION?.trim() || "0.4.0",
    port,
    allowSchemaUpgrade: process.env.CONTENTFERRY_ALLOW_SCHEMA_UPGRADE === "1",
    ...(process.env.CONTENTFERRY_ENABLE_LEGACY_API === "1" ? {
      startAdditionalServices: async (database: RuntimeDatabase, core: RuntimeCore) => {
        // Keep the electron-only compatibility server out of the Harness runtime dependency graph.
        const legacyApiModule = (module as NodeModule).require("./runtime-process-legacy-api") as {
          startRuntimeProcessLegacyApi(database: RuntimeDatabase, dataDirectory: string, settingsPath?: string, credentialMigration?: RuntimeCore["credentialMigration"], publishingServices?: RuntimeCore["publishingServices"], modelProvider?: RuntimeCore["modelProvider"]): Promise<() => Promise<void>>;
        };
        return legacyApiModule.startRuntimeProcessLegacyApi(
          database,
          path.resolve(dataDirectory),
          process.env.CONTENTFERRY_RUNTIME_SETTINGS_PATH?.trim() || path.join(path.resolve(dataDirectory), "app-settings.json"),
          core.credentialMigration,
          core.publishingServices,
          core.modelProvider
        );
      }
    } : {})
  });
  console.info(JSON.stringify({ event: "runtime-ready", instanceId: runtime.instanceId, databaseSchemaVersion: runtime.databaseSchemaVersion }));
  let closing: Promise<void> | undefined;
  const close = () => {
    if (!closing) closing = runtime.close().finally(() => { process.exitCode = 0; });
    return closing;
  };
  process.once("SIGINT", () => { void close(); });
  process.once("SIGTERM", () => { void close(); });
  if (process.env.CONTENTFERRY_DEV_RUNTIME === "1") {
    // The pipe also closes on a watcher restart or an abrupt desktop exit.
    // The parent may already have gone away while the database was opening.
    const disconnected = () => {
      void close().then(() => process.exit(0), () => {
        console.error(JSON.stringify({ event: "dev-runtime-close-failed" }));
        process.exit(1);
      });
    };
    if (process.connected) process.once("disconnect", disconnected);
    else disconnected();
  }
  process.once("uncaughtException", (error) => {
    console.error(JSON.stringify({ event: "runtime-uncaught-exception", errorName: error.name, message: error.message }));
    void close().finally(() => { process.exitCode = 1; });
  });
  process.once("unhandledRejection", (reason) => {
    console.error(JSON.stringify({ event: "runtime-unhandled-rejection", errorName: reason instanceof Error ? reason.name : "unknown" }));
    void close().finally(() => { process.exitCode = 1; });
  });
}

if (process.argv.includes("--inspect-database-upgrade")) {
  const dataDirectory = process.env.CONTENTFERRY_RUNTIME_DATA_DIRECTORY?.trim();
  if (!dataDirectory) {
    console.error("缺少文渡运行时数据目录环境变量。");
    process.exitCode = 1;
  } else {
    try {
      console.log(JSON.stringify(inspectRuntimeDatabaseUpgrade(path.resolve(dataDirectory))));
    } catch (error) {
      console.error(error instanceof Error ? error.message : "无法只读检查文渡数据库迁移状态。");
      process.exitCode = 1;
    }
  }
} else {
  void main().catch((error: unknown) => {
    console.error(JSON.stringify({ event: "runtime-start-failed", errorName: error instanceof Error ? error.name : "unknown", message: error instanceof Error ? error.message : "运行时启动失败。" }));
    process.exitCode = 1;
  });
}
