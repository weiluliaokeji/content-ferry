import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RUNTIME_API_PREFIX } from "../../shared/runtime-contracts";
import { AccountRepository } from "../accounts/account-repository";
import { openInMemoryDatabase } from "../db/database";
import type { ContentFerryPublishingServices } from "../core/contentferry-core";
import { RuntimeSessionManager } from "./runtime-session-manager";
import { registerRuntimeContentRoutes, registerRuntimeFiftyoneCtoPublishingRoutes, registerRuntimeJuejinPublishingRoutes, registerRuntimePublishingRoutes, registerRuntimeWechatPublishingRoutes } from "./runtime-routes";

describe("runtime publishing routes", () => {
  const servers: Array<ReturnType<typeof Fastify>> = [];
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => server.close()));
  });

  it("requires publishing confirmation capability, explicit confirmation, and workspace ownership before submitting", async () => {
    const database = openInMemoryDatabase();
    const accounts = new AccountRepository(database.connection);
    const workspace = accounts.getOrCreateDefaultWorkspace();
    const jobId = "5e27ec8e-82ba-4efb-9bb8-90bbce37a226";
    const job = {
      id: jobId,
      workspaceId: workspace.id,
      accountId: "cf8e60b1-99a1-4fbd-aebd-2a8342576d5b",
      channelDraftId: "6b7f79e9-8cb9-42c0-ae3e-342c0de2c79d",
      renderedPackageHash: "hidden-internal-value",
      idempotencyKey: "hidden-internal-value",
      status: "draft_created" as const,
      lifecycleStatus: "ready" as const,
      remoteUrl: "https://i.cnblogs.com/EditPosts.aspx?postid=123",
      remoteContentId: "123",
      statusNote: "博客园草稿已创建。",
      errorMessage: "private internal detail",
      statusSource: "system" as const,
      createdAt: "2026-10-24T00:00:00.000Z",
      updatedAt: "2026-10-24T00:00:00.000Z"
    };
    const draft = {
      id: "6b7f79e9-8cb9-42c0-ae3e-342c0de2c79d",
      workspaceId: workspace.id,
      accountId: job.accountId,
      projectId: null,
      sourceRelativePath: "posts/test.md",
      generationMode: "source" as const,
      title: "Test",
      markdown: "# Test",
      author: "",
      digest: "",
      coverSource: "",
      status: "approved" as const,
      createdAt: "2026-10-24T00:00:00.000Z",
      updatedAt: "2026-10-24T00:00:00.000Z"
    };
    const confirmPublish = vi.fn(async () => ({ ...job, status: "published" as const, lifecycleStatus: "published" as const }));
    const createPublishJob = vi.fn(() => job);
    const deleteDraft = vi.fn(() => 1);
    const channelService = {
      getJob: vi.fn(() => job),
      confirmPublish,
      listDrafts: vi.fn(() => [draft]),
      createPublishJob,
      deleteDraft: vi.fn(() => 1)
    };
    const publishingServices = { cnblogsChannels: channelService } as unknown as ContentFerryPublishingServices;
      const makeServer = (capabilities: Array<"publishing:read" | "publishing:confirm" | "publishing:prepare">) => {
      const sessions = new RuntimeSessionManager({
        runtimeVersion: "0.4.0",
        runtimeInstanceId: "5e27ec8e-82ba-4efb-9bb8-90bbce37a226",
        databaseSchemaVersion: 14,
        workspaceExists: (id) => id === workspace.id,
        capabilitiesForClient: () => capabilities
      });
      const clientId = `publishing-client-${servers.length}`;
      const token = sessions.handshake({
        client: { id: clientId, kind: "deepseek-harness-plugin", version: "0.1.0", protocol: { minimum: 1, maximum: 1 } },
        workspaceId: workspace.id,
        bootstrapCredential: sessions.issueBootstrapCredential(clientId)
      }).sessionToken;
      const server = Fastify({ logger: false });
      servers.push(server);
      registerRuntimePublishingRoutes(server, sessions, {
        accounts,
        contentProjects: { require: vi.fn() } as never,
        contentSources: {} as never,
        publishingServices
      });
      return { server, headers: { authorization: `Bearer ${token}` } };
    };

    try {
      const readOnly = makeServer(["publishing:read"]);
      const denied = await readOnly.server.inject({
        method: "POST",
        url: `${RUNTIME_API_PREFIX}/publishing/cnblogs/jobs/${jobId}/confirm`,
        headers: readOnly.headers,
        payload: { confirmed: true }
      });
      expect(denied.statusCode).toBe(403);
      expect(confirmPublish).not.toHaveBeenCalled();

      const confirmer = makeServer(["publishing:read", "publishing:confirm"]);
      const preparer = makeServer(["publishing:read", "publishing:prepare"]);
      const deleteDraft = await preparer.server.inject({
        method: "DELETE",
        url: `${RUNTIME_API_PREFIX}/publishing/cnblogs/drafts/${draft.id}`,
        headers: preparer.headers,
        payload: { confirmed: true }
      });
      expect(deleteDraft.statusCode).toBe(204);
      expect(channelService.deleteDraft).toHaveBeenCalledExactlyOnceWith(draft.id);
      const unconfirmedDeleteDraft = await preparer.server.inject({
        method: "DELETE",
        url: `${RUNTIME_API_PREFIX}/publishing/cnblogs/drafts/${draft.id}`,
        headers: preparer.headers,
        payload: {}
      });
      expect(unconfirmedDeleteDraft.statusCode).toBe(400);
      expect(channelService.deleteDraft).toHaveBeenCalledTimes(1);
      channelService.listDrafts.mockReturnValueOnce([]);
      const crossWorkspaceDraftDelete = await preparer.server.inject({
        method: "DELETE",
        url: `${RUNTIME_API_PREFIX}/publishing/cnblogs/drafts/${draft.id}`,
        headers: preparer.headers,
        payload: { confirmed: true }
      });
      expect(crossWorkspaceDraftDelete.statusCode).toBe(404);
      expect(channelService.deleteDraft).toHaveBeenCalledTimes(1);
      const draftJobUrl = `${RUNTIME_API_PREFIX}/publishing/cnblogs/drafts/${draft.id}/jobs`;
      const missingJobConfirmation = await preparer.server.inject({
        method: "POST",
        url: draftJobUrl,
        headers: preparer.headers,
        payload: { categories: [], tags: [] }
      });
      expect(missingJobConfirmation.statusCode).toBe(400);
      expect(createPublishJob).not.toHaveBeenCalled();
      const explicitlyConfirmedJob = await preparer.server.inject({
        method: "POST",
        url: draftJobUrl,
        headers: preparer.headers,
        payload: { confirmed: true, categories: [], tags: [] }
      });
      expect(explicitlyConfirmedJob.statusCode).toBe(201);
      expect(createPublishJob).toHaveBeenCalledOnce();

      const missingConfirmation = await confirmer.server.inject({
        method: "POST",
        url: `${RUNTIME_API_PREFIX}/publishing/cnblogs/jobs/${jobId}/confirm`,
        headers: confirmer.headers,
        payload: { confirmed: false }
      });
      expect(missingConfirmation.statusCode).toBe(400);
      expect(confirmPublish).not.toHaveBeenCalled();

      const crossWorkspace = { ...job, workspaceId: "another-workspace" };
      channelService.getJob.mockReturnValueOnce(crossWorkspace as typeof job);
      const crossWorkspaceRequest = await confirmer.server.inject({
        method: "POST",
        url: `${RUNTIME_API_PREFIX}/publishing/cnblogs/jobs/${jobId}/confirm`,
        headers: confirmer.headers,
        payload: { confirmed: true }
      });
      expect(crossWorkspaceRequest.statusCode).toBe(404);
      expect(confirmPublish).not.toHaveBeenCalled();

      const confirmed = await confirmer.server.inject({
        method: "POST",
        url: `${RUNTIME_API_PREFIX}/publishing/cnblogs/jobs/${jobId}/confirm`,
        headers: confirmer.headers,
        payload: { confirmed: true }
      });
      expect(confirmed.statusCode).toBe(200);
      expect(confirmed.json()).toMatchObject({ job: { id: jobId, status: "published" }, operationUncertain: false });
      expect(confirmed.body).not.toContain("hidden-internal-value");
      expect(confirmed.body).not.toContain("private internal detail");
      expect(confirmPublish).toHaveBeenCalledOnce();
    } finally {
      database.close();
    }
  });

  it("keeps Juejin Harness drafts source-based and gates private-draft creation and publication", async () => {
    const database = openInMemoryDatabase();
    const accounts = new AccountRepository(database.connection);
    const workspace = accounts.getOrCreateDefaultWorkspace();
    const account = accounts.createAccount({ workspaceId: workspace.id, platform: "juejin", displayName: "Juejin test" });
    const draftId = "6b7f79e9-8cb9-42c0-ae3e-342c0de2c79d";
    const jobId = "5e27ec8e-82ba-4efb-9bb8-90bbce37a226";
    const draft = {
      id: draftId,
      workspaceId: workspace.id,
      accountId: account.id,
      projectId: null,
      sourceRelativePath: "posts/test.md",
      generationMode: "source" as const,
      title: "Test",
      markdown: "# Test",
      author: "",
      digest: "",
      coverSource: "",
      suggestedCategoryId: "6809637769959178254",
      suggestedTagIds: ["tag-1"],
      status: "approved" as const,
      createdAt: "2026-10-24T00:00:00.000Z",
      updatedAt: "2026-10-24T00:00:00.000Z"
    };
    const job = {
      id: jobId,
      workspaceId: workspace.id,
      accountId: account.id,
      channelDraftId: draftId,
      renderedPackageHash: "internal-hash",
      idempotencyKey: "internal-key",
      status: "draft_created" as const,
      lifecycleStatus: "ready" as const,
      remoteUrl: "https://juejin.cn/editor/drafts/123",
      remoteContentId: "123",
      statusNote: "掘金草稿已创建。",
      errorMessage: null,
      statusSource: "system" as const,
      createdAt: "2026-10-24T00:00:00.000Z",
      updatedAt: "2026-10-24T00:00:00.000Z"
    };
    const createFromSource = vi.fn(async () => draft);
    const deleteDraft = vi.fn(() => 1);
    const listTags = vi.fn(async () => [{ id: "tag-1", name: "工程" }]);
    const createPublishJob = vi.fn(() => job);
    const confirmPublish = vi.fn(async () => ({ ...job, status: "published" as const, lifecycleStatus: "published" as const }));
    const juejinChannels = {
      createFromSource,
      deleteDraft,
      listTags,
      listDrafts: vi.fn(() => [draft]),
      saveDraft: vi.fn(() => draft),
      approveDraft: vi.fn(() => draft),
      createPublishJob,
      listJobs: vi.fn(() => [job]),
      getJob: vi.fn(() => job),
      getDraftForJob: vi.fn(() => draft),
      confirmPublish,
      recordSubmission: vi.fn(() => job),
      correctStatus: vi.fn(() => job)
    };
    const sessions = new RuntimeSessionManager({
      runtimeVersion: "0.4.0",
      runtimeInstanceId: jobId,
      databaseSchemaVersion: 14,
      workspaceExists: (id) => id === workspace.id,
      capabilitiesForClient: () => ["publishing:read", "publishing:prepare", "publishing:confirm"]
    });
    const clientId = "juejin-runtime-client";
    const token = sessions.handshake({
      client: { id: clientId, kind: "deepseek-harness-plugin", version: "0.1.0", protocol: { minimum: 1, maximum: 1 } },
      workspaceId: workspace.id,
      bootstrapCredential: sessions.issueBootstrapCredential(clientId)
    }).sessionToken;
    const server = Fastify({ logger: false });
    servers.push(server);
    registerRuntimeJuejinPublishingRoutes(server, sessions, {
      accounts,
      contentProjects: { require: vi.fn() } as never,
      contentSources: {} as never,
      publishingServices: { juejinChannels } as unknown as ContentFerryPublishingServices
    });
    const headers = { authorization: `Bearer ${token}` };
    const draftUrl = `${RUNTIME_API_PREFIX}/publishing/juejin/drafts`;

    try {
      const rejectedRewrite = await server.inject({
        method: "POST",
        url: draftUrl,
        headers,
        payload: { accountId: account.id, sourceRelativePath: draft.sourceRelativePath, generationMode: "rewrite" }
      });
      expect(rejectedRewrite.statusCode).toBe(400);
      expect(createFromSource).not.toHaveBeenCalled();
      const sourceDraft = await server.inject({
        method: "POST",
        url: draftUrl,
        headers,
        payload: { accountId: account.id, sourceRelativePath: draft.sourceRelativePath, generationMode: "source" }
      });
      expect(sourceDraft.statusCode).toBe(201);
      expect(createFromSource).toHaveBeenCalledWith({ accountId: account.id, relativePath: draft.sourceRelativePath, generationMode: "source" });

      const tags = await server.inject({ method: "GET", url: `${RUNTIME_API_PREFIX}/publishing/juejin/tags/${account.id}`, headers });
      expect(tags.statusCode).toBe(200);
      expect(tags.json()).toEqual({ tags: [{ id: "tag-1", name: "工程" }] });
      const withoutDeleteConfirmation = await server.inject({ method: "DELETE", url: `${draftUrl}/${draftId}`, headers });
      expect(withoutDeleteConfirmation.statusCode).toBe(400);
      expect(deleteDraft).not.toHaveBeenCalled();
      const confirmedDelete = await server.inject({ method: "DELETE", url: `${draftUrl}/${draftId}`, headers, payload: { confirmed: true } });
      expect(confirmedDelete.statusCode).toBe(204);
      expect(deleteDraft).toHaveBeenCalledExactlyOnceWith(draftId);

      const jobUrl = `${draftUrl}/${draftId}/jobs`;
      const withoutPrivateDraftConfirmation = await server.inject({ method: "POST", url: jobUrl, headers, payload: { tagIds: ["tag-1"] } });
      expect(withoutPrivateDraftConfirmation.statusCode).toBe(400);
      expect(createPublishJob).not.toHaveBeenCalled();
      const withPrivateDraftConfirmation = await server.inject({ method: "POST", url: jobUrl, headers, payload: { confirmed: true, categoryId: "6809637769959178254", tagIds: ["tag-1"] } });
      expect(withPrivateDraftConfirmation.statusCode).toBe(201);
      expect(createPublishJob).toHaveBeenCalledWith(draftId, { categoryId: "6809637769959178254", tagIds: ["tag-1"] });

      const withoutFinalConfirmation = await server.inject({ method: "POST", url: `${RUNTIME_API_PREFIX}/publishing/juejin/jobs/${jobId}/confirm`, headers, payload: { confirmed: false } });
      expect(withoutFinalConfirmation.statusCode).toBe(400);
      expect(confirmPublish).not.toHaveBeenCalled();
      const withFinalConfirmation = await server.inject({ method: "POST", url: `${RUNTIME_API_PREFIX}/publishing/juejin/jobs/${jobId}/confirm`, headers, payload: { confirmed: true } });
      expect(withFinalConfirmation.statusCode).toBe(200);
      expect(confirmPublish).toHaveBeenCalledOnce();
      expect(withFinalConfirmation.body).not.toContain("internal-hash");
      expect(withFinalConfirmation.body).not.toContain("internal-key");
    } finally {
      database.close();
    }
  });

  it("requires separate explicit confirmation for WeChat private drafts and public submission", async () => {
    const database = openInMemoryDatabase();
    const accounts = new AccountRepository(database.connection);
    const workspace = accounts.getOrCreateDefaultWorkspace();
    const account = accounts.createAccount({ workspaceId: workspace.id, platform: "wechat_official", displayName: "公众号" });
    const jobId = "5e27ec8e-82ba-4efb-9bb8-90bbce37a226";
    const job = {
      id: jobId, workspaceId: workspace.id, accountId: account.id, projectId: null,
      sourceRelativePath: "posts/test.md", mode: "draft" as const, title: "Test", draftMediaId: "private-media-id",
      publishId: null, messageId: null, status: "draft_ready" as const, errorMessage: null,
      statusSource: "system" as const, statusNote: null, declareOriginal: true, enableReward: false,
      isAiGenerated: true, collectionName: "Harness 实测", createdAt: "2026-10-24T00:00:00.000Z", updatedAt: "2026-10-24T00:00:00.000Z"
    };
    const createSourceDraft = vi.fn(async () => job);
    const createProjectDraft = vi.fn(async () => job);
    const testConnection = vi.fn(async () => ({ connected: true as const, expiresAt: "2026-10-24T01:00:00.000Z" }));
    const listImageMaterials = vi.fn(async () => ({ totalCount: 1, items: [{ mediaId: "media-1", name: "cover", updatedAt: "2026-10-24T00:00:00.000Z", url: null }] }));
    const getImageMaterial = vi.fn(async () => ({ bytes: Buffer.from("image"), mimeType: "image/png" }));
    const deleteJob = vi.fn();
    const startBrowserAssistedPublishing = vi.fn(() => ({ ...job, status: "browser_editing" as const }));
    const callbackService = {
      verify: vi.fn((_accountId: string, signature: string) => signature === "signed"),
      accept: vi.fn()
    };
    const submit = vi.fn(async () => ({ ...job, mode: "publish" as const, status: "submitted" as const }));
    const correctStatus = vi.fn(() => ({ ...job, status: "published" as const }));
    const wechat = {
      createSourceDraft, createProjectDraft, testConnection, listImageMaterials, getImageMaterial, deleteJob, startBrowserAssistedPublishing,
      list: vi.fn(() => [job]), findJob: vi.fn((id: string) => id === jobId ? job : null), submit, correctStatus
    };
    const sessions = new RuntimeSessionManager({
      runtimeVersion: "0.4.0", runtimeInstanceId: jobId, databaseSchemaVersion: 14,
      workspaceExists: (id) => id === workspace.id || id === "wechat-other-workspace",
      capabilitiesForClient: () => ["accounts:read", "publishing:read", "publishing:prepare", "publishing:confirm"]
    });
    const clientId = "wechat-runtime-client";
    const token = sessions.handshake({
      client: { id: clientId, kind: "deepseek-harness-plugin", version: "0.1.0", protocol: { minimum: 1, maximum: 1 } },
      workspaceId: workspace.id,
      bootstrapCredential: sessions.issueBootstrapCredential(clientId)
    }).sessionToken;
    database.connection.prepare("INSERT INTO workspaces (id, display_name, timezone, created_at) VALUES (?, ?, ?, ?)")
      .run("wechat-other-workspace", "Other workspace", "Asia/Shanghai", "2026-10-24T00:00:00.000Z");
    const otherClientId = "wechat-other-workspace-client";
    const otherToken = sessions.handshake({
      client: { id: otherClientId, kind: "deepseek-harness-plugin", version: "0.1.0", protocol: { minimum: 1, maximum: 1 } },
      workspaceId: "wechat-other-workspace",
      bootstrapCredential: sessions.issueBootstrapCredential(otherClientId)
    }).sessionToken;
    const server = Fastify({ logger: false });
    servers.push(server);
    registerRuntimeContentRoutes(server, sessions, {
      accounts,
      contentProjects: {} as never,
      contentSources: {} as never
    } as never);
    registerRuntimeWechatPublishingRoutes(server, sessions, {
      accounts,
      contentProjects: { require: vi.fn(() => ({ workspaceId: workspace.id })) } as never,
      contentSources: {} as never,
      publishingServices: { wechat, wechatCallbacks: callbackService } as unknown as ContentFerryPublishingServices
    });
    const headers = { authorization: `Bearer ${token}` };
    const otherHeaders = { authorization: `Bearer ${otherToken}` };
    const draftsUrl = `${RUNTIME_API_PREFIX}/publishing/wechat/drafts`;
    try {
      const rejectedDraft = await server.inject({ method: "POST", url: draftsUrl, headers, payload: { accountId: account.id, sourceRelativePath: "posts/test.md" } });
      expect(rejectedDraft.statusCode).toBe(400);
      expect(createSourceDraft).not.toHaveBeenCalled();
      const confirmedDraft = await server.inject({ method: "POST", url: draftsUrl, headers, payload: { accountId: account.id, sourceRelativePath: "posts/test.md", confirmed: true } });
      expect(confirmedDraft.statusCode).toBe(201);
      expect(createSourceDraft).toHaveBeenCalledWith(expect.objectContaining({ accountId: account.id, relativePath: "posts/test.md" }));
      expect(confirmedDraft.body).not.toContain("private-media-id");
      expect(confirmedDraft.json()).toMatchObject({ declareOriginal: true, enableReward: false, isAiGenerated: true, collectionName: "Harness 实测" });

      const projectDraft = await server.inject({ method: "POST", url: draftsUrl, headers, payload: { accountId: account.id, projectId: jobId, confirmed: true } });
      expect(projectDraft.statusCode).toBe(201);
      expect(createProjectDraft).toHaveBeenCalledWith(expect.objectContaining({ accountId: account.id, projectId: jobId }));
      const connection = await server.inject({ method: "POST", url: `${RUNTIME_API_PREFIX}/publishing/wechat/accounts/${account.id}/test`, headers, payload: {} });
      expect(connection.statusCode).toBe(200);
      expect(testConnection).toHaveBeenCalledExactlyOnceWith(account.id);
      const credentialStatus = await server.inject({ method: "GET", url: `${RUNTIME_API_PREFIX}/accounts/${account.id}/credentials`, headers });
      expect(credentialStatus.json().localCallbackUrl).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:\\d+/wechat/callback/${account.id}$`, "u"));
      const materials = await server.inject({ method: "GET", url: `${RUNTIME_API_PREFIX}/publishing/wechat/accounts/${account.id}/materials/images?offset=0&count=20`, headers });
      expect(materials.statusCode).toBe(200);
      expect(listImageMaterials).toHaveBeenCalledWith(account.id, 0, 20);
      const otherWorkspaceMaterials = await server.inject({ method: "GET", url: `${RUNTIME_API_PREFIX}/publishing/wechat/accounts/${account.id}/materials/images`, headers: otherHeaders });
      expect(otherWorkspaceMaterials.statusCode).toBe(404);
      expect(listImageMaterials).toHaveBeenCalledOnce();
      const materialData = await server.inject({ method: "GET", url: `${RUNTIME_API_PREFIX}/publishing/wechat/accounts/${account.id}/materials/images/media-1/data`, headers });
      expect(materialData.statusCode).toBe(200);
      expect(materialData.json()).toEqual({ dataUrl: "data:image/png;base64,aW1hZ2U=" });
      expect(getImageMaterial).toHaveBeenCalledExactlyOnceWith(account.id, "media-1");
      const callbackUrl = `/wechat/callback/${account.id}?signature=signed&timestamp=1&nonce=2`;
      const callbackChallenge = await server.inject({ method: "GET", url: `${callbackUrl}&echostr=challenge` });
      expect(callbackChallenge.statusCode).toBe(200);
      expect(callbackChallenge.body).toBe("challenge");
      const invalidCallbackChallenge = await server.inject({ method: "GET", url: `/wechat/callback/${account.id}?signature=invalid&timestamp=1&nonce=2&echostr=challenge` });
      expect(invalidCallbackChallenge.statusCode).toBe(403);
      expect(invalidCallbackChallenge.body).toBe("invalid signature");
      const callbackEvent = await server.inject({ method: "POST", url: callbackUrl, headers: { "content-type": "text/xml" }, payload: "<xml><Event>publishjobfinish</Event></xml>" });
      expect(callbackEvent.statusCode).toBe(200);
      expect(callbackEvent.body).toBe("success");
      expect(callbackService.accept).toHaveBeenCalledExactlyOnceWith(account.id, "signed", "1", "2", "<xml><Event>publishjobfinish</Event></xml>");

      const rejectedPublish = await server.inject({ method: "POST", url: `${RUNTIME_API_PREFIX}/publishing/wechat/jobs/${jobId}/confirm`, headers, payload: { confirmed: false, mode: "publish" } });
      expect(rejectedPublish.statusCode).toBe(400);
      expect(submit).not.toHaveBeenCalled();
      const confirmedPublish = await server.inject({ method: "POST", url: `${RUNTIME_API_PREFIX}/publishing/wechat/jobs/${jobId}/confirm`, headers, payload: { confirmed: true, mode: "publish" } });
      expect(confirmedPublish.statusCode).toBe(200);
      expect(submit).toHaveBeenCalledWith(jobId, "publish");
      const otherWorkspaceJob = await server.inject({ method: "GET", url: `${RUNTIME_API_PREFIX}/publishing/wechat/jobs/${jobId}`, headers: otherHeaders });
      expect(otherWorkspaceJob.statusCode).toBe(404);

      const rejectedCorrection = await server.inject({ method: "POST", url: `${RUNTIME_API_PREFIX}/publishing/wechat/jobs/${jobId}/correction`, headers, payload: {
        status: "draft_ready", reason: "已核对账号和草稿标题", draftMediaId: "private-media-id"
      } });
      expect(rejectedCorrection.statusCode).toBe(400);
      const recoveredDraft = await server.inject({ method: "POST", url: `${RUNTIME_API_PREFIX}/publishing/wechat/jobs/${jobId}/correction`, headers, payload: {
        confirmed: true, status: "draft_ready", reason: "已核对账号和草稿标题", draftMediaId: "private-media-id"
      } });
      expect(recoveredDraft.statusCode).toBe(200);
      expect(correctStatus).toHaveBeenCalledWith(jobId, "draft_ready", "已核对账号和草稿标题", "private-media-id");
      expect(recoveredDraft.body).not.toContain("private-media-id");

      const assisted = await server.inject({ method: "POST", url: `${RUNTIME_API_PREFIX}/publishing/wechat/jobs/${jobId}/browser-assist`, headers, payload: { confirmed: true } });
      expect(assisted.statusCode).toBe(200);
      expect(assisted.json()).toMatchObject({ declareOriginal: true, enableReward: false, isAiGenerated: true, collectionName: "Harness 实测" });
      expect(assisted.body).not.toContain("private-media-id");
      expect(startBrowserAssistedPublishing).toHaveBeenCalledExactlyOnceWith(jobId);
      const unconfirmedDelete = await server.inject({ method: "DELETE", url: `${RUNTIME_API_PREFIX}/publishing/wechat/jobs/${jobId}`, headers });
      expect(unconfirmedDelete.statusCode).toBe(400);
      const confirmedDelete = await server.inject({ method: "DELETE", url: `${RUNTIME_API_PREFIX}/publishing/wechat/jobs/${jobId}`, headers, payload: { confirmed: true } });
      expect(confirmedDelete.statusCode).toBe(204);
      expect(deleteJob).toHaveBeenCalledExactlyOnceWith(jobId);
    } finally {
      database.close();
    }
  });

  it("requires confirmation before 51CTO's single-shot submit and blocks retry while uncertain", async () => {
    const database = openInMemoryDatabase();
    const accounts = new AccountRepository(database.connection);
    const workspace = accounts.getOrCreateDefaultWorkspace();
    const account = accounts.createAccount({ workspaceId: workspace.id, platform: "51cto", displayName: "51CTO" });
    const draftId = "6b7f79e9-8cb9-42c0-ae3e-342c0de2c79d";
    const jobId = "5e27ec8e-82ba-4efb-9bb8-90bbce37a226";
    const draft = {
      id: draftId, workspaceId: workspace.id, accountId: account.id, projectId: null,
      sourceRelativePath: "posts/test.md", generationMode: "source" as const, title: "Test",
      markdown: "# Test", author: "", digest: "", coverSource: "", status: "approved" as const,
      createdAt: "2026-10-24T00:00:00.000Z", updatedAt: "2026-10-24T00:00:00.000Z"
    };
    const job = {
      id: jobId, workspaceId: workspace.id, accountId: account.id, channelDraftId: draftId,
      renderedPackageHash: "internal-hash", idempotencyKey: "internal-key", status: "queued" as const,
      lifecycleStatus: "queued" as const, remoteUrl: null, remoteContentId: null, statusNote: null,
      errorMessage: null, statusSource: "system" as const, pid: "176", cateId: "200", tags: [], blogType: "1",
      createdAt: "2026-10-24T00:00:00.000Z", updatedAt: "2026-10-24T00:00:00.000Z"
    };
    const createPublishJob = vi.fn(() => job);
    const confirmPublish = vi.fn(async () => job);
    const correctStatus = vi.fn(() => ({ ...job, status: "failed" as const }));
    const deleteDraft = vi.fn(() => 1);
    const channels = {
      listDrafts: vi.fn(() => [draft]), getDraftForJob: vi.fn(() => draft), getJob: vi.fn(() => job),
      createPublishJob, deleteDraft, confirmPublish, correctStatus, listJobs: vi.fn(() => [job]),
      createFromSource: vi.fn(async () => draft), saveDraft: vi.fn(() => draft), approveDraft: vi.fn(() => draft)
    };
    const sessions = new RuntimeSessionManager({
      runtimeVersion: "0.4.0", runtimeInstanceId: jobId, databaseSchemaVersion: 14,
      workspaceExists: (id) => id === workspace.id,
      capabilitiesForClient: () => ["publishing:read", "publishing:prepare", "publishing:confirm"]
    });
    const clientId = "51cto-runtime-client";
    const token = sessions.handshake({
      client: { id: clientId, kind: "deepseek-harness-plugin", version: "0.1.0", protocol: { minimum: 1, maximum: 1 } },
      workspaceId: workspace.id,
      bootstrapCredential: sessions.issueBootstrapCredential(clientId)
    }).sessionToken;
    const server = Fastify({ logger: false });
    servers.push(server);
    registerRuntimeFiftyoneCtoPublishingRoutes(server, sessions, {
      accounts,
      contentProjects: { require: vi.fn() } as never,
      contentSources: {} as never,
      publishingServices: { fiftyoneCtoChannels: channels, publishTasks: { listEvents: vi.fn(() => []) } } as unknown as ContentFerryPublishingServices
    });
    const headers = { authorization: `Bearer ${token}` };
    try {
      const url = `${RUNTIME_API_PREFIX}/publishing/51cto/drafts/${draftId}/jobs`;
      const unconfirmed = await server.inject({ method: "POST", url, headers, payload: { pid: "176", cateId: "200" } });
      expect(unconfirmed.statusCode).toBe(400);
      expect(createPublishJob).not.toHaveBeenCalled();
      const confirmed = await server.inject({ method: "POST", url, headers, payload: { confirmed: true, pid: "176", cateId: "200", tags: ["Go"], blogType: "1" } });
      expect(confirmed.statusCode).toBe(201);
      expect(createPublishJob).toHaveBeenCalledWith(draftId, { pid: "176", cateId: "200", tags: ["Go"], blogType: "1" });
      expect(confirmed.body).not.toContain("internal-hash");

      const deleteUrl = `${RUNTIME_API_PREFIX}/publishing/51cto/drafts/${draftId}`;
      const unconfirmedDelete = await server.inject({ method: "DELETE", url: deleteUrl, headers });
      expect(unconfirmedDelete.statusCode).toBe(400);
      expect(deleteDraft).not.toHaveBeenCalled();
      const confirmedDelete = await server.inject({ method: "DELETE", url: deleteUrl, headers, payload: { confirmed: true } });
      expect(confirmedDelete.statusCode).toBe(204);
      expect(deleteDraft).toHaveBeenCalledExactlyOnceWith(draftId);

      (channels.getJob as ReturnType<typeof vi.fn>).mockReturnValue({ ...job, status: "needs_manual_reconciliation" });
      const retry = await server.inject({ method: "POST", url: `${RUNTIME_API_PREFIX}/publishing/51cto/jobs/${jobId}/retry`, headers, payload: { confirmed: true } });
      expect(retry.statusCode).toBe(409);
      expect(confirmPublish).not.toHaveBeenCalled();
    } finally {
      database.close();
    }
  });
});
