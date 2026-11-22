import Fastify from "fastify";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RUNTIME_API_PREFIX, RUNTIME_HANDSHAKE_PATH } from "../../shared/runtime-contracts";
import { RuntimeSessionManager } from "./runtime-session-manager";
import { registerRuntimeContentRoutes, registerRuntimeRoutes } from "./runtime-routes";
import { openInMemoryDatabase } from "../db/database";
import { AccountRepository } from "../accounts/account-repository";
import { ContentProjectRepository } from "../content/content-project-repository";
import { ContentSourceService } from "../content/content-source-service";
import { ContentBriefRepository } from "../content/content-brief-repository";
import { ContentResearchRepository } from "../content/content-research-repository";
import { ContentOutlineRepository } from "../content/content-outline-repository";
import { createContentFerryCore } from "../core/contentferry-core";
import { buildResearchPlan } from "../content/research-plan";

describe("versioned runtime routes", () => {
  const servers: Array<ReturnType<typeof Fastify>> = [];
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => server.close()));
  });

  it("shares research task status and immutable run snapshots with workspace-scoped clients", async () => {
    const database = openInMemoryDatabase();
    const core = createContentFerryCore(database.connection);
    const workspace = core.accounts.getOrCreateDefaultWorkspace();
    const project = core.contentProjects.create({
      workspaceId: workspace.id,
      topic: "共享研究任务",
      sourceRelativePath: "posts/shared-research.md"
    });
    const foreignWorkspaceId = "workspace-foreign";
    database.connection.prepare("INSERT INTO workspaces (id, display_name, timezone, created_at) VALUES (?, ?, ?, ?)")
      .run(foreignWorkspaceId, "其他工作区", "Asia/Shanghai", new Date().toISOString());
    const foreignProject = core.contentProjects.create({
      workspaceId: foreignWorkspaceId,
      topic: "隔离研究任务",
      sourceRelativePath: "posts/foreign-research.md"
    });
    const siblingProject = core.contentProjects.create({
      workspaceId: workspace.id,
      topic: "同工作区其他项目",
      sourceRelativePath: "posts/sibling-research.md"
    });
    const task = core.researchTasks.create(project.id, "generate", { depth: "balanced" });
    core.contentResearch.beginPlan(project.id, buildResearchPlan({
      topic: "共享研究任务", objective: "验证共享状态", angle: "跨客户端一致", sourceNotes: "官方资料", depth: "balanced"
    }));
    const researchWithSensitiveProvenance = core.contentResearch.save(project.id, {
      planMarkdown: "本轮研究计划",
      sources: [{ title: "待审核实验观察", url: "https://example.com/observation", excerpt: "仅作为待核验材料", keyClaims: ["仅作为待核验材料"], sourceType: "public" }]
    });
    database.connection.prepare("UPDATE content_research_sources SET provenance_json = ? WHERE id = ?")
      .run(JSON.stringify({
        kind: "execution_observation",
        executionRunId: "execution-private-context",
        observationId: "observation-private-context",
        status: "pending",
        targetType: "host_trusted",
        runtime: "python",
        command: ["python", "private-script.py", "--token", "secret-value"],
        networkPolicy: "disabled",
        artifacts: [{ path: "C:\\Users\\private\\artifact.txt", sha256: "a".repeat(64) }]
      }), researchWithSensitiveProvenance.sources[0].id);
    const savedRun = core.researchRuns.record(project.id, task.id, "generate", core.contentResearch.get(project.id));
    const sessions = new RuntimeSessionManager({
      runtimeVersion: "0.4.0",
      runtimeInstanceId: "5e27ec8e-82ba-4efb-9bb8-90bbce37a226",
      databaseSchemaVersion: 14,
      workspaceExists: (id) => id === workspace.id,
      capabilitiesForClient: () => ["research:read", "research:run"]
    });
    const clientId = "research-history-client";
    const { sessionToken } = sessions.handshake({
      client: { id: clientId, kind: "electron", version: "0.4.0", protocol: { minimum: 1, maximum: 1 } },
      workspaceId: workspace.id,
      bootstrapCredential: sessions.issueBootstrapCredential(clientId)
    });
    const server = Fastify({ logger: false });
    servers.push(server);
    registerRuntimeContentRoutes(server, sessions, core);
    const headers = { authorization: `Bearer ${sessionToken}` };

    const listedTasks = await server.inject({
      method: "GET", url: `${RUNTIME_API_PREFIX}/projects/${project.id}/research/tasks`, headers
    });
    const listedRuns = await server.inject({
      method: "GET", url: `${RUNTIME_API_PREFIX}/projects/${project.id}/research/runs`, headers
    });
    const foreignTasks = await server.inject({
      method: "GET", url: `${RUNTIME_API_PREFIX}/projects/${foreignProject.id}/research/tasks`, headers
    });
    const foreignRuns = await server.inject({
      method: "GET", url: `${RUNTIME_API_PREFIX}/projects/${foreignProject.id}/research/runs`, headers
    });
    const cancelled = await server.inject({
      method: "POST", url: `${RUNTIME_API_PREFIX}/projects/${project.id}/research/tasks/${task.id}/cancel`, headers
    });
    const pausedTask = core.researchTasks.create(project.id, "follow_up", { message: "暂停测试" });
    const paused = await server.inject({
      method: "POST", url: `${RUNTIME_API_PREFIX}/projects/${project.id}/research/tasks/${pausedTask.id}/pause`, headers
    });
    const archivedTask = core.researchTasks.create(project.id, "generate", { depth: "quick" });
    core.researchTasks.transition(archivedTask.id, "failed");
    const archived = await server.inject({
      method: "POST", url: `${RUNTIME_API_PREFIX}/projects/${project.id}/research/tasks/${archivedTask.id}/archive`, headers
    });
    const crossProjectTask = await server.inject({
      method: "POST", url: `${RUNTIME_API_PREFIX}/projects/${foreignProject.id}/research/tasks/${task.id}/cancel`, headers
    });
    const siblingTask = core.researchTasks.create(siblingProject.id, "generate", { depth: "quick" });
    const mismatchedTaskProject = await server.inject({
      method: "POST", url: `${RUNTIME_API_PREFIX}/projects/${project.id}/research/tasks/${siblingTask.id}/cancel`, headers
    });

    expect(listedTasks.statusCode).toBe(200);
    expect(listedTasks.json().items).toMatchObject([{ id: task.id, projectId: project.id, status: "queued" }]);
    expect(listedRuns.statusCode).toBe(200);
    expect(listedRuns.json().items).toMatchObject([{ id: savedRun.id, taskId: task.id, projectId: project.id }]);
    expect(listedRuns.json().items[0].research.sources[0]).not.toHaveProperty("provenance");
    expect(JSON.stringify(listedRuns.json())).not.toContain("secret-value");
    expect(JSON.stringify(listedRuns.json())).not.toContain("C:\\Users\\private");
    expect(foreignTasks.statusCode).toBe(404);
    expect(foreignRuns.statusCode).toBe(404);
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json()).toMatchObject({ id: task.id, status: "cancelled", cancelRequested: true });
    expect(paused.statusCode).toBe(200);
    expect(paused.json()).toMatchObject({ id: pausedTask.id, status: "paused" });
    expect(archived.statusCode).toBe(200);
    expect(archived.json()).toMatchObject({ id: archivedTask.id, status: "failed", archivedAt: expect.any(String) });
    expect(crossProjectTask.statusCode).toBe(404);
    expect(mismatchedTaskProject.statusCode).toBe(404);
    database.close();
  });

  it("previews a candidate article directory without connecting or changing workspace settings", async () => {
    const database = openInMemoryDatabase();
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "contentferry-runtime-preview-"));
    const candidateRoot = path.join(root, "existing-docs");
    const articlePath = path.join(candidateRoot, "posts", "existing-article", "index.md");
    fs.mkdirSync(path.dirname(articlePath), { recursive: true });
    fs.writeFileSync(articlePath, "---\ntitle: Existing article\n---\n\n# Existing article\n", "utf8");
    const workspace = new AccountRepository(database.connection).getOrCreateDefaultWorkspace();
    const contentSources = new ContentSourceService(database.connection);
    const sessions = new RuntimeSessionManager({
      runtimeVersion: "0.4.0",
      runtimeInstanceId: "5e27ec8e-82ba-4efb-9bb8-90bbce37a226",
      databaseSchemaVersion: 14,
      workspaceExists: (id) => id === workspace.id,
      capabilitiesForClient: () => ["workspace:read", "workspace:manage"]
    });
    const { sessionToken } = sessions.handshake({
      client: { id: "preview-client", kind: "deepseek-harness-plugin", version: "0.1.0", protocol: { minimum: 1, maximum: 1 } },
      workspaceId: workspace.id,
      bootstrapCredential: sessions.issueBootstrapCredential("preview-client")
    });
    const server = Fastify({ logger: false });
    servers.push(server);
    registerRuntimeContentRoutes(server, sessions, {
      accounts: new AccountRepository(database.connection),
      contentProjects: new ContentProjectRepository(database.connection),
      contentSources
    });

    try {
      const preview = await server.inject({
        method: "POST",
        url: `${RUNTIME_API_PREFIX}/workspace/content-source/preview-candidate`,
        headers: { authorization: `Bearer ${sessionToken}` },
        payload: { rootPath: candidateRoot, sourceType: "vitepress" }
      });
      expect(preview.statusCode).toBe(200);
      expect(preview.json()).toMatchObject({ articleCount: 1, items: [{ relativePath: "posts/existing-article/index.md", title: "Existing article" }] });
      expect(contentSources.getSourceConfig(workspace.id)).toBeNull();
      expect(fs.readFileSync(articlePath, "utf8")).toContain("# Existing article");
    } finally {
      database.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("requires a one-use handshake before exposing workspace-scoped session and health", async () => {
    const manager = new RuntimeSessionManager({
      runtimeVersion: "0.4.0",
      runtimeInstanceId: "5e27ec8e-82ba-4efb-9bb8-90bbce37a226",
      databaseSchemaVersion: 4,
      workspaceExists: (id) => id === "workspace-a",
      capabilitiesForClient: () => ["workspace:read", "content:read"]
    });
    const clientId = "test-client";
    const bootstrapCredential = manager.issueBootstrapCredential(clientId);
    const server = Fastify({ logger: false });
    servers.push(server);
    registerRuntimeRoutes(server, manager);

    const compatibility = await server.inject({
      method: "GET",
      url: `${RUNTIME_API_PREFIX}/compatibility?minimumProtocol=1&maximumProtocol=1&minimumSchema=1&maximumSchema=4`
    });
    expect(compatibility.json()).toMatchObject({ compatible: true, protocolCompatible: true, databaseSchemaCompatible: true });
    const unsupportedCompatibility = await server.inject({
      method: "GET",
      url: `${RUNTIME_API_PREFIX}/compatibility?minimumProtocol=2&maximumProtocol=2&minimumSchema=99&maximumSchema=100`
    });
    expect(unsupportedCompatibility.json()).toMatchObject({ compatible: false, protocolCompatible: false, databaseSchemaCompatible: false });

    const unauthorized = await server.inject({ method: "GET", url: `${RUNTIME_API_PREFIX}/session` });
    expect(unauthorized.statusCode).toBe(401);
    expect(unauthorized.json()).toMatchObject({ error: { code: "unauthorized", retryable: true } });

    const handshake = await server.inject({
      method: "POST",
      url: RUNTIME_HANDSHAKE_PATH,
      payload: {
        client: { id: clientId, kind: "deepseek-harness-plugin", version: "0.1.0", protocol: { minimum: 1, maximum: 1 } },
        workspaceId: "workspace-a",
        bootstrapCredential
      }
    });
    expect(handshake.statusCode).toBe(200);
    const { sessionToken } = handshake.json() as { sessionToken: string };

    const session = await server.inject({
      method: "GET",
      url: `${RUNTIME_API_PREFIX}/session`,
      headers: { authorization: `Bearer ${sessionToken}` }
    });
    expect(session.json()).toMatchObject({ clientId, workspaceId: "workspace-a", capabilities: ["workspace:read", "content:read"] });

    const health = await server.inject({
      method: "GET",
      url: `${RUNTIME_API_PREFIX}/health`,
      headers: { authorization: `Bearer ${sessionToken}` }
    });
    expect(health.json()).toMatchObject({ status: "ok", runtimeVersion: "0.4.0", databaseSchemaVersion: 4, workspaceId: "workspace-a" });
  });

  it("rejects malformed requests and does not accept reused bootstrap credentials", async () => {
    const manager = new RuntimeSessionManager({
      runtimeVersion: "0.4.0",
      runtimeInstanceId: "5e27ec8e-82ba-4efb-9bb8-90bbce37a226",
      databaseSchemaVersion: 4,
      workspaceExists: () => true
    });
    const server = Fastify({ logger: false });
    servers.push(server);
    registerRuntimeRoutes(server, manager);

    const invalid = await server.inject({ method: "POST", url: RUNTIME_HANDSHAKE_PATH, payload: { bootstrapCredential: "secret" } });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json()).toMatchObject({ error: { code: "validation_failed" } });

    const bootstrapCredential = manager.issueBootstrapCredential("client-a");
    const payload = {
      client: { id: "client-a", kind: "deepseek-harness-plugin", version: "0.1.0", protocol: { minimum: 1, maximum: 1 } },
      workspaceId: "workspace-a",
      bootstrapCredential
    };
    expect((await server.inject({ method: "POST", url: RUNTIME_HANDSHAKE_PATH, payload })).statusCode).toBe(200);
    const reused = await server.inject({ method: "POST", url: RUNTIME_HANDSHAKE_PATH, payload });
    expect(reused.statusCode).toBe(401);
    expect(reused.body).not.toContain(bootstrapCredential);
  });

  it("restricts legacy credential conversion to Electron and validates migration payloads", async () => {
    const sessions = new RuntimeSessionManager({
      runtimeVersion: "0.4.0",
      runtimeInstanceId: "5e27ec8e-82ba-4efb-9bb8-90bbce37a226",
      databaseSchemaVersion: 14,
      workspaceExists: () => true,
      capabilitiesForClient: () => ["accounts:manage"]
    });
    const authenticate = (clientId: string, kind: "electron" | "deepseek-harness-plugin") => sessions.handshake({
      client: { id: clientId, kind, version: "0.4.0", protocol: { minimum: 1, maximum: 1 } },
      workspaceId: "workspace-a",
      bootstrapCredential: sessions.issueBootstrapCredential(clientId)
    });
    const electron = authenticate("electron-client", "electron");
    const harness = authenticate("harness-client", "deepseek-harness-plugin");
    const listLegacyCiphertexts = vi.fn(() => [{
      secretId: "b359be91-21d5-4b89-ae5d-2efb9e154d22",
      encryptedValue: Buffer.from("old-ciphertext").toString("base64"),
      ciphertextSha256: "a".repeat(64),
      accountReferences: [],
      appReferences: []
    }]);
    const replaceLegacyCiphertexts = vi.fn(() => 1);
    const completeIfNoLegacyCiphertextsRemain = vi.fn(() => true);
    const server = Fastify({ logger: false });
    servers.push(server);
    registerRuntimeContentRoutes(server, sessions, {
      credentialMigration: { listLegacyCiphertexts, replaceLegacyCiphertexts, completeIfNoLegacyCiphertextsRemain } as never
    });

    const harnessRead = await server.inject({
      method: "GET", url: `${RUNTIME_API_PREFIX}/credentials/migration`,
      headers: { authorization: `Bearer ${harness.sessionToken}` }
    });
    expect(harnessRead.statusCode).toBe(403);
    expect(listLegacyCiphertexts).not.toHaveBeenCalled();

    const electronRead = await server.inject({
      method: "GET", url: `${RUNTIME_API_PREFIX}/credentials/migration`,
      headers: { authorization: `Bearer ${electron.sessionToken}` }
    });
    expect(electronRead.statusCode).toBe(200);
    expect(listLegacyCiphertexts).toHaveBeenCalledOnce();

    const migrationPayload = {
      credentials: [{
        secretId: "b359be91-21d5-4b89-ae5d-2efb9e154d22",
        expectedCiphertextSha256: "a".repeat(64),
        encryptedValue: Buffer.concat([Buffer.from("CFDPAPI\0v1\0"), Buffer.alloc(3100, 7)]).toString("base64")
      }]
    };
    const harnessWrite = await server.inject({
      method: "PUT", url: `${RUNTIME_API_PREFIX}/credentials/migration`, payload: migrationPayload,
      headers: { authorization: `Bearer ${harness.sessionToken}` }
    });
    expect(harnessWrite.statusCode).toBe(403);
    expect(replaceLegacyCiphertexts).not.toHaveBeenCalled();

    const invalidWrite = await server.inject({
      method: "PUT", url: `${RUNTIME_API_PREFIX}/credentials/migration`, payload: { credentials: [{ secretId: "bad" }] },
      headers: { authorization: `Bearer ${electron.sessionToken}` }
    });
    expect(invalidWrite.statusCode).toBe(400);
    expect(replaceLegacyCiphertexts).not.toHaveBeenCalled();

    const electronWrite = await server.inject({
      method: "PUT", url: `${RUNTIME_API_PREFIX}/credentials/migration`, payload: migrationPayload,
      headers: { authorization: `Bearer ${electron.sessionToken}` }
    });
    expect(electronWrite.statusCode).toBe(200);
    expect(replaceLegacyCiphertexts).toHaveBeenCalledWith([expect.objectContaining({
      secretId: migrationPayload.credentials[0].secretId,
      expectedCiphertextSha256: "a".repeat(64),
      encryptedValue: expect.any(Buffer)
    })]);

    const harnessComplete = await server.inject({
      method: "POST", url: `${RUNTIME_API_PREFIX}/credentials/migration/complete`,
      headers: { authorization: `Bearer ${harness.sessionToken}` }
    });
    expect(harnessComplete.statusCode).toBe(403);
    expect(completeIfNoLegacyCiphertextsRemain).not.toHaveBeenCalled();

    completeIfNoLegacyCiphertextsRemain.mockReturnValueOnce(false);
    const incomplete = await server.inject({
      method: "POST", url: `${RUNTIME_API_PREFIX}/credentials/migration/complete`,
      headers: { authorization: `Bearer ${electron.sessionToken}` }
    });
    expect(incomplete.statusCode).toBe(409);
    expect(incomplete.json()).toMatchObject({ error: { code: "state_conflict", retryable: true } });

    const completed = await server.inject({
      method: "POST", url: `${RUNTIME_API_PREFIX}/credentials/migration/complete`,
      headers: { authorization: `Bearer ${electron.sessionToken}` }
    });
    expect(completed.statusCode).toBe(200);
    expect(completed.json()).toEqual({ complete: true });
    expect(completeIfNoLegacyCiphertextsRemain).toHaveBeenCalledTimes(2);
  });

  it("binds content operations to the authenticated workspace and rejects stale article versions", async () => {
    const manager = new RuntimeSessionManager({
      runtimeVersion: "0.4.0",
      runtimeInstanceId: "5e27ec8e-82ba-4efb-9bb8-90bbce37a226",
      databaseSchemaVersion: 4,
      workspaceExists: (id) => id === "workspace-a" || id === "workspace-b",
      capabilitiesForClient: () => ["workspace:read", "content:read", "content:write", "accounts:manage"]
    });
    const credential = manager.issueBootstrapCredential("client-a");
    const { sessionToken } = manager.handshake({
      client: { id: "client-a", kind: "deepseek-harness-plugin", version: "0.1.0", protocol: { minimum: 1, maximum: 1 } },
      workspaceId: "workspace-a",
      bootstrapCredential: credential
    });
    const currentArticle = { markdown: "# current", frontMatter: "", relativePath: "posts/article.md" };
    const saveArticle = vi.fn((workspaceId: string, relativePath: string, markdown: string) => ({
      markdown,
      relativePath,
      workspaceId
    }));
    const setArchived = vi.fn((workspaceId: string, relativePath: string, archived: boolean) => ({
      markdown: "# current",
      frontMatter: `archived: ${archived}`,
      archived,
      relativePath,
      workspaceId
    }));
    const projectList = vi.fn((workspaceId: string) => [{ id: "project-a", workspaceId }]);
    const createArticle = vi.fn(() => ({ relativePath: "posts/new-article.md" }));
    const requireAccount = vi.fn(() => ({ id: "foreign-account", workspaceId: "workspace-b" }));
    const updateDisplayName = vi.fn();
    const updateExternalAccountId = vi.fn();
    const deleteAccount = vi.fn();
    const server = Fastify({ logger: false });
    servers.push(server);
    registerRuntimeRoutes(server, manager);
    registerRuntimeContentRoutes(server, manager, {
      accounts: {
        getWorkspaceById: (id) => id === "workspace-a" ? ({ id, displayName: "A", timezone: "UTC" }) : null,
        requireAccount,
        updateDisplayName,
        updateExternalAccountId,
        deleteAccount
      },
      contentProjects: {
        list: projectList,
        require: () => ({ id: "project-b", workspaceId: "workspace-b" }) as never,
        create: (input) => ({ id: "project-new", ...input }) as never
      },
      contentSources: {
        getArticle: () => currentArticle as never,
        saveArticle,
        createArticle,
        setArchived,
        previewDirectory: () => ({ rootPath: "", articleCount: 0, sitePageCount: 0, items: [], truncated: false, warnings: [] })
      }
    });
    const headers = { authorization: `Bearer ${sessionToken}` };

    const listed = await server.inject({ method: "GET", url: `${RUNTIME_API_PREFIX}/projects`, headers });
    expect(listed.json()).toMatchObject({ workspaceId: "workspace-a" });
    expect(projectList).toHaveBeenCalledWith("workspace-a");

    const crossWorkspaceProject = await server.inject({ method: "GET", url: `${RUNTIME_API_PREFIX}/projects/5e27ec8e-82ba-4efb-9bb8-90bbce37a226`, headers });
    expect(crossWorkspaceProject.statusCode).toBe(404);

    const switchedWorkspace = await server.inject({
      method: "POST",
      url: `${RUNTIME_API_PREFIX}/projects`,
      headers,
      payload: { workspaceId: "workspace-b", topic: "文章", sourceRelativePath: "posts/article.md" }
    });
    expect(switchedWorkspace.statusCode).toBe(400);

    const foreignTargetAccount = await server.inject({
      method: "POST",
      url: `${RUNTIME_API_PREFIX}/projects`,
      headers,
      payload: { topic: "文章", targetAccountId: "5e27ec8e-82ba-4efb-9bb8-90bbce37a226" }
    });
    expect(foreignTargetAccount.statusCode).toBe(404);
    expect(createArticle).not.toHaveBeenCalled();

    const foreignAccountUpdate = await server.inject({
      method: "PUT",
      url: `${RUNTIME_API_PREFIX}/accounts/5e27ec8e-82ba-4efb-9bb8-90bbce37a226`,
      headers,
      payload: { displayName: "跨工作区修改" }
    });
    expect(foreignAccountUpdate.statusCode).toBe(404);
    expect(updateDisplayName).not.toHaveBeenCalled();
    const foreignAccountDelete = await server.inject({
      method: "DELETE",
      url: `${RUNTIME_API_PREFIX}/accounts/5e27ec8e-82ba-4efb-9bb8-90bbce37a226`,
      headers
    });
    expect(foreignAccountDelete.statusCode).toBe(404);
    expect(deleteAccount).not.toHaveBeenCalled();

    const read = await server.inject({ method: "GET", url: `${RUNTIME_API_PREFIX}/article?path=posts%2Farticle.md`, headers });
    const expectedVersion = createHash("sha256").update("\0# initial").digest("hex");
    const changedExternally = await server.inject({
      method: "PUT",
      url: `${RUNTIME_API_PREFIX}/article`,
      headers,
      payload: { path: "posts/article.md", markdown: "# overwrite", expectedVersion }
    });
    expect(read.json()).toMatchObject({ version: createHash("sha256").update("\0# current").digest("hex") });
    expect(changedExternally.statusCode).toBe(409);
    expect(changedExternally.json()).toMatchObject({ error: { code: "version_conflict" } });
    expect(saveArticle).not.toHaveBeenCalled();

    const staleArchive = await server.inject({
      method: "PUT",
      url: `${RUNTIME_API_PREFIX}/article/archive`,
      headers,
      payload: { path: "posts/article.md", archived: true, expectedVersion }
    });
    expect(staleArchive.statusCode).toBe(409);
    expect(setArchived).not.toHaveBeenCalled();

    const archiveCurrent = await server.inject({
      method: "PUT",
      url: `${RUNTIME_API_PREFIX}/article/archive`,
      headers,
      payload: { path: "posts/article.md", archived: true, expectedVersion: createHash("sha256").update("\0# current").digest("hex") }
    });
    expect(archiveCurrent.statusCode).toBe(200);
    expect(archiveCurrent.json()).toMatchObject({ archived: true, relativePath: "posts/article.md" });
    expect(setArchived).toHaveBeenCalledWith("workspace-a", "posts/article.md", true);
  });

  it("shares project briefs, outlines and explicitly unverified research through workspace-scoped routes", async () => {
    const database = openInMemoryDatabase();
    const accounts = new AccountRepository(database.connection);
    const workspace = accounts.getOrCreateDefaultWorkspace();
    const projects = new ContentProjectRepository(database.connection);
    const project = projects.create({ workspaceId: workspace.id, topic: "运行时共享工作流", sourceRelativePath: "posts/shared.md" });
    database.connection.prepare("INSERT INTO workspaces (id, display_name, timezone, created_at) VALUES (?, ?, ?, ?)")
      .run("workspace-foreign", "隔离工作区", "Asia/Shanghai", new Date().toISOString());
    const foreignProject = projects.create({ workspaceId: "workspace-foreign", topic: "其他工作区项目", sourceRelativePath: "posts/foreign.md" });
    const briefs = new ContentBriefRepository(database.connection);
    const outlines = new ContentOutlineRepository(database.connection);
    const research = new ContentResearchRepository(database.connection);
    const sessions = new RuntimeSessionManager({
      runtimeVersion: "0.4.0",
      runtimeInstanceId: "5e27ec8e-82ba-4efb-9bb8-90bbce37a226",
      databaseSchemaVersion: 14,
      workspaceExists: (id) => id === workspace.id,
      capabilitiesForClient: () => ["content:read", "content:write", "research:read", "research:run"]
    });
    const clientId = "workflow-client";
    const { sessionToken } = sessions.handshake({
      client: { id: clientId, kind: "deepseek-harness-plugin", version: "0.1.0", protocol: { minimum: 1, maximum: 1 } },
      workspaceId: workspace.id,
      bootstrapCredential: sessions.issueBootstrapCredential(clientId)
    });
    const electronClientId = "electron-research-client";
    const { sessionToken: electronSessionToken } = sessions.handshake({
      client: { id: electronClientId, kind: "electron", version: "0.4.0", protocol: { minimum: 1, maximum: 1 } },
      workspaceId: workspace.id,
      bootstrapCredential: sessions.issueBootstrapCredential(electronClientId)
    });
    const server = Fastify({ logger: false });
    servers.push(server);
    registerRuntimeContentRoutes(server, sessions, {
      accounts,
      contentProjects: projects,
      contentSources: {} as never,
      contentBriefs: briefs,
      contentResearch: research,
      contentOutlines: outlines
    });
    const headers = { authorization: `Bearer ${sessionToken}` };

    const emptyOutline = await server.inject({
      method: "GET", url: `${RUNTIME_API_PREFIX}/projects/${project.id}/outline`, headers
    });
    expect(emptyOutline.statusCode).toBe(200);
    expect(emptyOutline.json()).toEqual({ outline: null, draft: null });

    const savedBrief = await server.inject({
      method: "PUT", url: `${RUNTIME_API_PREFIX}/projects/${project.id}/brief`, headers,
      payload: { topic: "运行时共享工作流", objective: "记录用户确认的目标", audience: "工程师", angle: "从现有约束出发", sourceNotes: "不把未核验信息写成事实" }
    });
    expect(savedBrief.statusCode).toBe(200);
    expect((await server.inject({ method: "GET", url: `${RUNTIME_API_PREFIX}/projects/${project.id}/brief`, headers })).json())
      .toMatchObject({ objective: "记录用户确认的目标", audience: "工程师" });

    const savedOutline = await server.inject({
      method: "PUT", url: `${RUNTIME_API_PREFIX}/projects/${project.id}/outline`, headers,
      payload: { markdown: "# 提纲\n\n- 问题\n- 方法", draft: true }
    });
    expect(savedOutline.statusCode).toBe(200);
    expect((await server.inject({ method: "GET", url: `${RUNTIME_API_PREFIX}/projects/${project.id}/outline`, headers })).json())
      .toMatchObject({ draft: { markdown: "# 提纲\n\n- 问题\n- 方法" } });

    const addedUrl = await server.inject({
      method: "POST", url: `${RUNTIME_API_PREFIX}/projects/${project.id}/research/specified-sources`, headers,
      payload: { urls: ["https://example.com/official-docs"] }
    });
    expect(addedUrl.statusCode).toBe(200);
    expect(addedUrl.json()).toMatchObject({ specifiedSources: [{ url: "https://example.com/official-docs", status: "pending_manual_verification" }] });
    expect((await server.inject({
      method: "POST", url: `${RUNTIME_API_PREFIX}/projects/${project.id}/research/specified-sources`, headers,
      payload: { urls: ["file:///C:/private/source.md"] }
    })).statusCode).toBe(400);

    const addedNote = await server.inject({
      method: "POST", url: `${RUNTIME_API_PREFIX}/projects/${project.id}/research/manual-notes`, headers,
      payload: { title: "模型整理的候选笔记", excerpt: "这些内容尚未由用户核验。", keyClaims: ["待核验观点"] }
    });
    expect(addedNote.statusCode).toBe(200);
    const sourceId = addedNote.json().sourceId as string;
    const repeatedTitleNote = await server.inject({
      method: "POST", url: `${RUNTIME_API_PREFIX}/projects/${project.id}/research/manual-notes`, headers,
      payload: { title: "模型整理的候选笔记", excerpt: "同标题的另一张、仍待核验资料卡。", keyClaims: ["另一项待核验观点"] }
    });
    expect(repeatedTitleNote.statusCode).toBe(200);
    expect(repeatedTitleNote.json().sourceId).not.toBe(sourceId);
    const manuallySavedSource = await server.inject({
      method: "POST", url: `${RUNTIME_API_PREFIX}/projects/${project.id}/research/sources`, headers,
      payload: {
        title: "作者补录的来源", url: "https://example.com/manual-source", excerpt: "作者补录的正文摘录。",
        keyClaims: ["需要进一步核实的观点"], adoptionStatus: "adopted"
      }
    });
    expect(manuallySavedSource.statusCode).toBe(200);
    expect(manuallySavedSource.json().sources).toEqual(expect.arrayContaining([
      expect.objectContaining({ title: "作者补录的来源", adoptionStatus: "pending_verification", selected: false })
    ]));
    expect((await server.inject({
      method: "POST", url: `${RUNTIME_API_PREFIX}/projects/${project.id}/research/sources`, headers,
      payload: { title: "本地地址", url: "file:///C:/private/source.md", excerpt: "不应接受本地文件。", keyClaims: [] }
    })).statusCode).toBe(400);
    expect((await server.inject({
      method: "POST", url: `${RUNTIME_API_PREFIX}/projects/${foreignProject.id}/research/sources`, headers,
      payload: { title: "越权资料", excerpt: "不能跨工作区保存。", keyClaims: [] }
    })).statusCode).toBe(404);
    const foreignNote = research.addManual(foreignProject.id, {
      title: "隔离区资料",
      excerpt: "此资料只能由另一工作区审核。",
      keyClaims: ["隔离声明"],
      adoptionStatus: "pending_verification"
    }).sources[0];
    const unconfirmedReview = await server.inject({
      method: "PUT", url: `${RUNTIME_API_PREFIX}/projects/${project.id}/research/sources/${sourceId}/review`, headers,
      payload: { adoptionStatus: "adopted", confirmed: false }
    });
    expect(unconfirmedReview.statusCode).toBe(400);
    const invalidReview = await server.inject({
      method: "PUT", url: `${RUNTIME_API_PREFIX}/projects/${project.id}/research/sources/${sourceId}/review`, headers,
      payload: { adoptionStatus: "recommended", confirmed: true, ignored: true }
    });
    expect(invalidReview.statusCode).toBe(400);
    const crossWorkspaceReview = await server.inject({
      method: "PUT", url: `${RUNTIME_API_PREFIX}/projects/${project.id}/research/sources/${foreignNote.id}/review`, headers,
      payload: { adoptionStatus: "adopted", confirmed: true }
    });
    expect(crossWorkspaceReview.statusCode).toBe(404);
    const reviewed = await server.inject({
      method: "PUT", url: `${RUNTIME_API_PREFIX}/projects/${project.id}/research/sources/${sourceId}/review`, headers,
      payload: { adoptionStatus: "adopted", confirmed: true }
    });
    expect(reviewed.statusCode).toBe(200);
    expect(reviewed.json()).toMatchObject({ sourceId, adoptionStatus: "adopted", selected: true });
    const electronRead = await server.inject({
      method: "GET", url: `${RUNTIME_API_PREFIX}/projects/${project.id}/research`,
      headers: { authorization: `Bearer ${electronSessionToken}` }
    });
    expect(electronRead.statusCode).toBe(200);
    expect(electronRead.json().sources).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: sourceId, adoptionStatus: "adopted", selected: true })
    ]));
    const electronDecision = await server.inject({
      method: "PUT", url: `${RUNTIME_API_PREFIX}/projects/${project.id}/research/sources/${sourceId}/review`,
      headers: { authorization: `Bearer ${electronSessionToken}` },
      payload: { adoptionStatus: "rejected", confirmed: true }
    });
    expect(electronDecision.statusCode).toBe(200);
    const harnessReadAfterElectronWrite = await server.inject({
      method: "GET", url: `${RUNTIME_API_PREFIX}/projects/${project.id}/research`, headers
    });
    expect(harnessReadAfterElectronWrite.json().sources).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: sourceId, adoptionStatus: "rejected", selected: false })
    ]));
    const rejected = await server.inject({
      method: "PUT", url: `${RUNTIME_API_PREFIX}/projects/${project.id}/research/sources/${sourceId}/review`, headers,
      payload: { adoptionStatus: "rejected", confirmed: true }
    });
    expect(rejected.statusCode).toBe(200);
    expect(rejected.json()).toMatchObject({ sourceId, adoptionStatus: "rejected", selected: false });
    const resetToPending = await server.inject({
      method: "PUT", url: `${RUNTIME_API_PREFIX}/projects/${project.id}/research/sources/${sourceId}/review`, headers,
      payload: { adoptionStatus: "pending_verification", confirmed: true }
    });
    expect(resetToPending.statusCode).toBe(200);
    expect(resetToPending.json()).toMatchObject({ sourceId, adoptionStatus: "pending_verification", selected: false });
    await server.inject({
      method: "PUT", url: `${RUNTIME_API_PREFIX}/projects/${project.id}/research/sources/${sourceId}/review`, headers,
      payload: { adoptionStatus: "adopted", confirmed: true }
    });
    database.connection.prepare(`INSERT INTO content_research_plan_states (project_id, state_json, updated_at) VALUES (?, ?, ?)`)
      .run(project.id, JSON.stringify({ depth: "quick", questions: ["需要核对什么"], evidenceDimensions: ["官方资料"], freshnessRisks: [], pendingConflicts: [], covered: [], gaps: [], partial: true, execution: { rounds: 1, maxRounds: 2, budgetExhausted: false }, updatedAt: new Date().toISOString() }), new Date().toISOString());
    const listedResearch = await server.inject({ method: "GET", url: `${RUNTIME_API_PREFIX}/projects/${project.id}/research`, headers });
    expect(listedResearch.json()).toMatchObject({
      specifiedSources: [{ url: "https://example.com/official-docs", status: "pending_manual_verification" }]
    });
    expect(listedResearch.json().sources).toEqual(expect.arrayContaining([
      expect.objectContaining({ title: "模型整理的候选笔记", adoptionStatus: "adopted", selected: true }),
      expect.objectContaining({ title: "模型整理的候选笔记", adoptionStatus: "pending_verification", selected: false })
    ]));
    const specifiedSourceId = addedUrl.json().specifiedSources[0].id as string;
    const verifiedSpecifiedSource = await server.inject({
      method: "PUT", url: `${RUNTIME_API_PREFIX}/projects/${project.id}/research/specified-sources/${specifiedSourceId}`, headers,
      payload: { status: "verified", verificationNote: "已检查页面正文与作者补录摘录一致。", failureReason: "" }
    });
    expect(verifiedSpecifiedSource.statusCode).toBe(200);
    expect(verifiedSpecifiedSource.json().specifiedSources).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: specifiedSourceId, status: "verified" })
    ]));
    const splitFixture = research.addManualWithId(project.id, {
      title: "可拆分的来源组", excerpt: "两个独立来源的共享摘录。", keyClaims: ["共同主张"], adoptionStatus: "pending_verification",
      evidence: {
        claim: "共同主张", recommendation: "比较来源", qualityReason: "可检查正文", freshness: "近期", boundary: "仅供测试",
        kind: "manual", sourceUrls: ["https://example.com/a", "https://example.com/b"],
        snapshots: ["a", "b"].map((suffix) => ({ url: `https://example.com/${suffix}`, excerpt: `来源 ${suffix}`, capturedAt: new Date().toISOString(), sha256: "a".repeat(64) }))
      }
    }).sourceId as string;
    const splitSources = await server.inject({
      method: "POST", url: `${RUNTIME_API_PREFIX}/projects/${project.id}/research/sources/${splitFixture}/split`, headers
    });
    expect(splitSources.statusCode).toBe(200);
    expect(splitSources.json().sources.filter((item: { title: string }) => item.title === "可拆分的来源组")).toHaveLength(2);
    const splitCreatedId = splitSources.json().sources.find((item: { title: string; id: string }) => item.title === "可拆分的来源组" && item.id !== splitFixture).id as string;
    const mergedSources = await server.inject({
      method: "POST", url: `${RUNTIME_API_PREFIX}/projects/${project.id}/research/sources/${splitCreatedId}/merge`, headers,
      payload: { targetId: sourceId }
    });
    expect(mergedSources.statusCode).toBe(200);
    expect(mergedSources.json().sources.some((item: { id: string }) => item.id === splitCreatedId)).toBe(false);
    expect(listedResearch.json()).not.toHaveProperty("sources[0].provenance");
    expect(listedResearch.json().plan).not.toHaveProperty("execution");
    const foreignResearch = await server.inject({
      method: "GET", url: `${RUNTIME_API_PREFIX}/projects/${foreignProject.id}/research`, headers
    });
    expect(foreignResearch.statusCode).toBe(404);

    const foreignWorkspace = await server.inject({
      method: "PUT", url: `${RUNTIME_API_PREFIX}/projects/${foreignProject.id}/brief`, headers,
      payload: { topic: "跨工作区", objective: "无", audience: "", angle: "", sourceNotes: "" }
    });
    expect(foreignWorkspace.statusCode).toBe(404);
    database.close();
  });

  it("rejects a concurrent client's stale save after another client commits", async () => {
    const manager = new RuntimeSessionManager({
      runtimeVersion: "0.4.0",
      runtimeInstanceId: "5e27ec8e-82ba-4efb-9bb8-90bbce37a226",
      databaseSchemaVersion: 4,
      workspaceExists: (id) => id === "workspace-a",
      capabilitiesForClient: () => ["content:read", "content:write"]
    });
    const client = (clientId: string) => manager.handshake({
      client: { id: clientId, kind: "deepseek-harness-plugin", version: "0.1.0", protocol: { minimum: 1, maximum: 1 } },
      workspaceId: "workspace-a",
      bootstrapCredential: manager.issueBootstrapCredential(clientId)
    });
    const clientA = client("client-a");
    const clientB = client("client-b");
    let article = { markdown: "# Initial", frontMatter: "", relativePath: "article.md" };
    const source = {
      getArticle: () => article,
      saveArticle: (_workspaceId: string, relativePath: string, markdown: string) => {
        article = { markdown, frontMatter: "", relativePath };
        return article;
      }
    };
    const server = Fastify({ logger: false });
    servers.push(server);
    registerRuntimeContentRoutes(server, manager, {
      accounts: { getWorkspaceById: () => ({ id: "workspace-a", displayName: "A", timezone: "UTC" }) },
      contentProjects: { list: () => [], require: () => { throw new Error("unused"); }, create: () => { throw new Error("unused"); } },
      contentSources: source
    });
    const headersA = { authorization: `Bearer ${clientA.sessionToken}` };
    const headersB = { authorization: `Bearer ${clientB.sessionToken}` };
    const [readA, readB] = await Promise.all([
      server.inject({ method: "GET", url: `${RUNTIME_API_PREFIX}/article?path=article.md`, headers: headersA }),
      server.inject({ method: "GET", url: `${RUNTIME_API_PREFIX}/article?path=article.md`, headers: headersB })
    ]);
    const versionA = (readA.json() as { version: string }).version;
    const versionB = (readB.json() as { version: string }).version;

    const saved = await server.inject({
      method: "PUT", url: `${RUNTIME_API_PREFIX}/article`, headers: headersA,
      payload: { path: "article.md", markdown: "# Client A", expectedVersion: versionA }
    });
    const stale = await server.inject({
      method: "PUT", url: `${RUNTIME_API_PREFIX}/article`, headers: headersB,
      payload: { path: "article.md", markdown: "# Client B", expectedVersion: versionB }
    });

    expect(saved.statusCode).toBe(200);
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ error: { code: "version_conflict" } });
    expect(article.markdown).toBe("# Client A");
  });

  it("detects an actual external Markdown edit and requires the client to re-read before saving", async () => {
    const database = openInMemoryDatabase();
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "contentferry-runtime-article-"));
    const workspace = new AccountRepository(database.connection).getOrCreateDefaultWorkspace();
    const contentSources = new ContentSourceService(database.connection);
    const relativePath = "posts/article/index.md";
    const articleFile = path.join(root, relativePath);
    fs.mkdirSync(path.dirname(articleFile), { recursive: true });
    fs.writeFileSync(articleFile, "# Initial\n\nOriginal body.\n", "utf8");
    contentSources.setSource(workspace.id, root, "vitepress");
    const sessions = new RuntimeSessionManager({
      runtimeVersion: "0.4.0",
      runtimeInstanceId: "5e27ec8e-82ba-4efb-9bb8-90bbce37a226",
      databaseSchemaVersion: 4,
      workspaceExists: (id) => id === workspace.id,
      capabilitiesForClient: () => ["content:read", "content:write"]
    });
    const bootstrapCredential = sessions.issueBootstrapCredential("client-a");
    const { sessionToken } = sessions.handshake({
      client: { id: "client-a", kind: "deepseek-harness-plugin", version: "0.1.0", protocol: { minimum: 1, maximum: 1 } },
      workspaceId: workspace.id,
      bootstrapCredential
    });
    const server = Fastify({ logger: false });
    servers.push(server);
    registerRuntimeContentRoutes(server, sessions, {
      accounts: new AccountRepository(database.connection),
      contentProjects: new ContentProjectRepository(database.connection),
      contentSources
    });

    try {
      const headers = { authorization: `Bearer ${sessionToken}` };
      const original = await server.inject({ method: "GET", url: `${RUNTIME_API_PREFIX}/article?path=${encodeURIComponent(relativePath)}`, headers });
      const originalVersion = (original.json() as { version: string }).version;
      fs.writeFileSync(articleFile, "# External\n\nEdited outside the runtime.\n", "utf8");

      const rejected = await server.inject({
        method: "PUT",
        url: `${RUNTIME_API_PREFIX}/article`,
        headers,
        payload: { path: relativePath, markdown: "# Client\n\nWould overwrite external edit.", expectedVersion: originalVersion }
      });
      expect(rejected.statusCode).toBe(409);
      expect(fs.readFileSync(articleFile, "utf8")).toContain("Edited outside the runtime.");

      const latest = await server.inject({ method: "GET", url: `${RUNTIME_API_PREFIX}/article?path=${encodeURIComponent(relativePath)}`, headers });
      const latestVersion = (latest.json() as { version: string }).version;
      const saved = await server.inject({
        method: "PUT",
        url: `${RUNTIME_API_PREFIX}/article`,
        headers,
        payload: { path: relativePath, markdown: "# Client\n\nSaved after re-reading.", expectedVersion: latestVersion }
      });
      expect(saved.statusCode).toBe(200);
      expect(fs.readFileSync(articleFile, "utf8")).toContain("Saved after re-reading.");
    } finally {
      database.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("provides workspace-scoped article and writing context without local paths or credentials", async () => {
    const database = openInMemoryDatabase();
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "contentferry-runtime-context-"));
    const accounts = new AccountRepository(database.connection);
    const workspace = accounts.getOrCreateDefaultWorkspace();
    const account = accounts.createAccount({ workspaceId: workspace.id, platform: "csdn", displayName: "技术账号" });
    accounts.updateProfile(account.id, {
      positioning: "面向开发者分享实践",
      targetAudience: "一线工程师",
      prohibitedTopics: "未经验证的性能数据",
      writingStyle: "清晰、克制",
      regularColumns: "工程实践",
      articleSignature: "作者"
    });
    accounts.saveCredential(account.id, "cookie", "private-cookie-value", {
      encrypt: (value) => Buffer.from(value, "utf8"),
      decrypt: (value) => value.toString("utf8")
    });
    const contentSources = new ContentSourceService(database.connection);
    contentSources.setSource(workspace.id, root, "plain");
    const article = contentSources.createArticle(workspace.id, "Harness context article", "# Harness context article\n\nDraft body.");
    const contentProjects = new ContentProjectRepository(database.connection);
    const project = contentProjects.create({
      workspaceId: workspace.id,
      targetAccountId: account.id,
      topic: "工程实践文章",
      sourceRelativePath: article.relativePath
    });
    database.connection.prepare("INSERT INTO workspaces (id, display_name, timezone, created_at) VALUES (?, ?, ?, ?)")
      .run("workspace-private", "另一个工作区", "Asia/Shanghai", new Date().toISOString());
    const privateProject = contentProjects.create({
      workspaceId: "workspace-private",
      topic: "不得跨工作区读取",
      sourceRelativePath: article.relativePath
    });
    const contentBriefs = new ContentBriefRepository(database.connection);
    contentBriefs.save(project.id, {
      topic: project.topic,
      objective: "解释一个真实工程问题",
      audience: "一线工程师",
      angle: "从实际约束出发",
      sourceNotes: "以项目中的可核对材料为准"
    });
    const contentResearch = new ContentResearchRepository(database.connection);
    const contentOutlines = new ContentOutlineRepository(database.connection);
    contentOutlines.save(project.id, "# 提纲\n\n- 问题\n- 方法");
    const credentialVault = {
      encrypt: (value: string) => Buffer.from(`encrypted:${value}`, "utf8"),
      decrypt: (value: Buffer) => value.toString("utf8").replace(/^encrypted:/u, "")
    };

    const sessions = new RuntimeSessionManager({
      runtimeVersion: "0.4.0",
      runtimeInstanceId: "5e27ec8e-82ba-4efb-9bb8-90bbce37a226",
      databaseSchemaVersion: 14,
      workspaceExists: (id) => id === workspace.id,
      capabilitiesForClient: () => ["content:read", "content:write", "accounts:read", "accounts:manage"]
    });
    const { sessionToken } = sessions.handshake({
      client: { id: "context-client", kind: "deepseek-harness-plugin", version: "0.1.0", protocol: { minimum: 1, maximum: 1 } },
      workspaceId: workspace.id,
      bootstrapCredential: sessions.issueBootstrapCredential("context-client")
    });
    const server = Fastify({ logger: false });
    servers.push(server);
    registerRuntimeContentRoutes(server, sessions, {
      accounts,
      credentialVault,
      contentProjects,
      contentSources,
      contentBriefs,
      contentResearch,
      contentOutlines
    });

    try {
      const headers = { authorization: `Bearer ${sessionToken}` };
      const accountList = await server.inject({ method: "GET", url: `${RUNTIME_API_PREFIX}/accounts`, headers });
      expect(accountList.statusCode).toBe(200);
      expect(accountList.json()).toMatchObject({
        workspaceId: workspace.id,
        accounts: [{ id: account.id, platform: "csdn", displayName: "技术账号", credentialsConfigured: true }]
      });
      expect(accountList.body).not.toContain("private-cookie-value");

      const createdAccount = await server.inject({
        method: "POST",
        url: `${RUNTIME_API_PREFIX}/accounts`,
        headers,
        payload: { platform: "juejin", displayName: "Harness 新账号", externalAccountId: "external-1" }
      });
      expect(createdAccount.statusCode).toBe(201);
      expect(createdAccount.json()).toMatchObject({ platform: "juejin", displayName: "Harness 新账号", credentialsConfigured: false });
      expect(createdAccount.body).not.toContain("private-cookie-value");
      const renamedAccount = await server.inject({
        method: "PUT", url: `${RUNTIME_API_PREFIX}/accounts/${createdAccount.json().id}`, headers,
        payload: { displayName: "更新后的账号名", externalAccountId: "external-2" }
      });
      expect(renamedAccount.statusCode).toBe(200);
      expect(renamedAccount.json()).toMatchObject({ displayName: "更新后的账号名", externalAccountId: "external-2" });
      const duplicateAccount = accounts.createAccount({ workspaceId: workspace.id, platform: "csdn", displayName: "已占用名称" });
      const duplicateRename = await server.inject({
        method: "PUT", url: `${RUNTIME_API_PREFIX}/accounts/${account.id}`, headers,
        payload: { displayName: duplicateAccount.displayName }
      });
      expect(duplicateRename.statusCode).toBe(409);
      expect(duplicateRename.json()).toMatchObject({ error: { code: "state_conflict", retryable: false } });
      const deletedAccount = await server.inject({
        method: "DELETE", url: `${RUNTIME_API_PREFIX}/accounts/${createdAccount.json().id}`, headers
      });
      expect(deletedAccount.statusCode).toBe(204);
      expect(accounts.listAccounts(workspace.id).some((item) => item.id === createdAccount.json().id)).toBe(false);

      const updatedProfile = await server.inject({
        method: "PUT",
        url: `${RUNTIME_API_PREFIX}/accounts/${account.id}/profile`,
        headers,
        payload: {
          positioning: "更新后的定位", targetAudience: "一线工程师", prohibitedTopics: "未经证实的信息",
          writingStyle: "清楚直接", regularColumns: "工程实践", articleSignature: "作者署名"
        }
      });
      expect(updatedProfile.statusCode).toBe(200);
      expect(updatedProfile.json()).toMatchObject({ id: account.id, profile: { positioning: "更新后的定位", writingStyle: "清楚直接" } });

      const cnblogsAccount = accounts.createAccount({ workspaceId: workspace.id, platform: "cnblogs", displayName: "博客园账号" });
      const savedUsername = await server.inject({
        method: "PUT", url: `${RUNTIME_API_PREFIX}/accounts/${cnblogsAccount.id}/credentials/username`, headers,
        payload: { secret: "author-name" }
      });
      const savedApiKey = await server.inject({
        method: "PUT", url: `${RUNTIME_API_PREFIX}/accounts/${cnblogsAccount.id}/credentials/api_key`, headers,
        payload: { secret: "private-api-key" }
      });
      expect(savedUsername.statusCode).toBe(204);
      expect(savedApiKey.statusCode).toBe(204);
      const credentialStatus = await server.inject({
        method: "GET", url: `${RUNTIME_API_PREFIX}/accounts/${cnblogsAccount.id}/credentials`, headers
      });
      expect(credentialStatus.statusCode).toBe(200);
      expect(credentialStatus.json()).toMatchObject({
        accountId: cnblogsAccount.id, configuredKinds: ["api_key", "username"], cnblogsUsername: "author-name", cnblogsApiKeyConfigured: true
      });
      expect(credentialStatus.body).not.toContain("private-api-key");
      expect(credentialStatus.body).not.toContain("encrypted:");

      const savedPlatformOptions = await server.inject({
        method: "PUT", url: `${RUNTIME_API_PREFIX}/accounts/${cnblogsAccount.id}/platform-options`, headers,
        payload: { categories: ["工程实践"], tags: ["TypeScript"] }
      });
      expect(savedPlatformOptions.statusCode).toBe(200);
      expect(savedPlatformOptions.json()).toMatchObject({ cnblogsCategories: ["工程实践"], cnblogsTags: ["TypeScript"] });
      const unsupportedPlatformOptions = await server.inject({
        method: "PUT", url: `${RUNTIME_API_PREFIX}/accounts/${account.id}/platform-options`, headers,
        payload: { categories: ["错误平台"], tags: [] }
      });
      expect(unsupportedPlatformOptions.statusCode).toBe(400);
      const fiftyoneAccount = accounts.createAccount({ workspaceId: workspace.id, platform: "51cto", displayName: "51CTO 账号" });
      const savedFiftyoneOptions = await server.inject({
        method: "PUT", url: `${RUNTIME_API_PREFIX}/accounts/${fiftyoneAccount.id}/platform-options`, headers,
        payload: { pidOptions: [{ value: "12", label: "研发" }], cateOptions: [{ value: "34", label: "工程" }], cateOptionsByPid: { "12": [{ value: "34", label: "工程" }] } }
      });
      expect(savedFiftyoneOptions.statusCode).toBe(200);
      expect(savedFiftyoneOptions.json()).toMatchObject({ fiftyoneCtoPidOptions: [{ value: "12", label: "研发" }], fiftyoneCtoCateOptionsByPid: { "12": [{ value: "34", label: "工程" }] } });

      const crossPlatformSecret = await server.inject({
        method: "PUT", url: `${RUNTIME_API_PREFIX}/accounts/${cnblogsAccount.id}/credentials/juejin_cookie`, headers,
        payload: { secret: "must-not-save" }
      });
      expect(crossPlatformSecret.statusCode).toBe(400);
      const malformedSecret = await server.inject({
        method: "PUT", url: `${RUNTIME_API_PREFIX}/accounts/${cnblogsAccount.id}/credentials/api_key`, headers,
        payload: { secret: "private-api-key", extra: "must-reject" }
      });
      expect(malformedSecret.statusCode).toBe(400);

      const privateAccount = accounts.createAccount({ workspaceId: "workspace-private", platform: "csdn", displayName: "私有账号" });
      const crossWorkspaceUpdate = await server.inject({
        method: "PUT",
        url: `${RUNTIME_API_PREFIX}/accounts/${privateAccount.id}/profile`,
        headers,
        payload: {
          positioning: "尝试越权", targetAudience: "", prohibitedTopics: "", writingStyle: "",
          regularColumns: "", articleSignature: ""
        }
      });
      expect(crossWorkspaceUpdate.statusCode).toBe(404);
      expect(crossWorkspaceUpdate.body).not.toContain("尝试越权");
      const privateCredentials = await server.inject({
        method: "GET", url: `${RUNTIME_API_PREFIX}/accounts/${privateAccount.id}/credentials`, headers
      });
      expect(privateCredentials.statusCode).toBe(404);

      const articleList = await server.inject({ method: "GET", url: `${RUNTIME_API_PREFIX}/articles`, headers });
      expect(articleList.statusCode).toBe(200);
      expect(articleList.json()).toMatchObject({ articleCount: 1, items: [{ relativePath: article.relativePath, title: "Harness context article" }] });
      expect(articleList.body).not.toContain(root);

      const context = await server.inject({
        method: "GET",
        url: `${RUNTIME_API_PREFIX}/projects/${project.id}/context`,
        headers
      });
      expect(context.statusCode).toBe(200);
      expect(context.json()).toMatchObject({
        project: { id: project.id, sourceRelativePath: article.relativePath },
        brief: { objective: "解释一个真实工程问题", audience: "一线工程师" },
        targetAccount: { id: account.id, profile: { writingStyle: "清楚直接" } },
        outline: { markdown: "# 提纲\n\n- 问题\n- 方法" }
      });
      expect(context.body).not.toContain(root);
      expect(context.body).not.toContain("credentialsConfigured");
      expect(context.body).not.toContain("encrypted_value");
      const crossWorkspaceContext = await server.inject({
        method: "GET",
        url: `${RUNTIME_API_PREFIX}/projects/${privateProject.id}/context`,
        headers
      });
      expect(crossWorkspaceContext.statusCode).toBe(404);
      expect(crossWorkspaceContext.body).not.toContain("不得跨工作区读取");

      const createdProject = await server.inject({
        method: "POST", url: `${RUNTIME_API_PREFIX}/projects`, headers,
        payload: {
          topic: "撰写一篇关于《共享运行时》的文章", brief: {
            topic: "共享运行时", objective: "解释客户端如何共享权威数据", audience: "开发者", angle: "围绕数据所有权", sourceNotes: "以项目代码为准"
          }, researchDepth: "deep", specifiedSources: ["https://example.com/primary-source"]
        }
      });
      expect(createdProject.statusCode).toBe(201);
      const createdValue = createdProject.json() as { topic: string; sourceRelativePath: string };
      expect(createdValue.topic).toBe("共享运行时");
      expect(fs.existsSync(path.join(root, createdValue.sourceRelativePath))).toBe(true);
      expect(contentBriefs.get((createdProject.json() as { id: string }).id)).toMatchObject({ topic: "共享运行时", objective: "解释客户端如何共享权威数据" });
      expect(contentResearch.get((createdProject.json() as { id: string }).id).specifiedSources).toMatchObject([{ url: "https://example.com/primary-source", status: "pending_manual_verification" }]);
    } finally {
      database.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("rejects malformed account input and denies account mutations without manage capability", async () => {
    const accounts = {
      getWorkspaceById: () => ({ id: "workspace-a", displayName: "A", timezone: "UTC" }),
      listAccounts: () => [],
      createAccount: vi.fn(() => { throw new Error("must not create an account"); }),
      requireAccount: vi.fn(() => { throw new Error("must not load an account"); }),
      updateProfile: vi.fn(() => { throw new Error("must not update an account"); })
    };
    const core = {
      accounts,
      contentProjects: { list: () => [], require: () => { throw new Error("unused"); }, create: () => { throw new Error("unused"); } },
      contentSources: {
        getArticle: () => { throw new Error("unused"); }, saveArticle: () => { throw new Error("unused"); },
        createArticle: () => { throw new Error("unused"); }, getSourceConfig: () => null,
        preview: () => { throw new Error("unused"); },
        previewDirectory: () => { throw new Error("unused"); },
        setSource: () => { throw new Error("unused"); }
      }
    };
    const manageServer = Fastify({ logger: false });
    const manageSessions = new RuntimeSessionManager({
      runtimeVersion: "0.4.0", runtimeInstanceId: "5e27ec8e-82ba-4efb-9bb8-90bbce37a226",
      databaseSchemaVersion: 14, workspaceExists: (id) => id === "workspace-a", capabilitiesForClient: () => ["accounts:manage"]
    });
    const deniedServer = Fastify({ logger: false });
    const readOnlySessions = new RuntimeSessionManager({
      runtimeVersion: "0.4.0", runtimeInstanceId: "5e27ec8e-82ba-4efb-9bb8-90bbce37a226",
      databaseSchemaVersion: 14, workspaceExists: (id) => id === "workspace-a", capabilitiesForClient: () => ["accounts:read"]
    });
    servers.push(manageServer, deniedServer);
    registerRuntimeContentRoutes(manageServer, manageSessions, core);
    registerRuntimeContentRoutes(deniedServer, readOnlySessions, core);
    const readOnlyToken = readOnlySessions.handshake({
      client: { id: "read-only", kind: "deepseek-harness-plugin", version: "0.1.0", protocol: { minimum: 1, maximum: 1 } },
      workspaceId: "workspace-a", bootstrapCredential: readOnlySessions.issueBootstrapCredential("read-only")
    }).sessionToken;
    const validManageToken = manageSessions.handshake({
      client: { id: "manager", kind: "deepseek-harness-plugin", version: "0.1.0", protocol: { minimum: 1, maximum: 1 } },
      workspaceId: "workspace-a", bootstrapCredential: manageSessions.issueBootstrapCredential("manager")
    }).sessionToken;

    const malformed = await manageServer.inject({
      method: "POST", url: `${RUNTIME_API_PREFIX}/accounts`,
      headers: { authorization: `Bearer ${validManageToken}` },
      payload: { platform: "unknown-platform", displayName: "Invalid", unexpected: true }
    });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json()).toMatchObject({ error: { code: "validation_failed" } });

    const deniedCreate = await deniedServer.inject({
      method: "POST", url: `${RUNTIME_API_PREFIX}/accounts`,
      headers: { authorization: `Bearer ${readOnlyToken}` },
      payload: { platform: "csdn", displayName: "Forbidden" }
    });
    const deniedUpdate = await deniedServer.inject({
      method: "PUT", url: `${RUNTIME_API_PREFIX}/accounts/5e27ec8e-82ba-4efb-9bb8-90bbce37a226/profile`,
      headers: { authorization: `Bearer ${readOnlyToken}` },
      payload: {
        positioning: "", targetAudience: "", prohibitedTopics: "", writingStyle: "",
        regularColumns: "", articleSignature: ""
      }
    });
    expect(deniedCreate.statusCode).toBe(403);
    expect(deniedUpdate.statusCode).toBe(403);
    expect(accounts.createAccount).not.toHaveBeenCalled();
    expect(accounts.requireAccount).not.toHaveBeenCalled();
    expect(accounts.updateProfile).not.toHaveBeenCalled();
  });
});
