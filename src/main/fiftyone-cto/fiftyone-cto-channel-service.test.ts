import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountRepository } from "../accounts/account-repository";
import type { ModelProvider } from "../ai/model-provider";
import { ContentSourceService } from "../content/content-source-service";
import { openInMemoryDatabase, type AppDatabase } from "../db/database";
import type { CredentialVault } from "../security/credential-vault";
import { FiftyoneCtoChannelService, type FiftyoneCtoPublishJob } from "./fiftyone-cto-channel-service";
import { CTOClient } from "./fiftyone-cto-client";

const testVault: CredentialVault = {
  encrypt: (value) => Buffer.from(`encrypted:${value}`),
  decrypt: (value) => value.toString().replace("encrypted:", "")
};

interface PublishCall {
  url: string;
  method: string;
  body?: string;
}

const SIGN_URL = "https://blog.51cto.com/getUploadSign";
const CONFIG_URL = "https://blog.51cto.com/getUploadConfig";
const COS_URL = "https://51cto-edu-image-1253198479.cos.ap-beijing.myqcloud.com";

function makeSignResponse(): Response {
  return new Response(JSON.stringify({ code: 0, msg: "success", data: { url: "https://s2.51cto.com/", sign: "sig" } }), {
    status: 200,
    headers: { "content-type": "application/json" }
  });
}

function makeConfigResponse(key: string): Response {
  return new Response(
    JSON.stringify({
      code: 0,
      msg: "success",
      data: {
        url: COS_URL,
        fields: {
          key,
          policy: "policy",
          "x-amz-algorithm": "AWS4-HMAC-SHA256",
          "x-amz-signature": "sig",
          "x-amz-credential": "AKID/20260830/ap-beijing/s3/aws4_request",
          "X-Amz-Date": "20260830T134341Z"
        }
      }
    }),
    { status: 200, headers: { "content-type": "application/json" } }
  );
}

function cosOkResponse(): Response {
  return new Response(null, { status: 204 });
}

