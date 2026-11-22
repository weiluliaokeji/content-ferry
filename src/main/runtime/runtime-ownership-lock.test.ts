import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { afterEach, describe, expect, it } from "vitest";
import {
  acquireRuntimeOwnershipLock,
  RuntimeAlreadyOwnsWorkspaceError
} from "./runtime-ownership-lock";

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe("runtime workspace ownership", () => {
  it("allows only one live runtime owner and releases ownership on close", () => {
    const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "contentferry-runtime-owner-"));
    temporaryDirectories.push(dataDirectory);

    const owner = acquireRuntimeOwnershipLock(dataDirectory);
    expect(owner.instanceId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(() => acquireRuntimeOwnershipLock(dataDirectory)).toThrow(RuntimeAlreadyOwnsWorkspaceError);

    owner.release();
    const nextOwner = acquireRuntimeOwnershipLock(dataDirectory);
    nextOwner.release();
  });

  it("makes release idempotent", () => {
    const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "contentferry-runtime-owner-"));
    temporaryDirectories.push(dataDirectory);
    const owner = acquireRuntimeOwnershipLock(dataDirectory);

    expect(() => {
      owner.release();
      owner.release();
    }).not.toThrow();
  });

  it("recovers ownership after the process holding SQLite exits abruptly", async () => {
    const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "contentferry-runtime-crash-"));
    temporaryDirectories.push(dataDirectory);
    const marker = path.join(dataDirectory, "owner-ready");
    const databasePath = path.join(dataDirectory, "runtime-owner.sqlite");
    const databaseModule = path.resolve("node_modules/better-sqlite3");
    const childScript = path.join(dataDirectory, "hold-lock.cjs");
    fs.writeFileSync(childScript, [
      `const Database = require(${JSON.stringify(databaseModule)});`,
      `const db = new Database(${JSON.stringify(databasePath)});`,
      "db.exec('BEGIN EXCLUSIVE');",
      `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ready');`,
      "setInterval(() => {}, 1000);"
    ].join("\n"), "utf8");
    const child = spawn(process.execPath, [childScript], {
      cwd: process.cwd(),
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let childOutput = "";
    child.stdout?.on("data", (chunk: Buffer) => { childOutput += chunk.toString("utf8"); });
    child.stderr?.on("data", (chunk: Buffer) => { childOutput += chunk.toString("utf8"); });
    const childClosed = once(child, "close");
    try {
      const deadline = Date.now() + 5_000;
      while (!fs.existsSync(marker) && Date.now() < deadline && child.exitCode === null) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      if (!fs.existsSync(marker)) {
        child.kill("SIGKILL");
        await childClosed;
        throw new Error(`模拟运行时进程未能取得数据库锁：${childOutput}`);
      }
      expect(() => acquireRuntimeOwnershipLock(dataDirectory)).toThrow(RuntimeAlreadyOwnsWorkspaceError);
      child.kill("SIGKILL");
      await childClosed;
      const recovered = acquireRuntimeOwnershipLock(dataDirectory);
      recovered.release();
    } finally {
      if (child.exitCode === null) {
        child.kill("SIGKILL");
        await childClosed;
      }
    }
  });
});
