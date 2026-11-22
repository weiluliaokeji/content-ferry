import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { RuntimeAlreadyOwnsWorkspaceError } from "./runtime-ownership-lock";
import { connectRuntimeClient, connectToDiscoveredRuntime, startContentFerryRuntime } from "./start-runtime";
import type { BrowserSessionDriver } from "./browser-session-manager";
import { openDatabase } from "../db/database";
import { AccountRepository } from "../accounts/account-repository";
import { readRuntimeInstanceDescriptor } from "./runtime-instance-descriptor";

describe("standalone local runtime", () => {
  const roots: string[] = [];
  const protectBootstrapSecret = (secret: string) => Buffer.from(secret, "utf8");
  const unprotectBootstrapSecret = (cipherText: Buffer) => cipherText.toString("utf8");
  afterEach(() => {
    for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
  });

  it("starts on loopback, authenticates a workspace client, and releases ownership on shutdown", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "contentferry-runtime-start-"));
    roots.push(root);
    const dataDirectory = path.join(root, "data");
    const runtime = await startContentFerryRuntime({ dataDirectory, runtimeVersion: "0.4.0", port: 0, protectBootstrapSecret });
    let previousSessionToken = "";
    const previousInstanceId = runtime.instanceId;
    try {
      expect(runtime.baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/u);
      expect(readRuntimeInstanceDescriptor(dataDirectory)).toMatchObject({
        instanceId: runtime.instanceId,
        baseUrl: runtime.baseUrl,
        protocolVersion: 1,
        protectedBootstrapSecret: expect.any(String)
      });
      await expect(startContentFerryRuntime({ dataDirectory, runtimeVersion: "0.4.0", port: 0 }))
        .rejects.toBeInstanceOf(RuntimeAlreadyOwnsWorkspaceError);

      const clientId = "harness-test-client";
      const bootstrapCredential = runtime.issueBootstrapCredential(clientId);
      const client = await connectRuntimeClient(runtime.baseUrl, {
        client: { id: clientId, kind: "deepseek-harness-plugin", version: "0.1.0", protocol: { minimum: 1, maximum: 1 } },
        workspaceId: "local-default",
        bootstrapCredential
      });
      previousSessionToken = client.handshake.sessionToken;
      expect(client.handshake.runtimeInstanceId).toBe(runtime.instanceId);
      expect(client.handshake.workspaceId).toBe("local-default");
      expect(client.handshake.capabilities).toContain("content:write");
      expect(client.handshake.capabilities).toContain("workspace:manage");
      expect(client.handshake.capabilities).not.toContain("research:read");
      expect(client.handshake.capabilities).not.toContain("research:run");
      await expect(client.request("GET", "/api/runtime/v1/projects/00000000-0000-4000-8000-000000000000/research/tasks"))
        .rejects.toMatchObject({ code: "capability_denied" });

      const electronClientId = "electron-test-client";
      const electronClient = await connectRuntimeClient(runtime.baseUrl, {
        client: { id: electronClientId, kind: "electron", version: "0.4.0", protocol: { minimum: 1, maximum: 1 } },
        workspaceId: "local-default",
        bootstrapCredential: runtime.issueBootstrapCredential(electronClientId)
      });
      expect(electronClient.handshake.capabilities).toContain("research:read");
      expect(electronClient.handshake.capabilities).toContain("research:run");

      const discoveredClient = await connectToDiscoveredRuntime(dataDirectory, {
        client: { id: "second-harness-client", kind: "deepseek-harness-plugin", version: "0.1.0", protocol: { minimum: 1, maximum: 1 } },
        workspaceId: "local-default"
      }, fetch, unprotectBootstrapSecret);
      expect(discoveredClient?.handshake.runtimeInstanceId).toBe(runtime.instanceId);
      expect(discoveredClient?.handshake.workspaceId).toBe("local-default");

      const health = await client.request<{ status: string; workspaceId: string; runtimeInstanceId: string }>("GET", "/api/runtime/v1/health");
      expect(health).toMatchObject({ status: "ok", workspaceId: "local-default", runtimeInstanceId: runtime.instanceId });
      const workspace = await client.request<{ id: string }>("GET", "/api/runtime/v1/workspace");
      expect(workspace.id).toBe("local-default");
      const contentRoot = path.join(root, "articles");
      fs.mkdirSync(contentRoot, { recursive: true });
      await client.request("PUT", "/api/runtime/v1/workspace/content-source", {
        rootPath: contentRoot,
        sourceType: "plain"
      });
      const configuredSource = await client.request<{ rootPath: string; sourceType: string }>("GET", "/api/runtime/v1/workspace/content-source");
      expect(configuredSource).toEqual({ rootPath: contentRoot, sourceType: "plain", pattern: expect.any(Object) });
      const createdArticle = await client.request<{ relativePath: string; markdown: string; version: string }>("POST", "/api/runtime/v1/articles", {
        title: "Harness 新文章",
        markdown: "# Harness 新文章\n\n首稿。"
      });
      expect(createdArticle.relativePath).toBe("Harness 新文章/index.md");
      expect(createdArticle.markdown).toContain("首稿。");
      const project = await client.request<{ sourceRelativePath: string; topic: string }>("POST", "/api/runtime/v1/projects", {
        topic: "Harness 新文章",
        sourceRelativePath: createdArticle.relativePath
      });
      expect(project).toMatchObject({ sourceRelativePath: createdArticle.relativePath, topic: "Harness 新文章" });
      await expect(client.request("GET", "https://example.com/api/runtime/v1/health")).rejects.toThrow(/只允许访问版本化/);
    } finally {
      await runtime.close();
    }
    expect(readRuntimeInstanceDescriptor(dataDirectory)).toBeUndefined();

    const restarted = await startContentFerryRuntime({ dataDirectory, runtimeVersion: "0.4.0", port: 0, protectBootstrapSecret });
    try {
      expect(restarted.instanceId).not.toBe(previousInstanceId);
      const staleSession = await fetch(`${restarted.baseUrl}/api/runtime/v1/health`, {
        headers: { authorization: `Bearer ${previousSessionToken}` }
      });
      expect(staleSession.status).toBe(401);

      const newClient = await connectRuntimeClient(restarted.baseUrl, {
        client: { id: "harness-test-client", kind: "deepseek-harness-plugin", version: "0.1.0", protocol: { minimum: 1, maximum: 1 } },
        workspaceId: "local-default",
        bootstrapCredential: restarted.issueBootstrapCredential("harness-test-client")
      });
      expect(newClient.handshake.runtimeInstanceId).toBe(restarted.instanceId);
      const workspace = await newClient.request<{ id: string }>("GET", "/api/runtime/v1/workspace");
      expect(workspace.id).toBe("local-default");
    } finally {
      await restarted.close();
    }
  });

  it("fails closed if the client tries to connect outside the IPv4 loopback origin", async () => {
    await expect(connectRuntimeClient("http://localhost:4318", {
      client: { id: "client", kind: "deepseek-harness-plugin", version: "0.1.0", protocol: { minimum: 1, maximum: 1 } },
      workspaceId: "local-default",
      bootstrapCredential: "a".repeat(43)
    })).rejects.toThrow(/127\.0\.0\.1/);
  });

  it("exposes account-scoped browser handoff only when the host supplies a driver", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "contentferry-runtime-browser-"));
    roots.push(root);
    const dataDirectory = path.join(root, "data");
    const setupDatabase = openDatabase(dataDirectory);
    const accounts = new AccountRepository(setupDatabase.connection);
    const workspace = accounts.getOrCreateDefaultWorkspace();
    const account = accounts.createAccount({ workspaceId: workspace.id, platform: "csdn", displayName: "测试账号" });
    const secondAccount = accounts.createAccount({ workspaceId: workspace.id, platform: "csdn", displayName: "账号二" });
    setupDatabase.close();
    const shown: string[] = [];
    const closed: string[] = [];
    const driver: BrowserSessionDriver = {
      async open(request) {
        return {
          async show() { shown.push(request.partitionKey); },
          async close() { closed.push(request.partitionKey); }
        };
      }
    };
    const runtime = await startContentFerryRuntime({
      dataDirectory,
      runtimeVersion: "0.4.0",
      port: 0,
      protectBootstrapSecret,
      browserSessionDriver: driver
    });
    try {
      const clientId = "harness-browser-client";
      const client = await connectRuntimeClient(runtime.baseUrl, {
        client: { id: clientId, kind: "deepseek-harness-plugin", version: "0.1.0", protocol: { minimum: 1, maximum: 1 } },
        workspaceId: "local-default",
        bootstrapCredential: runtime.issueBootstrapCredential(clientId)
      });
      expect(client.handshake.capabilities).toContain("browser-session:manage");
      const session = await client.request<{ id: string; phase: string; partitionKey: string }>("POST", "/api/runtime/v1/browser-sessions", {
        accountId: account.id,
        action: "login",
        url: "https://passport.csdn.net/"
      });
      expect(session).toMatchObject({ phase: "active", accountId: account.id });
      const otherAccount = await client.request<{ partitionKey: string }>("POST", "/api/runtime/v1/browser-sessions", {
        accountId: secondAccount.id,
        action: "login",
        url: "https://passport.csdn.net/"
      });
      expect(otherAccount.partitionKey).not.toBe(session.partitionKey);
      await expect(client.request("POST", `/api/runtime/v1/browser-sessions/${session.id}/take-control`, { accountId: secondAccount.id }))
        .rejects.toMatchObject({ code: "resource_not_found" });

      const handoff = await client.request<{ phase: string }>("POST", `/api/runtime/v1/browser-sessions/${session.id}/take-control`, { accountId: account.id });
      expect(handoff.phase).toBe("awaiting_user");
      const resumed = await client.request<{ phase: string }>("POST", `/api/runtime/v1/browser-sessions/${session.id}/resume`, { accountId: account.id });
      expect(resumed.phase).toBe("active");
      const cancelled = await client.request<{ phase: string }>("POST", `/api/runtime/v1/browser-sessions/${session.id}/cancel`, { accountId: account.id });
      expect(cancelled.phase).toBe("cancelled");
      expect(shown).toEqual([session.partitionKey]);
      expect(closed).toContain(session.partitionKey);
      await expect(client.request("POST", "/api/runtime/v1/browser-sessions", {
        accountId: account.id,
        action: "login",
        url: "http://127.0.0.1/"
      })).rejects.toMatchObject({ code: "validation_failed" });
    } finally {
      await runtime.close();
    }
    expect(closed).toHaveLength(2);
  });
});