function createFiftyoneCtoFetcher(publishBlogId = "999999", { failImageUpload = false, failPublishNetwork = false }: { failImageUpload?: boolean; failPublishNetwork?: boolean } = {}): { fetcher: typeof fetch; calls: PublishCall[] } {
  const calls: PublishCall[] = [];
  const fetcher = (async (input: unknown, init?: RequestInit) => {
    const url = typeof input === "string" ? input : (input as Request).url;
    const method = init?.method ?? "GET";
    const body = init?.body !== undefined ? String(init.body) : undefined;
    calls.push({ url, method, body });
    if (url.includes("old=1")) {
      // 发布页：返回包含 CSRF token 的 HTML。
      return new Response(
        '<html><head><meta name="csrf-token" content="TOKEN123"></head>' +
        "<body><script>pid: '176'</script><script>cate_id: '200'</script></body></html>",
        { status: 200, headers: { "content-type": "text/html" } }
      );
    }
    if (url === SIGN_URL) {
      return failImageUpload ? new Response("login", { status: 302 }) : makeSignResponse();
    }
    if (url === CONFIG_URL) {
      return failImageUpload ? new Response("login", { status: 302 }) : makeConfigResponse("images/blog/front/202608/uploaded.png");
    }
    if (url === COS_URL) {
      return failImageUpload ? new Response("bad", { status: 400 }) : cosOkResponse();
    }
    if (failPublishNetwork) throw new TypeError("socket closed after publish dispatch");
    // 发布接口：返回成功 JSON。
    return new Response(JSON.stringify({ status: 1, data: { blog_id: publishBlogId } }), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  }) as unknown as typeof fetch;
  return { fetcher, calls };
}

async function waitForJob(
  service: FiftyoneCtoChannelService,
  jobId: string,
  status: string,
  timeoutMs = 4000
): Promise<FiftyoneCtoPublishJob> {
  const deadline = Date.now() + timeoutMs;
  let last = service.getJob(jobId);
  while (Date.now() < deadline) {
    last = service.getJob(jobId);
    if (last.status === status) return last;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`等待 ${status} 超时；当前 ${last.status}；note=${last.statusNote}；error=${last.errorMessage}`);
}

describe("FiftyoneCtoChannelService", () => {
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

  function setupHarness(withCookie = true, fetchOptions: { failImageUpload?: boolean; failPublishNetwork?: boolean } = {}) {
    const { fetcher, calls } = createFiftyoneCtoFetcher("999999", fetchOptions);
    database = openInMemoryDatabase();
    const accounts = new AccountRepository(database.connection);
    const workspace = accounts.getOrCreateDefaultWorkspace();
    sourceDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "contentferry-51cto-svc-"));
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
      platform: "51cto",
      displayName: "51CTO 测试号",
      externalAccountId: "51cto-test"
    });
    if (withCookie) {
      accounts.saveCredential(account.id, "fiftyone_cto_cookie", "sess=abc123; uid=123", testVault);
    }
    const provider = {
      generateStructured: async () => ({
        value: { title: "适配后的标题", markdown: "# 适配后的标题\n\n适配后的独立正文。" }
      })
    } as unknown as ModelProvider;
    const service = new FiftyoneCtoChannelService(database.connection, accounts, testVault, contentSources, provider, undefined, fetcher);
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
      author: "文渡",
      digest: "一句摘要",
      coverSource: "./assets/cover.png"
    });
    expect(saved.title).toBe("改写后的标题");
    expect(saved.markdown).toContain("改写后的正文");
    expect(saved.author).toBe("文渡");
    expect(saved.digest).toBe("一句摘要");
    expect(saved.coverSource).toBe("./assets/cover.png");

    const approved = service.approveDraft(saved.id);
    expect(approved.status).toBe("approved");
  });

  it("locks a 51CTO submission after a dispatched request loses its response", async () => {
    const { account, service, calls } = setupHarness(true, { failPublishNetwork: true });
    const draft = await service.createFromSource({ accountId: account.id, relativePath: "posts/source/index.md", generationMode: "source" });
    const approved = service.approveDraft(draft.id);
    const job = service.createPublishJob(approved.id);
    const result = await waitForJob(service, job.id, "needs_manual_reconciliation");
    expect(result.statusNote).toContain("结果不确定");
    await expect(service.confirmPublish(job.id)).rejects.toThrow(/先核对平台/);
    expect(service.getJob(job.id).status).toBe("needs_manual_reconciliation");
    expect(calls.filter((call) => call.url === CTOClient.PUBLISH_URL)).toHaveLength(1);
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
    const job = service.createPublishJob(approved.id);

    expect(service.deleteDraft(approved.id)).toBe(1);
    expect(service.listDrafts(approved.workspaceId, account.id)).toHaveLength(0);
    expect(service.getJob(job.id).id).toBe(job.id);
    expect((db.connection.prepare("SELECT COUNT(*) AS count FROM fiftyone_cto_publish_job_events WHERE job_id = ?").get(job.id) as { count: number }).count).toBeGreaterThan(0);
  });

  it("single-shot publish creates a job then reaches published with remote URL", async () => {
    const { account, service, calls } = setupHarness();
    const draft = await service.createFromSource({ accountId: account.id, relativePath: "posts/source/index.md", generationMode: "source" });
    const approved = service.approveDraft(draft.id);

    const job = service.createPublishJob(approved.id);
    expect(job.status).toBe("queued");
    expect(job.lifecycleStatus).toBe("queued");

    const published = await waitForJob(service, job.id, "published");
    expect(published.remoteUrl).toBe("https://blog.51cto.com/u_123/999999");
    expect(published.remoteContentId).toBe("999999");
    expect(published.lifecycleStatus).toBe("published");
    expect(published.errorMessage).toBeNull();

    // 单步发布：先抓发布页（CSRF），再 POST 发布接口。
    const pageCalls = calls.filter((call) => call.url.includes("old=1"));
    const publishCalls = calls.filter((call) => call.url === CTOClient.PUBLISH_URL);
    expect(pageCalls).toHaveLength(1);
    expect(publishCalls).toHaveLength(1);
    expect(publishCalls[0].method).toBe("POST");
  });

  it("falls back to needs_credentials when the 51CTO cookie is missing", async () => {
    const { account, service } = setupHarness(false);
    const draft = await service.createFromSource({ accountId: account.id, relativePath: "posts/source/index.md", generationMode: "source" });
    const approved = service.approveDraft(draft.id);

    const job = service.createPublishJob(approved.id);
    const settled = await waitForJob(service, job.id, "needs_credentials");
    expect(settled.statusNote).toContain("Cookie");
    expect(settled.errorMessage).toContain("Cookie");
  });

  it("uploads local images to 51CTO COS during single-shot publish", async () => {
    const { account, service, calls } = setupHarness();
    // 准备带本地图片的主稿与资源文件。
    const articleDir = path.join(sourceDirectory!, "posts", "source", "with-image");
    fs.mkdirSync(path.join(articleDir, "assets"), { recursive: true });
    fs.writeFileSync(path.join(articleDir, "index.md"), [
      "---",
      "title: 带图文章",
      "created: '2026-08-01 10:00:00'",
      "tags: []",
      "publish: false",
      "---",
      "",
      "# 带图文章",
      "",
      "![图](./assets/x.png)"
    ].join("\n"), "utf8");
    fs.writeFileSync(path.join(articleDir, "assets", "x.png"), Buffer.from("fake-png-bytes"), "utf8");

    const draft = await service.createFromSource({ accountId: account.id, relativePath: "posts/source/with-image/index.md", generationMode: "source" });
    const approved = service.approveDraft(draft.id);
    const job = service.createPublishJob(approved.id);
    const published = await waitForJob(service, job.id, "published");

    expect(published.remoteUrl).toBe("https://blog.51cto.com/u_123/999999");
    // 本地图片应经 getUploadSign -> getUploadConfig -> COS POST 后替换为远程 URL。
    expect(calls.some((call) => call.url === SIGN_URL)).toBe(true);
    expect(calls.some((call) => call.url === CONFIG_URL)).toBe(true);
    expect(calls.some((call) => call.url === COS_URL && call.method === "POST")).toBe(true);
    const publishCall = calls.find((call) => call.url === CTOClient.PUBLISH_URL);
    expect(publishCall?.body).toBeDefined();
    expect(decodeURIComponent(publishCall!.body!)).toContain("https://s2.51cto.com/images/blog/front/202608/uploaded.png");
  });

  it("fails the whole publish when COS image upload fails (no base64 fallback)", async () => {
    const failSourceDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "contentferry-51cto-fail-"));
    const articleDir = path.join(failSourceDirectory, "posts", "source", "with-image-fail");
    fs.mkdirSync(path.join(articleDir, "assets"), { recursive: true });
    fs.writeFileSync(path.join(articleDir, "index.md"), [
      "---",
      "title: 带图文章",
      "created: '2026-08-01 10:00:00'",
      "tags: []",
      "publish: false",
      "---",
      "",
      "![图](./assets/x.png)"
    ].join("\n"), "utf8");
    fs.writeFileSync(path.join(articleDir, "assets", "x.png"), Buffer.from("fake-png-bytes"), "utf8");

    const { fetcher, calls } = createFiftyoneCtoFetcher("999999", { failImageUpload: true });
    database?.close();
    database = openInMemoryDatabase();
    const accounts = new AccountRepository(database.connection);
    const workspace = accounts.getOrCreateDefaultWorkspace();
    const cs = new ContentSourceService(database.connection);
    cs.setSource(workspace.id, failSourceDirectory);
    const testAccount = accounts.createAccount({ workspaceId: workspace.id, platform: "51cto", displayName: "fail", externalAccountId: "fail" });
    accounts.saveCredential(testAccount.id, "fiftyone_cto_cookie", "sess=abc123", testVault);
    const provider = {
      generateStructured: async () => ({ value: { title: "t", markdown: "# t\n\n正文。" } })
    } as unknown as ModelProvider;
    const failService = new FiftyoneCtoChannelService(database.connection, accounts, testVault, cs, provider, undefined, fetcher);

    const draft = await failService.createFromSource({ accountId: testAccount.id, relativePath: "posts/source/with-image-fail/index.md", generationMode: "source" });
    const approved = failService.approveDraft(draft.id);
    const job = failService.createPublishJob(approved.id);
    // 上传失败应整体发布失败，而不是回退成 base64 内联后照常发布。
    const failed = await waitForJob(failService, job.id, "failed");

    expect(failed.remoteUrl).toBeNull();
    // 不应再向 51CTO 发发布请求。
    const publishCall = calls.find((call) => call.url === CTOClient.PUBLISH_URL);
    expect(publishCall).toBeUndefined();
    // statusNote 必须暴露失败原因，且不得出现 base64 内联降级字样。
    expect(failed.statusNote ?? "").toMatch(/上传 51CTO 图床失败/);
    expect(failed.statusNote ?? "").not.toMatch(/图床上传失败回退/);
    expect(failed.statusNote ?? "").not.toMatch(/本地图片已内联/);
    expect(failed.errorMessage).toBeTruthy();

    fs.rmSync(failSourceDirectory, { recursive: true, force: true });
  });

  it("keeps image upload summary in statusNote when COS upload succeeds", async () => {
    const { account, service } = setupHarness();
    const articleDir = path.join(sourceDirectory!, "posts", "source", "with-image-ok");
    fs.mkdirSync(path.join(articleDir, "assets"), { recursive: true });
    fs.writeFileSync(path.join(articleDir, "index.md"), [
      "---",
      "title: 带图文章",
      "created: '2026-08-01 10:00:00'",
      "tags: []",
      "publish: false",
      "---",
      "",
      "# 带图文章",
      "",
      "![图](./assets/x.png)"
    ].join("\n"), "utf8");
    fs.writeFileSync(path.join(articleDir, "assets", "x.png"), Buffer.from("fake-png-bytes"), "utf8");

    const draft = await service.createFromSource({ accountId: account.id, relativePath: "posts/source/with-image-ok/index.md", generationMode: "source" });
    const approved = service.approveDraft(draft.id);
    const job = service.createPublishJob(approved.id);
    const published = await waitForJob(service, job.id, "published");

    expect(published.statusNote ?? "").toMatch(/本地图片已上传图床 1 张/);
  });

  it("persists pid/cateId/tags/blogType into the job row and the publish request", async () => {
    const { account, service, database, calls } = setupHarness();
    const draft = await service.createFromSource({ accountId: account.id, relativePath: "posts/source/index.md", generationMode: "source" });
    const approved = service.approveDraft(draft.id);

    const job = service.createPublishJob(approved.id, { pid: "176", cateId: "200", tags: ["前端", "React"], blogType: "2" });
    // 创建即反映发布参数（不依赖异步 executePublish 完成后才可见）。
    expect(job.pid).toBe("176");
    expect(job.cateId).toBe("200");
    expect(job.tags).toEqual(["前端", "React"]);
    expect(job.blogType).toBe("2");

    const published = await waitForJob(service, job.id, "published");
    expect(published.pid).toBe("176");
    expect(published.cateId).toBe("200");
    expect(published.tags).toEqual(["前端", "React"]);
    expect(published.blogType).toBe("2");

    // 落盘验证：重启 dev 进程后仍能从 DB 恢复（而不是只在内存 publishOptionsCache 里）。
    const row = database.connection.prepare(
      "SELECT pid, cate_id, tags, blog_type FROM fiftyone_cto_publish_jobs WHERE id = ?"
    ).get(job.id) as { pid: string; cate_id: string; tags: string; blog_type: string };
    expect(row.pid).toBe("176");
    expect(row.cate_id).toBe("200");
    expect(JSON.parse(row.tags)).toEqual(["前端", "React"]);
    expect(row.blog_type).toBe("2");

    // 发布请求体应携带这些参数（tag 用逗号拼接，pid/cate_id/blog_type 原样透传）。
    const publishCall = calls.find((call) => call.url === CTOClient.PUBLISH_URL);
    expect(publishCall?.body).toBeDefined();
    const body = decodeURIComponent(publishCall!.body!);
    expect(body).toContain("pid=176");
    expect(body).toContain("cate_id=200");
    expect(body).toContain("tag=前端,React");
    expect(body).toContain("blog_type=2");
  });

  it("restores publish options from DB after service reconstruction (cache miss)", async () => {
    const { account, service, database } = setupHarness();
    const draft = await service.createFromSource({ accountId: account.id, relativePath: "posts/source/index.md", generationMode: "source" });
    const approved = service.approveDraft(draft.id);
    const job = service.createPublishJob(approved.id, { pid: "176", cateId: "200", tags: ["Go"], blogType: "3" });
    await waitForJob(service, job.id, "published");

    // 模拟重启：新建 service（publishOptionsCache 为空），读同一个 DB 连接。
    // getJob 走 requireJob → mapJob，直接从 DB 行恢复发布参数。
    const accounts2 = new AccountRepository(database.connection);
    const cs2 = new ContentSourceService(database.connection);
    const provider2 = {
      generateStructured: async () => ({ value: { title: "t", markdown: "# t\n\n正文。" } })
    } as unknown as ModelProvider;
    const service2 = new FiftyoneCtoChannelService(database.connection, accounts2, testVault, cs2, provider2, undefined, undefined);
    const restored = service2.getJob(job.id);
    expect(restored.pid).toBe("176");
    expect(restored.cateId).toBe("200");
    expect(restored.tags).toEqual(["Go"]);
    expect(restored.blogType).toBe("3");
  });

  it("republishFromJobId reuses the previous published job's options and creates a new job", async () => {
    const { account, service } = setupHarness();
    const draft = await service.createFromSource({ accountId: account.id, relativePath: "posts/source/index.md", generationMode: "source" });
    const approved = service.approveDraft(draft.id);

    const first = service.createPublishJob(approved.id, { pid: "176", cateId: "200", tags: ["Go", "后端"], blogType: "3" });
    await waitForJob(service, first.id, "published");

    // 不带 options 再发一次：应复用旧任务参数、生成全新任务、并绕过 idempotency 命中。
    const second = service.createPublishJob(approved.id, undefined, first.id);
    expect(second.id).not.toBe(first.id);
    expect(second.pid).toBe("176");
    expect(second.cateId).toBe("200");
    expect(second.tags).toEqual(["Go", "后端"]);
    expect(second.blogType).toBe("3");

    await waitForJob(service, second.id, "published");
    expect(service.listJobs(second.workspaceId).filter((j) => j.channelDraftId === approved.id)).toHaveLength(2);
  });

  it("rejects republishFromJobId when the referenced job is not published", async () => {
    const { account, service } = setupHarness();
    const draft = await service.createFromSource({ accountId: account.id, relativePath: "posts/source/index.md", generationMode: "source" });
    const approved = service.approveDraft(draft.id);
    const job = service.createPublishJob(approved.id);
    await waitForJob(service, job.id, "published");
    service.correctStatus(job.id, "failed", "人工确认发布失败");

    expect(() => service.createPublishJob(approved.id, undefined, job.id)).toThrow(/已发布/);
  });
});
