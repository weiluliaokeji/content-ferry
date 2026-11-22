import { afterEach, describe, expect, it, vi } from "vitest";
import { loadSharedResearchSources, loadWechatImageMaterialData, request } from "./api";

describe("shared runtime research reads", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("loads the article editor's saved evidence through the authenticated runtime client", async () => {
    const sources = [{
      id: "source-1",
      title: "官方说明",
      url: "https://example.com/docs",
      excerpt: "已保存的网页正文摘录。",
      keyClaims: ["功能边界"],
      sourceType: "official" as const,
      adoptionStatus: "adopted" as const,
      retrievedAt: "2026-10-24T00:00:00.000Z",
      selected: true
    }];
    const runtimeRequest = vi.fn(async () => ({ sources }));
    vi.stubGlobal("window", { contentFerry: { runtimeRequest } } as unknown as Window);
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);

    await expect(loadSharedResearchSources("project-id")).resolves.toEqual(sources);
    expect(runtimeRequest).toHaveBeenCalledExactlyOnceWith(
      "GET",
      "/api/runtime/v1/projects/project-id/research",
      undefined
    );
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("Electron research source runtime migration", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("routes saved source registration and author decisions through the shared runtime", async () => {
    const projectId = "6b7f79e9-8cb9-42c0-ae3e-342c0de2c79d";
    const sourceId = "5e27ec8e-82ba-4efb-9bb8-90bbce37a226";
    const source = { id: sourceId, title: "临时资料", adoptionStatus: "pending_verification", selected: false };
    const runtimeRequest = vi.fn(async (_method: string, route: string) =>
      route.endsWith("/research") ? { sources: [source] } : { saved: true });
    vi.stubGlobal("window", { contentFerry: { runtimeRequest } } as unknown as Window);
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);

    const payload = { title: "临时资料", url: "https://example.com/source", excerpt: "摘录", keyClaims: ["主张"], adoptionStatus: "pending_verification" };
    await expect(request<{ sources: unknown[] }>(`/content-projects/${projectId}/research/sources`, {
      method: "POST", body: JSON.stringify(payload)
    })).resolves.toEqual({ sources: [source] });
    await expect(request<{ sources: unknown[] }>(`/content-projects/${projectId}/research/sources/${sourceId}`, {
      method: "PATCH", body: JSON.stringify({ adoptionStatus: "adopted" })
    })).resolves.toEqual({ sources: [source] });
    await request(`/content-projects/${projectId}/research/sources/${sourceId}`, {
      method: "PATCH", body: JSON.stringify({ adoptionStatus: "pending_verification" })
    });
    await request(`/content-projects/${projectId}/research/specified-sources/${sourceId}`, {
      method: "PATCH", body: JSON.stringify({ status: "verified", verificationNote: "核验完成", failureReason: "" })
    });
    await request(`/content-projects/${projectId}/research/sources/${sourceId}/split`, { method: "POST" });
    await request(`/content-projects/${projectId}/research/sources/${sourceId}/merge`, {
      method: "POST", body: JSON.stringify({ targetId: projectId })
    });

    expect(runtimeRequest.mock.calls).toEqual([
      ["POST", `/api/runtime/v1/projects/${projectId}/research/sources`, payload],
      ["GET", `/api/runtime/v1/projects/${projectId}/research`, undefined],
      ["PUT", `/api/runtime/v1/projects/${projectId}/research/sources/${sourceId}/review`, { adoptionStatus: "adopted", confirmed: true }],
      ["GET", `/api/runtime/v1/projects/${projectId}/research`, undefined],
      ["PUT", `/api/runtime/v1/projects/${projectId}/research/sources/${sourceId}/review`, { adoptionStatus: "pending_verification", confirmed: true }],
      ["GET", `/api/runtime/v1/projects/${projectId}/research`, undefined],
      ["PUT", `/api/runtime/v1/projects/${projectId}/research/specified-sources/${sourceId}`, { status: "verified", verificationNote: "核验完成", failureReason: "" }],
      ["GET", `/api/runtime/v1/projects/${projectId}/research`, undefined],
      ["POST", `/api/runtime/v1/projects/${projectId}/research/sources/${sourceId}/split`, undefined],
      ["GET", `/api/runtime/v1/projects/${projectId}/research`, undefined],
      ["POST", `/api/runtime/v1/projects/${projectId}/research/sources/${sourceId}/merge`, { targetId: projectId }],
      ["GET", `/api/runtime/v1/projects/${projectId}/research`, undefined]
    ]);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("Electron research history runtime migration", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("loads task state and run snapshots through the authenticated shared runtime", async () => {
    const projectId = "6b7f79e9-8cb9-42c0-ae3e-342c0de2c79d";
    const tasks = [{ id: "task-1", status: "completed" }];
    const runs = [{ id: "run-1", taskId: "task-1" }];
    const runtimeRequest = vi.fn(async (_method: string, route: string) =>
      route.endsWith("/research/tasks") ? { items: tasks } : { items: runs });
    vi.stubGlobal("window", { contentFerry: { runtimeRequest } } as unknown as Window);
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);

    await expect(request(`/content-projects/${projectId}/research/tasks`)).resolves.toEqual({ items: tasks });
    await expect(request(`/content-projects/${projectId}/research/runs`)).resolves.toEqual({ items: runs });
    expect(runtimeRequest.mock.calls).toEqual([
      ["GET", `/api/runtime/v1/projects/${projectId}/research/tasks`, undefined],
      ["GET", `/api/runtime/v1/projects/${projectId}/research/runs`, undefined]
    ]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("routes task cancel, pause, and archive actions through the shared runtime", async () => {
    const projectId = "6b7f79e9-8cb9-42c0-ae3e-342c0de2c79d";
    const taskId = "5e27ec8e-82ba-4efb-9bb8-90bbce37a226";
    const runtimeRequest = vi.fn(async (_method: string, route: string) => ({ id: taskId, action: route.split("/").at(-1) }));
    vi.stubGlobal("window", { contentFerry: { runtimeRequest } } as unknown as Window);
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);

    for (const action of ["cancel", "pause", "archive"] as const) {
      await expect(request(`/content-projects/${projectId}/research/tasks/${taskId}/${action}`, { method: "POST" }))
        .resolves.toEqual({ id: taskId, action });
    }

    expect(runtimeRequest.mock.calls).toEqual(["cancel", "pause", "archive"].map((action) => [
      "POST", `/api/runtime/v1/projects/${projectId}/research/tasks/${taskId}/${action}`, undefined
    ]));
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("Electron CNBlogs runtime migration", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("routes the existing draft and publishing UI through the shared runtime API", async () => {
    const runtimeRequest = vi.fn(async (_method: string, route: string) => {
      if (route.endsWith("/drafts")) return { drafts: [{ id: "6b7f79e9-8cb9-42c0-ae3e-342c0de2c79d" }] };
      if (route.endsWith("/jobs")) return { jobs: [{ id: "5e27ec8e-82ba-4efb-9bb8-90bbce37a226" }] };
      return { job: { id: "5e27ec8e-82ba-4efb-9bb8-90bbce37a226" } };
    });
    vi.stubGlobal("window", { contentFerry: { runtimeRequest } } as unknown as Window);
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);

    await expect(request<{ items: Array<{ id: string }> }>("/integrations/cnblogs/channel-drafts"))
      .resolves.toEqual({ items: [{ id: "6b7f79e9-8cb9-42c0-ae3e-342c0de2c79d" }] });
    await request("/integrations/cnblogs/channel-drafts", {
      method: "POST", body: JSON.stringify({ accountId: "account-1", relativePath: "posts/a.md", generationMode: "source" })
    });
    await request("/integrations/cnblogs/channel-drafts", {
      method: "POST", body: JSON.stringify({ accountId: "account-1", relativePath: "posts/b.md", generationMode: "rewrite" })
    });
    await request("/integrations/cnblogs/channel-drafts/6b7f79e9-8cb9-42c0-ae3e-342c0de2c79d", {
      method: "PUT", body: JSON.stringify({ title: "标题", markdown: "# 标题" })
    });
    await request("/integrations/cnblogs/channel-drafts/6b7f79e9-8cb9-42c0-ae3e-342c0de2c79d/approve", { method: "POST" });
    await request("/integrations/cnblogs/channel-drafts/6b7f79e9-8cb9-42c0-ae3e-342c0de2c79d/jobs", {
      method: "POST", body: JSON.stringify({ categories: ["技术"], tags: ["Node.js"] })
    });
    await expect(request<{ items: Array<{ id: string }> }>("/integrations/cnblogs/jobs"))
      .resolves.toEqual({ items: [{ id: "5e27ec8e-82ba-4efb-9bb8-90bbce37a226" }] });
    await request("/integrations/cnblogs/jobs/5e27ec8e-82ba-4efb-9bb8-90bbce37a226");
    await request("/integrations/cnblogs/jobs/5e27ec8e-82ba-4efb-9bb8-90bbce37a226/confirm", { method: "POST" });
    await request("/integrations/cnblogs/jobs/5e27ec8e-82ba-4efb-9bb8-90bbce37a226/status", {
      method: "POST", body: JSON.stringify({ status: "failed", reason: "已核实平台没有创建文章" })
    });
    await request("/integrations/cnblogs/channel-drafts/6b7f79e9-8cb9-42c0-ae3e-342c0de2c79d", { method: "DELETE" });

    expect(runtimeRequest.mock.calls).toEqual([
      ["GET", "/api/runtime/v1/publishing/cnblogs/drafts", undefined],
      ["POST", "/api/runtime/v1/publishing/cnblogs/drafts", { accountId: "account-1", sourceRelativePath: "posts/a.md", generationMode: "source" }],
      ["POST", "/api/runtime/v1/publishing/cnblogs/drafts", { accountId: "account-1", sourceRelativePath: "posts/b.md", generationMode: "rewrite" }],
      ["PUT", "/api/runtime/v1/publishing/cnblogs/drafts/6b7f79e9-8cb9-42c0-ae3e-342c0de2c79d", { title: "标题", markdown: "# 标题" }],
      ["POST", "/api/runtime/v1/publishing/cnblogs/drafts/6b7f79e9-8cb9-42c0-ae3e-342c0de2c79d/approve", { confirmed: true }],
      ["POST", "/api/runtime/v1/publishing/cnblogs/drafts/6b7f79e9-8cb9-42c0-ae3e-342c0de2c79d/jobs", { categories: ["技术"], tags: ["Node.js"], confirmed: true }],
      ["GET", "/api/runtime/v1/publishing/cnblogs/jobs", undefined],
      ["GET", "/api/runtime/v1/publishing/cnblogs/jobs/5e27ec8e-82ba-4efb-9bb8-90bbce37a226", undefined],
      ["POST", "/api/runtime/v1/publishing/cnblogs/jobs/5e27ec8e-82ba-4efb-9bb8-90bbce37a226/confirm", { confirmed: true }],
      ["POST", "/api/runtime/v1/publishing/cnblogs/jobs/5e27ec8e-82ba-4efb-9bb8-90bbce37a226/correction", { status: "failed", reason: "已核实平台没有创建文章", confirmed: true }],
      ["DELETE", "/api/runtime/v1/publishing/cnblogs/drafts/6b7f79e9-8cb9-42c0-ae3e-342c0de2c79d", { confirmed: true }]
    ]);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("Electron Juejin runtime migration", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("routes the Juejin draft, tag, and publishing workflow through the shared runtime", async () => {
    const draftId = "6b7f79e9-8cb9-42c0-ae3e-342c0de2c79d";
    const jobId = "5e27ec8e-82ba-4efb-9bb8-90bbce37a226";
    const accountId = "8bd36fc5-b7c4-4d50-9fe1-cdc8c1757c26";
    const runtimeRequest = vi.fn(async (_method: string, route: string) => {
      if (route.endsWith("/drafts")) return { drafts: [{ id: draftId }] };
      if (route.endsWith("/jobs")) return { jobs: [{ id: jobId }] };
      if (route.endsWith(`/tags/${accountId}`)) return { tags: [{ id: "tag-1", name: "工程" }] };
      return { job: { id: jobId } };
    });
    vi.stubGlobal("window", { contentFerry: { runtimeRequest } } as unknown as Window);
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);

    await expect(request<{ items: Array<{ id: string }> }>("/integrations/juejin/channel-drafts"))
      .resolves.toEqual({ items: [{ id: draftId }] });
    await expect(request<{ items: Array<{ id: string }> }>(`/integrations/juejin/tags/${accountId}`))
      .resolves.toEqual({ items: [{ id: "tag-1", name: "工程" }] });
    await request("/integrations/juejin/channel-drafts", { method: "POST", body: JSON.stringify({ accountId, relativePath: "articles/a.md" }) });
    await request(`/integrations/juejin/channel-drafts/${draftId}`, { method: "PUT", body: JSON.stringify({ title: "标题", markdown: "正文" }) });
    await request(`/integrations/juejin/channel-drafts/${draftId}/approve`, { method: "POST" });
    await request(`/integrations/juejin/channel-drafts/${draftId}/jobs`, { method: "POST", body: JSON.stringify({ categoryId: "backend", tagIds: ["tag-1"] }) });
    await expect(request<{ items: Array<{ id: string }> }>("/integrations/juejin/jobs"))
      .resolves.toEqual({ items: [{ id: jobId }] });
    await request(`/integrations/juejin/jobs/${jobId}`);
    await request(`/integrations/juejin/jobs/${jobId}/confirm`, { method: "POST" });
    await request(`/integrations/juejin/jobs/${jobId}/status`, { method: "POST", body: JSON.stringify({ status: "failed", reason: "已核实" }) });
    await request(`/integrations/juejin/channel-drafts/${draftId}`, { method: "DELETE" });

    expect(runtimeRequest.mock.calls).toEqual([
      ["GET", "/api/runtime/v1/publishing/juejin/drafts", undefined],
      ["GET", `/api/runtime/v1/publishing/juejin/tags/${accountId}`, undefined],
      ["POST", "/api/runtime/v1/publishing/juejin/drafts", { accountId, sourceRelativePath: "articles/a.md", generationMode: "source" }],
      ["PUT", `/api/runtime/v1/publishing/juejin/drafts/${draftId}`, { title: "标题", markdown: "正文" }],
      ["POST", `/api/runtime/v1/publishing/juejin/drafts/${draftId}/approve`, { confirmed: true }],
      ["POST", `/api/runtime/v1/publishing/juejin/drafts/${draftId}/jobs`, { categoryId: "backend", tagIds: ["tag-1"], confirmed: true }],
      ["GET", "/api/runtime/v1/publishing/juejin/jobs", undefined],
      ["GET", `/api/runtime/v1/publishing/juejin/jobs/${jobId}`, undefined],
      ["POST", `/api/runtime/v1/publishing/juejin/jobs/${jobId}/confirm`, { confirmed: true }],
      ["POST", `/api/runtime/v1/publishing/juejin/jobs/${jobId}/correction`, { status: "failed", reason: "已核实", confirmed: true }],
      ["DELETE", `/api/runtime/v1/publishing/juejin/drafts/${draftId}`, { confirmed: true }]
    ]);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("Electron 51CTO runtime migration", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps the single-shot publish confirmation and republish workflow on the runtime", async () => {
    const draftId = "6b7f79e9-8cb9-42c0-ae3e-342c0de2c79d";
    const jobId = "5e27ec8e-82ba-4efb-9bb8-90bbce37a226";
    const previousJobId = "9bbddc67-a22c-4c97-8e34-efb4e198a83c";
    const runtimeRequest = vi.fn(async (_method: string, route: string) => {
      if (route.endsWith("/drafts")) return { drafts: [{ id: draftId }] };
      if (route.endsWith("/jobs")) return { jobs: [{ id: jobId }] };
      return { job: { id: jobId } };
    });
    vi.stubGlobal("window", { contentFerry: { runtimeRequest } } as unknown as Window);
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);

    await expect(request<{ items: Array<{ id: string }> }>("/integrations/51cto/channel-drafts"))
      .resolves.toEqual({ items: [{ id: draftId }] });
    await request("/integrations/51cto/channel-drafts", { method: "POST", body: JSON.stringify({ accountId: "account-id", relativePath: "articles/a.md" }) });
    await request(`/integrations/51cto/channel-drafts/${draftId}`, { method: "PUT", body: JSON.stringify({ title: "标题", markdown: "正文" }) });
    await request(`/integrations/51cto/channel-drafts/${draftId}/approve`, { method: "POST" });
    await request(`/integrations/51cto/channel-drafts/${draftId}/jobs`, { method: "POST", body: JSON.stringify({ pid: "1", cateId: "2", tags: ["tag"], blogType: "1", republishFromJobId: previousJobId }) });
    await request(`/integrations/51cto/channel-drafts/${draftId}`, { method: "DELETE" });
    await expect(request<{ items: Array<{ id: string }> }>("/integrations/51cto/jobs"))
      .resolves.toEqual({ items: [{ id: jobId }] });
    await request(`/integrations/51cto/jobs/${jobId}`);
    await request(`/integrations/51cto/jobs/${jobId}/confirm`, { method: "POST" });
    await request(`/integrations/51cto/jobs/${jobId}/status`, { method: "POST", body: JSON.stringify({ status: "failed", reason: "已核实" }) });

    expect(runtimeRequest.mock.calls).toEqual([
      ["GET", "/api/runtime/v1/publishing/51cto/drafts", undefined],
      ["POST", "/api/runtime/v1/publishing/51cto/drafts", { accountId: "account-id", sourceRelativePath: "articles/a.md" }],
      ["PUT", `/api/runtime/v1/publishing/51cto/drafts/${draftId}`, { title: "标题", markdown: "正文" }],
      ["POST", `/api/runtime/v1/publishing/51cto/drafts/${draftId}/approve`, { confirmed: true }],
      ["POST", `/api/runtime/v1/publishing/51cto/drafts/${draftId}/jobs`, { pid: "1", cateId: "2", tags: ["tag"], blogType: "1", republishFromJobId: previousJobId, confirmed: true }],
      ["DELETE", `/api/runtime/v1/publishing/51cto/drafts/${draftId}`, { confirmed: true }],
      ["GET", "/api/runtime/v1/publishing/51cto/jobs", undefined],
      ["GET", `/api/runtime/v1/publishing/51cto/jobs/${jobId}`, undefined],
      ["POST", `/api/runtime/v1/publishing/51cto/jobs/${jobId}/retry`, { confirmed: true }],
      ["POST", `/api/runtime/v1/publishing/51cto/jobs/${jobId}/correction`, { status: "failed", reason: "已核实", confirmed: true }]
    ]);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("Electron WeChat runtime migration", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("routes account validation, drafts, submission, browser handoff, and corrections through runtime", async () => {
    const jobId = "5e27ec8e-82ba-4efb-9bb8-90bbce37a226";
    const accountId = "8bd36fc5-b7c4-4d50-9fe1-cdc8c1757c26";
    const runtimeRequest = vi.fn(async (_method: string, route: string) => {
      if (route.endsWith("/jobs")) return { jobs: [{ id: jobId }] };
      if (route.endsWith("/test")) return { connected: true, expiresAt: "2026-10-24T01:00:00Z" };
      if (route.includes("/materials/images/") && route.endsWith("/data")) return { dataUrl: "data:image/png;base64,aGVsbG8=" };
      if (route.includes("/materials/images?")) return { totalCount: 1, items: [{ mediaId: "media-1", name: "cover", updatedAt: "2026-10-24T00:00:00Z", url: "https://mmbiz.qpic.cn/cover" }] };
      return { id: jobId, status: "draft_ready" };
    });
    vi.stubGlobal("window", { contentFerry: { runtimeRequest } } as unknown as Window);
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);

    await request(`/integrations/wechat/accounts/${accountId}/test`, { method: "POST", body: "{}" });
    await request(`/integrations/wechat/accounts/${accountId}/materials/images?offset=0&count=20`);
    await expect(loadWechatImageMaterialData(accountId, "media-1")).resolves.toBe("data:image/png;base64,aGVsbG8=");
    await expect(request<{ items: Array<{ id: string }> }>("/integrations/wechat/jobs"))
      .resolves.toEqual({ items: [{ id: jobId }] });
    await request("/integrations/wechat/source-drafts", { method: "POST", body: JSON.stringify({ accountId, relativePath: "articles/a.md", author: "作者" }) });
    await request("/integrations/wechat/drafts", { method: "POST", body: JSON.stringify({ accountId, projectId: jobId }) });
    await expect(request<{ job: { id: string } }>(`/integrations/wechat/jobs/${jobId}`))
      .resolves.toEqual({ job: { id: jobId, status: "draft_ready" } });
    await request(`/integrations/wechat/jobs/${jobId}/submit`, { method: "POST", body: JSON.stringify({ mode: "publish" }) });
    await request(`/integrations/wechat/jobs/${jobId}/browser-assist`, { method: "POST" });
    await request(`/integrations/wechat/jobs/${jobId}/status`, { method: "PATCH", body: JSON.stringify({ status: "published", reason: "已核实" }) });
    await request(`/integrations/wechat/jobs/${jobId}`, { method: "DELETE" });

    expect(runtimeRequest.mock.calls).toEqual([
      ["POST", `/api/runtime/v1/publishing/wechat/accounts/${accountId}/test`, {}],
      ["GET", `/api/runtime/v1/publishing/wechat/accounts/${accountId}/materials/images?offset=0&count=20`, undefined],
      ["GET", `/api/runtime/v1/publishing/wechat/accounts/${accountId}/materials/images/media-1/data`, undefined],
      ["GET", "/api/runtime/v1/publishing/wechat/jobs", undefined],
      ["POST", "/api/runtime/v1/publishing/wechat/drafts", { accountId, sourceRelativePath: "articles/a.md", author: "作者", confirmed: true }],
      ["POST", "/api/runtime/v1/publishing/wechat/drafts", { accountId, projectId: jobId, confirmed: true }],
      ["GET", `/api/runtime/v1/publishing/wechat/jobs/${jobId}`, undefined],
      ["POST", `/api/runtime/v1/publishing/wechat/jobs/${jobId}/confirm`, { mode: "publish", confirmed: true }],
      ["POST", `/api/runtime/v1/publishing/wechat/jobs/${jobId}/browser-assist`, { confirmed: true }],
      ["POST", `/api/runtime/v1/publishing/wechat/jobs/${jobId}/correction`, { status: "published", reason: "已核实", confirmed: true }],
      ["DELETE", `/api/runtime/v1/publishing/wechat/jobs/${jobId}`, { confirmed: true }]
    ]);
    expect(fetch).not.toHaveBeenCalled();
  });
});
