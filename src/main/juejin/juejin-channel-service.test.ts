import fs from "node:fs";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountRepository } from "../accounts/account-repository";
import type { ModelProvider } from "../ai/model-provider";
import { ContentSourceService } from "../content/content-source-service";
import { openInMemoryDatabase, type AppDatabase } from "../db/database";
import type { CredentialVault } from "../security/credential-vault";
import { JUEJIN_MAX_TAGS } from "../../shared/juejin-tags";
import { JuejinChannelService, type JuejinPublishJob } from "./juejin-channel-service";

const testVault: CredentialVault = {
  encrypt: (value) => Buffer.from(`encrypted:${value}`),
  decrypt: (value) => value.toString().replace("encrypted:", "")
};

interface ApiCall {
  endpoint: string;
  url: string;
  body: string;
}

function apiResponse(data: unknown, errNo = 0, errMsg = ""): Response {
  return new Response(JSON.stringify({ err_no: errNo, err_msg: errMsg, data }), {
    status: 200,
    headers: { "content-type": "application/json" }
  });
}

function createApiFetcher(handlers: Record<string, (call: ApiCall) => Response | Error>): { fetcher: typeof fetch; calls: ApiCall[] } {
  const calls: ApiCall[] = [];
  const fetcher = (async (input: unknown, init: RequestInit | undefined) => {
    const body = String(init?.body ?? "");
    const url = String(input);
    const endpoint = /\/(?:content|tag)_api\/v1\/([^?]+)/.exec(url)?.[1] ?? "";
    const call = { endpoint, url, body };
    calls.push(call);
    const handler = handlers[endpoint];
    if (!handler) throw new Error(`Unexpected Juejin endpoint: ${endpoint}`);
    const result = handler(call);
    if (result instanceof Error) throw result;
    return result;
  }) as unknown as typeof fetch;
  return { fetcher, calls };
}

function defaultHandlers(overrides: Partial<Record<string, (call: ApiCall) => Response | Error>> = {}) {
  return {
    "article_draft/create": () => apiResponse({ id: "draft-123", article_id: "article-123" }),
    "article/publish": () => apiResponse({ article_id: "article-123", draft_id: "draft-123" }),
    "article_draft/detail": () => apiResponse({
      article_draft: {
        article_info: { article_id: "article-123", title: "标题", draft_id: "draft-123" }
      }
    }),
    "article/list_by_user": () => apiResponse([]),
    ...overrides
  };
}

async function waitForJob(
  service: JuejinChannelService,
  jobId: string,
  status: string,
  timeoutMs = 4000
): Promise<JuejinPublishJob> {
  const deadline = Date.now() + timeoutMs;
  let last = service.getJob(jobId);
  while (Date.now() < deadline) {
    last = service.getJob(jobId);
    if (last.status === status) return last;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`等待 ${status} 超时；当前 ${last.status}；note=${last.statusNote}；error=${last.errorMessage}`);
}

describe("JuejinChannelService", () => {
  let database: AppDatabase | undefined;
  let sourceDirectory: string | undefined;

  afterEach(() => {
    vi.unstubAllGlobals();
    database?.close();
    if (sourceDirectory) {
      try { fs.rmSync(sourceDirectory, { recursive: true, force: true }); }
      catch { /* ignore */ }
    }
    database = undefined;
    sourceDirectory = undefined;
  });

  function setupHarness(handlers: Record<string, (call: ApiCall) => Response | Error> = defaultHandlers(), providerOverride?: ModelProvider) {
    const { fetcher, calls } = createApiFetcher(handlers);
    database = openInMemoryDatabase();
    const accounts = new AccountRepository(database.connection);
    const workspace = accounts.getOrCreateDefaultWorkspace();
    sourceDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "contentferry-juejin-svc-"));
    const articleDirectory = path.join(sourceDirectory, "posts", "source");
    fs.mkdirSync(path.join(articleDirectory, "assets"), { recursive: true });
    fs.writeFileSync(path.join(articleDirectory, "index.md"), [
      "---",
      "title: 主稿标题",
      "created: '2026-08-01 10:00:00'",
      "tags: []",
      "publish: false",
      "---",
      "",
      "# 主稿标题",
      "",
      "主稿正文内容。"
    ].join("\n"), "utf8");
    const contentSources = new ContentSourceService(database.connection);
    contentSources.setSource(workspace.id, sourceDirectory);
    const account = accounts.createAccount({
      workspaceId: workspace.id,
      platform: "juejin",
      displayName: "掘金测试号",
      externalAccountId: "juejin-user"
    });
    accounts.saveCredential(account.id, "juejin_cookie", "sessionid=abc; passport_csrf_token=xyz", testVault);
    accounts.saveCredential(account.id, "juejin_aid", "2608", testVault);
    accounts.saveCredential(account.id, "juejin_uuid", "uuid-123", testVault);
    const provider = providerOverride ?? {
      generateStructured: async () => ({
        value: { title: "适配后的标题", markdown: "# 适配后的标题\n\n适配后的独立正文。" }
      })
    } as unknown as ModelProvider;
    const service = new JuejinChannelService(database.connection, accounts, testVault, contentSources, provider, undefined, fetcher);
    return { database, accounts, workspace, sourceDirectory, contentSources, account, provider, service, calls };
  }

  it("creates a channel draft, saves edits and freezes it for publishing", async () => {
    const { account, service } = setupHarness();
    const draft = await service.createFromSource({ accountId: account.id, relativePath: "posts/source/index.md", generationMode: "source" });

    expect(draft.title).toBe("主稿标题");
    expect(draft.status).toBe("draft");
    expect(draft.accountId).toBe(account.id);

    const saved = service.saveDraft(draft.id, {
      title: "改写后的标题",
      markdown: "# 改写后的标题\n\n改写后的正文。",
      digest: "一句摘要",
      coverSource: "https://example.com/cover.png"
    });
    expect(saved.title).toBe("改写后的标题");
    expect(saved.markdown).toContain("改写后的正文");
    expect(saved.digest).toBe("一句摘要");
    expect(saved.coverSource).toBe("https://example.com/cover.png");

    const approved = service.approveDraft(saved.id);
    expect(approved.status).toBe("approved");
  });

  it("rejects drafts containing WeChat promotion", async () => {
    const { account, service } = setupHarness();
    const draft = await service.createFromSource({ accountId: account.id, relativePath: "posts/source/index.md", generationMode: "source" });
    expect(() => service.saveDraft(draft.id, {
      title: "违规标题",
      markdown: "# 违规标题\n\n关注公众号获取更多。"
    })).toThrow(/公众号引流/);
  });

  it("soft deletes a channel draft while retaining its publish history", async () => {
    const { account, service, database: db } = setupHarness();
    const draft = await service.createFromSource({ accountId: account.id, relativePath: "posts/source/index.md", generationMode: "source" });
    const approved = service.approveDraft(draft.id);
    const job = service.createPublishJob(approved.id, { categoryId: "6809637769959178254", tagIds: ["tag-1"] });

    expect(service.deleteDraft(approved.id)).toBe(1);
    expect(service.listDrafts(approved.workspaceId, account.id)).toHaveLength(0);
    expect(service.getJob(job.id).id).toBe(job.id);
    expect((db.connection.prepare("SELECT COUNT(*) AS count FROM juejin_publish_job_events WHERE job_id = ?").get(job.id) as { count: number }).count).toBeGreaterThan(0);
  });

  it("recommends category and tags from official lists via AI, constraining to valid ids", async () => {
    const tagHandler = () => apiResponse([
      { tag: { tag_id: "tag-1", tag_name: "Docker" } },
      { tag: { tag_id: "tag-2", tag_name: "Kubernetes" } },
      { tag: { tag_id: "tag-3", tag_name: "前端" } }
    ]);
    const provider = {
      generateStructured: async (req: { prompt: string }) => {
        expect(req.prompt).toContain("Docker");
        expect(req.prompt).toContain("可选分类");
        return { value: { categoryId: "6809637769959178254", tagIds: ["tag-1", "tag-1", "tag-2"] } };
      }
    } as unknown as ModelProvider;
    const { account, service } = setupHarness({ ...defaultHandlers(), "query_tag_list": tagHandler }, provider);

    const recommendation = await service.recommendPublishOptions(account.id, {
      title: "用 Docker 部署 Kubernetes 集群",
      markdown: "# 用 Docker 部署 Kubernetes 集群\n\n容器编排实践。"
    });

    expect(recommendation.categoryId).toBe("6809637769959178254");
    // 重复 tag id 归一化，避免相同标签在 UI 出现两次并在一次移除时一起消失。
    expect(recommendation.tagIds).toEqual(["tag-1", "tag-2"]);
  });

  it("caps the AI tag recommendation at the Juejin platform limit of 3 tags", async () => {
    const tagHandler = () => apiResponse([
      { tag: { tag_id: "tag-1", tag_name: "Docker" } },
      { tag: { tag_id: "tag-2", tag_name: "Kubernetes" } },
      { tag: { tag_id: "tag-3", tag_name: "云原生" } },
      { tag: { tag_id: "tag-4", tag_name: "容器" } },
      { tag: { tag_id: "tag-5", tag_name: "运维" } }
    ]);
    const provider = {
      generateStructured: async () => ({
        value: { categoryId: "6809637769959178254", tagIds: ["tag-1", "tag-2", "tag-3", "tag-4", "tag-5"] }
      })
    } as unknown as ModelProvider;
    const { account, service } = setupHarness({ ...defaultHandlers(), "query_tag_list": tagHandler }, provider);

    const recommendation = await service.recommendPublishOptions(account.id, {
      title: "用 Docker 部署 Kubernetes 集群",
      markdown: "# 用 Docker 部署 Kubernetes 集群\n\n容器编排实践。"
    });

    // 掘金接口最多接受 3 个标签；AI 即便返回更多也必须截断，否则创建草稿会被拒绝。
    expect(recommendation.tagIds).toEqual(["tag-1", "tag-2", "tag-3"]);
    expect(recommendation.tagIds.length).toBe(JUEJIN_MAX_TAGS);
  });

  it("falls back to deterministic inference when the model is unavailable", async () => {
    const tagHandler = () => apiResponse([
      { tag: { tag_id: "tag-3", tag_name: "前端" } }
    ]);
    const provider = {
      generateStructured: async () => { throw new Error("模型不可用"); }
    } as unknown as ModelProvider;
    const { account, service } = setupHarness({ ...defaultHandlers(), "query_tag_list": tagHandler }, provider);

    const recommendation = await service.recommendPublishOptions(account.id, {
      title: "一段与任何官方标签都无关的内容",
      markdown: "# 一段与任何官方标签都无关的内容\n\n纯散文。"
    });

    // 模型失败时回退到确定性分类（无关键词命中 → 代码人生），标签为空数组。
    expect(recommendation.categoryId).toBe("6809637776263217160");
    expect(recommendation.tagIds).toEqual([]);
  });

  it("stores the AI recommendation on the channel draft after creation", async () => {
    const tagHandler = () => apiResponse([
      { tag: { tag_id: "tag-1", tag_name: "Docker" } },
      { tag: { tag_id: "tag-2", tag_name: "Kubernetes" } }
    ]);
    const provider = {
      generateStructured: async (req: { prompt: string }) => {
        if (req.prompt.includes("可选分类")) {
          return { value: { categoryId: "6809637769959178254", tagIds: ["tag-1", "tag-2"] } };
        }
        return { value: { title: "适配后的标题", markdown: "# 适配后的标题\n\n正文。" } };
      }
    } as unknown as ModelProvider;
    const { account, service } = setupHarness({ ...defaultHandlers(), "query_tag_list": tagHandler }, provider);

    const draft = await service.createFromSource({ accountId: account.id, relativePath: "posts/source/index.md", generationMode: "rewrite" });
    const deadline = Date.now() + 1000;
    let updated = service.listDrafts(draft.workspaceId, account.id).find((candidate) => candidate.id === draft.id)!;
    while (Date.now() < deadline && updated.suggestedTagIds.length === 0) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      updated = service.listDrafts(draft.workspaceId, account.id).find((candidate) => candidate.id === draft.id)!;
    }
    expect(updated.suggestedCategoryId).toBe("6809637769959178254");
    expect(updated.suggestedTagIds).toEqual(["tag-1", "tag-2"]);
  });

  it("returns a source draft without waiting for slow AI tag recommendation", async () => {
    let markRecommendationStarted!: () => void;
    let releaseRecommendation!: () => void;
    const recommendationStarted = new Promise<void>((resolve) => { markRecommendationStarted = resolve; });
    const provider = {
      generateStructured: async (req: { prompt: string }) => {
        if (!req.prompt.includes("可选分类")) return { value: { title: "适配后的标题", markdown: "# 适配后的标题\n\n正文。" } };
        markRecommendationStarted();
        await new Promise<void>((resolve) => { releaseRecommendation = resolve; });
        return { value: { categoryId: "6809637769959178254", tagIds: ["tag-1"] } };
      }
    } as unknown as ModelProvider;
    const { account, service } = setupHarness({
      ...defaultHandlers(),
      "query_tag_list": () => apiResponse([{ tag: { tag_id: "tag-1", tag_name: "Docker" } }])
    }, provider);

    const creation = service.createFromSource({ accountId: account.id, relativePath: "posts/source/index.md", generationMode: "source" });
    await recommendationStarted;
    const returnedBeforeRecommendation = await Promise.race([
      creation.then(() => true),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 100))
    ]);
    releaseRecommendation();

    const draft = await creation;
    expect(returnedBeforeRecommendation).toBe(true);
    expect(draft.status).toBe("draft");
  });


  it("creates an idempotent publish job that reaches draft_created", async () => {
    const { account, service, calls, database: db } = setupHarness();
    const draft = await service.createFromSource({ accountId: account.id, relativePath: "posts/source/index.md", generationMode: "source" });
    const approved = service.approveDraft(draft.id);

    const first = service.createPublishJob(approved.id);
    expect(first.status).toBe("queued");
    expect(first.lifecycleStatus).toBe("queued");

    await waitForJob(service, first.id, "draft_created");

    // 同一渠道稿、同一内容再次创建任务：返回同一个任务（幂等）。
    const again = service.createPublishJob(approved.id);
    expect(again.id).toBe(first.id);

    const job = await waitForJob(service, first.id, "draft_created");
    expect(job.lifecycleStatus).toBe("ready");
    expect(job.remoteContentId).toBe("draft-123");
    expect(job.remoteUrl).toContain("https://juejin.cn/editor/drafts?id=draft-123");
    expect(job.errorMessage).toBeNull();

    // 幂等：后台只调用了一次 article_draft/create（没有重复创建掘金草稿）。
    const creates = calls.filter((call) => call.endpoint === "article_draft/create");
    expect(creates).toHaveLength(1);
  });

  it("does not reuse a terminal job and generates a retry idempotency key", async () => {
    const { account, service, calls } = setupHarness();
    const draft = await service.createFromSource({ accountId: account.id, relativePath: "posts/source/index.md", generationMode: "source" });
    const approved = service.approveDraft(draft.id);

    const first = service.createPublishJob(approved.id);
    await waitForJob(service, first.id, "draft_created");
    await service.confirmPublish(first.id);
    const published = service.getJob(first.id);
    expect(published.status).toBe("published");
    expect(published.lifecycleStatus).toBe("published");

    // 已发布任务不再复用；新任务使用带 retry 后缀的幂等键重新走两段式。
    const retry = service.createPublishJob(approved.id);
    expect(retry.id).not.toBe(first.id);
    expect(retry.idempotencyKey).toContain(":retry:");
    const retryJob = await waitForJob(service, retry.id, "draft_created");
    expect(retryJob.id).not.toBe(first.id);
    expect(calls.filter((call) => call.endpoint === "article_draft/create")).toHaveLength(2);
  });

  it("blocks blind retry while uncertain and reuses a verified existing remote draft", async () => {
    const { account, service, calls } = setupHarness();
    const draft = await service.createFromSource({ accountId: account.id, relativePath: "posts/source/index.md", generationMode: "source" });
    const approved = service.approveDraft(draft.id);
    const first = service.createPublishJob(approved.id, { tagIds: ["tag-1"] });
    await waitForJob(service, first.id, "draft_created");

    service.recordSubmission(first.id, {
      remoteUrl: null,
      remoteContentId: null,
      state: "needs_manual_reconciliation",
      reason: "平台结果需要核对"
    });
    expect(() => service.createPublishJob(approved.id, { tagIds: ["tag-1"] })).toThrow(/先核对平台/);

    service.correctStatus(first.id, "failed", "已在掘金后台确认未发布");
    const retry = service.createPublishJob(approved.id, { tagIds: ["tag-1"] });
    expect(retry.id).toBe(first.id);
    expect(retry.status).toBe("draft_created");
    expect(calls.filter((call) => call.endpoint === "article_draft/create")).toHaveLength(1);
  });

  it("locks a private draft create when the request outcome is uncertain", async () => {
    const handlers = defaultHandlers({
      "article_draft/create": () => new TypeError("socket closed after request dispatch")
    });
    const { account, service, calls } = setupHarness(handlers);
    const draft = await service.createFromSource({ accountId: account.id, relativePath: "posts/source/index.md", generationMode: "source" });
    const approved = service.approveDraft(draft.id);
    const job = service.createPublishJob(approved.id);
    const result = await waitForJob(service, job.id, "needs_manual_reconciliation");
    expect(result.statusNote).toContain("请先核对掘金后台");
    expect(() => service.createPublishJob(approved.id)).toThrow(/先核对平台/);
    expect(calls.filter((call) => call.endpoint === "article_draft/create")).toHaveLength(1);
  });

  it("enforces the UNIQUE constraint on idempotency_key at the database level", async () => {
    const { account, service, database: db } = setupHarness();
    const draft = await service.createFromSource({ accountId: account.id, relativePath: "posts/source/index.md", generationMode: "source" });
    const approved = service.approveDraft(draft.id);
    const job = service.createPublishJob(approved.id);

    expect(() => {
      db.connection.prepare(`INSERT INTO juejin_publish_jobs
        (id, workspace_id, account_id, channel_draft_id, rendered_package_hash, idempotency_key, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'draft_creating', ?, ?)`)
        .run(randomUUID(), job.workspaceId, job.accountId, job.channelDraftId, job.renderedPackageHash,
          job.idempotencyKey, new Date().toISOString(), new Date().toISOString());
    }).toThrow(/UNIQUE/);
  });

  it("drives the full lifecycle draft_creating → draft_created → confirming → published", async () => {
    const { account, service, calls, database: db } = setupHarness();
    const draft = await service.createFromSource({ accountId: account.id, relativePath: "posts/source/index.md", generationMode: "source" });
    const approved = service.approveDraft(draft.id);
    const job = service.createPublishJob(approved.id);
    await waitForJob(service, job.id, "draft_created");

    const confirming = await service.confirmPublish(job.id);
    expect(confirming.status).toBe("published");

    const published = service.getJob(job.id);
    expect(published.status).toBe("published");
    expect(published.remoteUrl).toBe("https://juejin.cn/post/article-123");
    expect(published.remoteContentId).toBe("draft-123");

    const lifecycleStatuses = (db.connection.prepare("SELECT new_status FROM publish_lifecycle_events WHERE job_id = ? ORDER BY created_at, rowid").all(job.id) as Array<{ new_status: string }>)
      .map((event) => event.new_status);
    expect(lifecycleStatuses).not.toContain("waiting_user");
    expect(lifecycleStatuses).toContain("submitting");

    const endpoints = calls.map((call) => call.endpoint);
    expect(endpoints.indexOf("article_draft/create")).toBeLessThan(endpoints.indexOf("article/publish"));
  });

  it("sends the juejin draft payload with string category, string-array tags and external cover", async () => {
    const { account, service, calls } = setupHarness();
    const draft = await service.createFromSource({ accountId: account.id, relativePath: "posts/source/index.md", generationMode: "source" });
    // 合规摘要（≥50 字）：验证已提供摘要时原样透传、不触发自动补足。
    const compliantDigest = "摘要透传验证：这是一段超过五十字长度的掘金摘要内容，用于确认当作者已提供合规摘要时系统不会再从正文自动补足原文应完整出现在 brief_content 字段中。";
    const saved = service.saveDraft(draft.id, {
      title: "掘金分类测试",
      markdown: "# 掘金分类测试\n\n正文",
      digest: compliantDigest
    });
    const approved = service.approveDraft(saved.id);
    const job = service.createPublishJob(approved.id, {
      categoryId: "6809637771511070734", // 开发工具
      tagIds: ["7467857238494020000", "6809641073527226000"] // AI编程 / OpenAI
    });
    await waitForJob(service, job.id, "draft_created");

    const create = calls.find((call) => call.endpoint === "article_draft/create")!;
    const body = JSON.parse(create.body) as Record<string, unknown>;
    expect(body.title).toBe("掘金分类测试");
    // 掘金 title 已单独提交，正文不再重复携带首行 "# 标题"。
    expect(body.mark_content).not.toContain("掘金分类测试");
    expect(body.mark_content).toContain("正文");
    expect(body.brief_content).toBe(compliantDigest);
    expect(body.category_id).toBe("6809637771511070734");
    expect(body.tag_ids).toEqual(["7467857238494020000", "6809641073527226000"]);
    expect(body.cover_image).toBe("");
    expect(body.edit_type).toBe(10);
    expect(body.html_content).toBe("deprecated");
  });

  it("pads a too-short digest with body text up to the 50-character minimum", async () => {
    const { account, service, calls } = setupHarness();
    const draft = await service.createFromSource({ accountId: account.id, relativePath: "posts/source/index.md", generationMode: "source" });
    const saved = service.saveDraft(draft.id, {
      title: "摘要补全长测试",
      markdown: "# 摘要补全长测试\n\n这是一段足够长的正文内容，用于验证当作者撰写的摘要字数不足五十个字符时，系统会从正文中自动截取并补足到掘金要求的最低摘要长度，避免公开环节被服务端以参数错误拒绝。",
      digest: "短摘要"
    });
    const approved = service.approveDraft(saved.id);
    const job = service.createPublishJob(approved.id);
    await waitForJob(service, job.id, "draft_created");

    const create = calls.find((call) => call.endpoint === "article_draft/create")!;
    const body = JSON.parse(create.body) as Record<string, unknown>;
    expect((body.brief_content as string).length).toBeGreaterThanOrEqual(50);
    expect(body.brief_content).toContain("短摘要");
  });

  it("falls back to body text when the digest is empty", async () => {
    const { account, service, calls } = setupHarness();
    const draft = await service.createFromSource({ accountId: account.id, relativePath: "posts/source/index.md", generationMode: "source" });
    const saved = service.saveDraft(draft.id, {
      title: "空摘要回退测试",
      markdown: "# 空摘要回退测试\n\n当作者没有撰写任何摘要时，系统应当从正文首段截取足够长度的文本作为摘要，以满足掘金平台对摘要字数的最低要求，保证文章能够成功公开而不会因摘要过短而失败。",
      digest: ""
    });
    const approved = service.approveDraft(saved.id);
    const job = service.createPublishJob(approved.id);
    await waitForJob(service, job.id, "draft_created");

    const create = calls.find((call) => call.endpoint === "article_draft/create")!;
    const body = JSON.parse(create.body) as Record<string, unknown>;
    expect((body.brief_content as string).length).toBeGreaterThanOrEqual(50);
    expect(body.brief_content).toContain("系统应当从正文首段截取");
  });

  it("clamps tag_ids to the 3-tag platform limit when creating the remote draft", async () => {
    const { account, service, calls } = setupHarness();
    const draft = await service.createFromSource({ accountId: account.id, relativePath: "posts/source/index.md", generationMode: "source" });
    const saved = service.saveDraft(draft.id, {
      title: "掘金标签上限测试",
      markdown: "# 掘金标签上限测试\n\n正文"
    });
    const approved = service.approveDraft(saved.id);
    // 即便上游（旧草稿的 AI 推荐等）传来超过上限的标签，发布前也必须截断，
    // 否则掘金接口会直接拒绝："您最多可以为文章添加3个标签"。
    const job = service.createPublishJob(approved.id, {
      categoryId: "6809637771511070734",
      tagIds: ["tag-1", "tag-2", "tag-3", "tag-4", "tag-5"]
    });
    await waitForJob(service, job.id, "draft_created");

    const create = calls.find((call) => call.endpoint === "article_draft/create")!;
    const body = JSON.parse(create.body) as Record<string, unknown>;
    expect(body.tag_ids).toEqual(["tag-1", "tag-2", "tag-3"]);
  });

  it("moves to needs_credentials when credentials are missing and recovers after configuration", async () => {
    const { account, service, accounts } = setupHarness();
    const draft = await service.createFromSource({ accountId: account.id, relativePath: "posts/source/index.md", generationMode: "source" });
    const approved = service.approveDraft(draft.id);
    // 重建一个未配置凭据的账号。
    const unconfigured = accounts.createAccount({
      workspaceId: approved.workspaceId,
      platform: "juejin",
      displayName: "未配置掘金"
    });
    const secondDraft = await service.createFromSource({ accountId: unconfigured.id, relativePath: "posts/source/index.md", generationMode: "source" });
    const secondApproved = service.approveDraft(secondDraft.id);
    const job = service.createPublishJob(secondApproved.id);
    const blocked = await waitForJob(service, job.id, "needs_credentials");
    expect(blocked.errorMessage).toContain("尚未配置 Cookie");

    // 用户补上凭据后重新触发：同一任务恢复执行。
    accounts.saveCredential(unconfigured.id, "juejin_cookie", "sessionid=abc; passport_csrf_token=xyz", testVault);
    accounts.saveCredential(unconfigured.id, "juejin_aid", "2608", testVault);
    accounts.saveCredential(unconfigured.id, "juejin_uuid", "uuid-123", testVault);
    const retried = service.createPublishJob(secondApproved.id);
    expect(retried.id).toBe(job.id);
    await waitForJob(service, job.id, "draft_created");
  });

  it("moves to failed when the API rejects the draft creation (err_no != 0)", async () => {
    const { account, service } = setupHarness(defaultHandlers({
      "article_draft/create": () => apiResponse(null, 2, "参数错误")
    }));
    const draft = await service.createFromSource({ accountId: account.id, relativePath: "posts/source/index.md", generationMode: "source" });
    const approved = service.approveDraft(draft.id);
    const job = service.createPublishJob(approved.id);
    const failed = await waitForJob(service, job.id, "failed");
    expect(failed.errorMessage).toContain("参数错误");
  });

  it("requires platform reconciliation after an uncertain remote draft request", async () => {
    let createFails = true;
    const { account, service, calls } = setupHarness(defaultHandlers({
      "article_draft/create": () => {
        if (createFails) throw new Error("ECONNREFUSED");
        return apiResponse({ id: "draft-456", article_id: "article-456" });
      }
    }));
    const draft = await service.createFromSource({ accountId: account.id, relativePath: "posts/source/index.md", generationMode: "source" });
    const approved = service.approveDraft(draft.id);

    const job = service.createPublishJob(approved.id);
    const uncertain = await waitForJob(service, job.id, "needs_manual_reconciliation");
    expect(uncertain.statusNote).toContain("请先核对掘金后台");
    expect(() => service.createPublishJob(approved.id)).toThrow(/先核对平台/);

    // 网络恢复后重试：同一任务重新走草稿创建。
    createFails = false;
    service.correctStatus(job.id, "failed", "已在掘金后台确认没有创建草稿");
    const retried = service.createPublishJob(approved.id);
    expect(retried.id).toBe(job.id);
    await waitForJob(service, job.id, "draft_created");
    expect(calls.filter((call) => call.endpoint === "article_draft/create")).toHaveLength(2);
  });

  it("moves to needs_manual_reconciliation when publish fails after the draft exists", async () => {
    const { account, service, calls } = setupHarness(defaultHandlers({
      "article/publish": () => apiResponse(null, 500, "publish internal error")
    }));
    const draft = await service.createFromSource({ accountId: account.id, relativePath: "posts/source/index.md", generationMode: "source" });
    const approved = service.approveDraft(draft.id);
    const job = service.createPublishJob(approved.id);
    await waitForJob(service, job.id, "draft_created");

    const result = await service.confirmPublish(job.id);
    expect(result.status).toBe("needs_manual_reconciliation");
    expect(result.statusNote).toContain("草稿已创建，但公开失败");
    expect(result.remoteContentId).toBe("draft-123"); // 草稿仍保留，可人工校正
    expect(calls.some((call) => call.endpoint === "article/publish")).toBe(true);
  });

  it("records a manual submission receipt for a reconciled publish", async () => {
    const { account, service } = setupHarness();
    const draft = await service.createFromSource({ accountId: account.id, relativePath: "posts/source/index.md", generationMode: "source" });
    const approved = service.approveDraft(draft.id);
    const job = service.createPublishJob(approved.id);
    await waitForJob(service, job.id, "draft_created");

    const recorded = service.recordSubmission(job.id, {
      remoteUrl: "https://juejin.cn/post/article-999",
      remoteContentId: "draft-999",
      state: "published"
    });
    expect(recorded.status).toBe("published");
    expect(recorded.remoteUrl).toBe("https://juejin.cn/post/article-999");
    expect(recorded.statusNote).toContain("已发布");
  });

  it("supports manual correction that only updates the local record", async () => {
    const { account, service, calls } = setupHarness(defaultHandlers({
      "article/publish": () => apiResponse(null, 500, "publish internal error")
    }));
    const draft = await service.createFromSource({ accountId: account.id, relativePath: "posts/source/index.md", generationMode: "source" });
    const approved = service.approveDraft(draft.id);
    const job = service.createPublishJob(approved.id);
    await waitForJob(service, job.id, "draft_created");
    await service.confirmPublish(job.id);

    const beforeCalls = calls.length;
    const corrected = service.correctStatus(job.id, "published", "已在掘金后台核实发布成功");
    expect(corrected.status).toBe("published");
    expect(corrected.statusNote).toBeNull();
    expect(corrected.errorMessage).toBeNull();
    expect(calls.length).toBe(beforeCalls);
  });

  it("keeps external image URLs untouched (external-link strategy, no upload endpoint)", async () => {
    const { account, service, calls } = setupHarness();
    const draft = await service.createFromSource({ accountId: account.id, relativePath: "posts/source/index.md", generationMode: "source" });
    const saved = service.saveDraft(draft.id, {
      title: "外链图测试",
      markdown: "# 外链图测试\n\n![远程图](https://img.example.com/diagram.png)",
      coverSource: "https://img.example.com/cover.png"
    });
    const approved = service.approveDraft(saved.id);
    const job = service.createPublishJob(approved.id);
    await waitForJob(service, job.id, "draft_created");

    const create = calls.find((call) => call.endpoint === "article_draft/create")!;
    const body = JSON.parse(create.body) as Record<string, unknown>;
    expect(body.mark_content).toContain("https://img.example.com/diagram.png");
    expect(body.cover_image).toBe("https://img.example.com/cover.png");
    // 掘金写端点不需要签名，也不调用任何上传端点。
    expect(calls.some((call) => /upload|image/i.test(call.endpoint))).toBe(false);
  });

  it("fails the publish job when local image upload throws (no base64 fallback)", async () => {
    const { account, service, calls } = setupHarness();
    const assetsDir = path.join(sourceDirectory!, "posts", "source", "assets");
    fs.writeFileSync(path.join(assetsDir, "local.png"), Buffer.from("local-png-bytes", "utf8"));
    const draft = await service.createFromSource({ accountId: account.id, relativePath: "posts/source/index.md", generationMode: "source" });
    const saved = service.saveDraft(draft.id, {
      title: "本地图上传失败测试",
      markdown: "# 本地图上传失败测试\n\n![本地图](./assets/local.png)\n",
      coverSource: ""
    });
    const approved = service.approveDraft(saved.id);
    const job = service.createPublishJob(approved.id);
    const failed = await waitForJob(service, job.id, "failed");

    // 旧语义：失败回退 base64 → draft_created、正文含 data:image/png;base64,
    // 新语义：失败 → 整体 failed，不再调用掘金发布接口，正文保留原路径。
    expect(failed.errorMessage).toMatch(/本地图片上传掘金图床失败/);
    expect(failed.errorMessage).toContain("./assets/local.png");
    expect(failed.statusNote ?? "").toMatch(/本地图片上传掘金图床失败/);
    expect(calls.some((call) => call.endpoint === "article_draft/create")).toBe(false);
    // 文章正文未替换为 data URI（回退路径已删除）。
    expect((failed as JuejinPublishJob & { markdown?: string }).markdown ?? "").not.toContain("data:image/png;base64,");
  });

  it("rejects drafts whose markdown already exceeds the content length limit at save time", async () => {
    // saveDraft 是 markdown 进入 executePublish 之前的本地校验门，逻辑与掘金服务端
    // 字数上限（JUJIN_MAX_MARK_CONTENT_CHARS = 100_000）保持一致——本测试断言这条
    // 校验存在且生效。inliner 在新版本只做 URL 替换（不内联 base64），不再放大
    // markdown 长度，所以"inliner 处理后超长"路径已被消除（见 690cfa5 与本次
    // 删除 base64 兜底后的代码）。
    const { account, service } = setupHarness();
    const draft = await service.createFromSource({ accountId: account.id, relativePath: "posts/source/index.md", generationMode: "source" });
    const oversize = `${"内容".repeat(50_001)}`;
    expect(() => service.saveDraft(draft.id, {
      title: "超长正文测试",
      markdown: oversize,
      coverSource: ""
    })).toThrow(/掘金/);
  });
});
