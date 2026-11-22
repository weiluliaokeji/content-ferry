import type { AccountPlatform, AppSettingsContract, ResearchSource } from "./types";

// HTTP API 封装（自 main.tsx 拆分）
export const apiBase = "http://127.0.0.1:4317/api";

const runtimeArticleVersions = new Map<string, string>();

async function runtimeRequest<T>(method: "GET" | "POST" | "PUT" | "DELETE", route: string, body?: unknown): Promise<T> {
  if (!window.contentFerry?.runtimeRequest) throw new Error("文渡共享运行时客户端尚未连接。");
  return await window.contentFerry.runtimeRequest(method, route, body) as T;
}

export async function loadWechatImageMaterialData(accountId: string, mediaId: string): Promise<string> {
  if (window.contentFerry?.runtimeRequest) {
    const result = await runtimeRequest<{ dataUrl: string }>(
      "GET",
      `/api/runtime/v1/publishing/wechat/accounts/${encodeURIComponent(accountId)}/materials/images/${encodeURIComponent(mediaId)}/data`
    );
    return result.dataUrl;
  }
  const response = await fetch(`${apiBase}/integrations/wechat/accounts/${encodeURIComponent(accountId)}/materials/images/${encodeURIComponent(mediaId)}`);
  if (!response.ok) throw new Error("无法读取微信公众号素材图片。");
  const blob = await response.blob();
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("无法读取微信公众号素材图片。"));
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("微信公众号素材图片格式无效。"));
    reader.readAsDataURL(blob);
  });
}

/** Read article-editor research evidence through the shared runtime, so Harness decisions appear in Electron. */
export async function loadSharedResearchSources(projectId: string): Promise<ResearchSource[]> {
  if (!window.contentFerry?.runtimeRequest) {
    return (await request<{ sources: ResearchSource[] }>(`/content-projects/${encodeURIComponent(projectId)}/research`)).sources;
  }
  const research = await runtimeRequest<{ sources: ResearchSource[] }>(
    "GET",
    `/api/runtime/v1/projects/${encodeURIComponent(projectId)}/research`
  );
  return research.sources;
}

function runtimeAccountShape<T>(account: Record<string, unknown>): T {
  return {
    ...account,
    externalAccountId: account.externalAccountId ?? null,
    cnblogsCategories: [],
    cnblogsTags: [],
    fiftyoneCtoPidOptions: [],
    fiftyoneCtoCateOptions: [],
    fiftyoneCtoCateOptionsByPid: {}
  } as T;
}

async function migratedRequest<T>(path: string, init?: RequestInit): Promise<{ handled: false } | { handled: true; value: T }> {
  if (!window.contentFerry?.runtimeRequest) return { handled: false };
  const method = (init?.method ?? "GET").toUpperCase();
  const body = typeof init?.body === "string" ? JSON.parse(init.body) as unknown : undefined;
  if (path === "/media-accounts" && method === "GET") {
    const result = await runtimeRequest<{ accounts: Array<Record<string, unknown>> }>("GET", "/api/runtime/v1/accounts");
    return { handled: true, value: { items: result.accounts.map((account) => runtimeAccountShape(account)) } as T };
  }
  if (path === "/media-accounts" && method === "POST") {
    const result = await runtimeRequest<Record<string, unknown>>("POST", "/api/runtime/v1/accounts", body);
    return { handled: true, value: runtimeAccountShape(result) };
  }
  const accountUpdateMatch = /^\/media-accounts\/([0-9a-f-]{36})$/u.exec(path);
  if (accountUpdateMatch && method === "PUT") {
    const result = await runtimeRequest<Record<string, unknown>>("PUT", `/api/runtime/v1/accounts/${accountUpdateMatch[1]}`, body);
    return { handled: true, value: runtimeAccountShape(result) };
  }
  if (accountUpdateMatch && method === "DELETE") {
    await runtimeRequest("DELETE", `/api/runtime/v1/accounts/${accountUpdateMatch[1]}`);
    return { handled: true, value: undefined as T };
  }
  if (path === "/content-projects" && method === "POST" && typeof body === "object" && body !== null) {
    const input = body as Record<string, unknown>;
    if (typeof input.topic !== "string" || !input.topic.trim()) throw new Error("创建文章项目需要填写主题。");
    const project = await runtimeRequest<T>("POST", "/api/runtime/v1/projects", {
      topic: input.topic,
      ...(typeof input.title === "string" && input.title.trim() ? { title: input.title } : {}),
      ...(typeof input.targetAccountId === "string" ? { targetAccountId: input.targetAccountId } : {}),
      brief: {
        topic: input.topic,
        objective: typeof input.objective === "string" ? input.objective : "",
        audience: typeof input.audience === "string" ? input.audience : "",
        angle: typeof input.angle === "string" ? input.angle : "",
        sourceNotes: typeof input.sourceNotes === "string" ? input.sourceNotes : ""
      },
      researchDepth: input.researchDepth,
      specifiedSources: Array.isArray(input.specifiedSources) ? input.specifiedSources : []
    });
    return { handled: true, value: project };
  }
  const accountProfileMatch = /^\/media-accounts\/([0-9a-f-]{36})\/profile$/u.exec(path);
  if (accountProfileMatch && method === "PUT") {
    const result = await runtimeRequest<Record<string, unknown>>("PUT", `/api/runtime/v1/accounts/${accountProfileMatch[1]}/profile`, body);
    return { handled: true, value: runtimeAccountShape(result) };
  }
  const accountCnblogsOptionsMatch = /^\/media-accounts\/([0-9a-f-]{36})\/cnblogs-options$/u.exec(path);
  const accountFiftyoneOptionsMatch = /^\/media-accounts\/([0-9a-f-]{36})\/fiftyone-cto-options$/u.exec(path);
  if (method === "PUT" && typeof body === "object" && body !== null && (accountCnblogsOptionsMatch || accountFiftyoneOptionsMatch)) {
    const accountId = (accountCnblogsOptionsMatch ?? accountFiftyoneOptionsMatch)?.[1];
    await runtimeRequest("PUT", `/api/runtime/v1/accounts/${accountId}/platform-options`, body);
    return { handled: true, value: undefined as T };
  }
  const accountCredentialMatch = /^\/media-accounts\/([0-9a-f-]{36})\/credentials\/([a-z_]+)$/u.exec(path);
  if (accountCredentialMatch && method === "PUT" && typeof body === "object" && body !== null) {
    await runtimeRequest("PUT", `/api/runtime/v1/accounts/${accountCredentialMatch[1]}/credentials/${accountCredentialMatch[2]}`, body);
    return { handled: true, value: undefined as T };
  }
  const accountCredentialStatusMatch = /^\/media-accounts\/([0-9a-f-]{36})\/credentials\/status$/u.exec(path);
  if (accountCredentialStatusMatch && method === "GET") {
    const accountId = accountCredentialStatusMatch[1];
    const result = await runtimeRequest<Record<string, unknown>>("GET", `/api/runtime/v1/accounts/${accountId}/credentials`);
    return {
      handled: true,
      value: {
        appId: result.appId ?? "",
        appSecretConfigured: result.appSecretConfigured ?? false,
        callbackTokenConfigured: result.callbackTokenConfigured ?? false,
        localCallbackUrl: result.localCallbackUrl ?? `http://127.0.0.1:4317/wechat/callback/${accountId}`,
        cnblogsUsername: result.cnblogsUsername ?? "",
        cnblogsApiKeyConfigured: result.cnblogsApiKeyConfigured ?? false,
        juejinCookieConfigured: result.juejinCookieConfigured ?? false,
        juejinAidConfigured: result.juejinAidConfigured ?? false,
        juejinUuidConfigured: result.juejinUuidConfigured ?? false,
        fiftyoneCtoCookieConfigured: result.fiftyoneCtoCookieConfigured ?? false
      } as T
    };
  }
  if (path === "/content-projects" && method === "GET") {
    const result = await runtimeRequest<{ projects: unknown[] }>("GET", "/api/runtime/v1/projects");
    return { handled: true, value: { items: result.projects } as T };
  }
  const projectMatch = /^\/content-projects\/([0-9a-f-]{36})$/u.exec(path);
  if (projectMatch && method === "GET") {
    return { handled: true, value: await runtimeRequest<T>("GET", `/api/runtime/v1/projects/${projectMatch[1]}`) };
  }
  const projectBriefMatch = /^\/content-projects\/([0-9a-f-]{36})\/brief$/u.exec(path);
  if (projectBriefMatch && (method === "GET" || method === "PUT")) {
    const result = await runtimeRequest<T>(method, `/api/runtime/v1/projects/${projectBriefMatch[1]}/brief`, body);
    return { handled: true, value: result };
  }
  const projectResearchMatch = /^\/content-projects\/([0-9a-f-]{36})\/research$/u.exec(path);
  if (projectResearchMatch && method === "GET") {
    return {
      handled: true,
      value: await runtimeRequest<T>("GET", `/api/runtime/v1/projects/${projectResearchMatch[1]}/research`)
    };
  }
  const projectResearchTasksMatch = /^\/content-projects\/([0-9a-f-]{36})\/research\/tasks$/u.exec(path);
  if (projectResearchTasksMatch && method === "GET") {
    return {
      handled: true,
      value: await runtimeRequest<T>("GET", `/api/runtime/v1/projects/${projectResearchTasksMatch[1]}/research/tasks`)
    };
  }
  const projectResearchRunsMatch = /^\/content-projects\/([0-9a-f-]{36})\/research\/runs$/u.exec(path);
  if (projectResearchRunsMatch && method === "GET") {
    return {
      handled: true,
      value: await runtimeRequest<T>("GET", `/api/runtime/v1/projects/${projectResearchRunsMatch[1]}/research/runs`)
    };
  }
  const projectResearchTaskActionMatch = /^\/content-projects\/([0-9a-f-]{36})\/research\/tasks\/([0-9a-f-]{36})\/(cancel|pause|archive)$/u.exec(path);
  if (projectResearchTaskActionMatch && method === "POST") {
    const [, projectId, taskId, action] = projectResearchTaskActionMatch;
    return {
      handled: true,
      value: await runtimeRequest<T>("POST", `/api/runtime/v1/projects/${projectId}/research/tasks/${taskId}/${action}`)
    };
  }
  const projectResearchSourceCreateMatch = /^\/content-projects\/([0-9a-f-]{36})\/research\/sources$/u.exec(path);
  if (projectResearchSourceCreateMatch && method === "POST") {
    const [, projectId] = projectResearchSourceCreateMatch;
    await runtimeRequest("POST", `/api/runtime/v1/projects/${projectId}/research/sources`, body);
    return {
      handled: true,
      value: await runtimeRequest<T>("GET", `/api/runtime/v1/projects/${projectId}/research`)
    };
  }
  const projectResearchSpecifiedSourceMatch = /^\/content-projects\/([0-9a-f-]{36})\/research\/specified-sources\/([0-9a-f-]{36})$/u.exec(path);
  if (projectResearchSpecifiedSourceMatch && method === "PATCH") {
    const [, projectId, sourceId] = projectResearchSpecifiedSourceMatch;
    await runtimeRequest("PUT", `/api/runtime/v1/projects/${projectId}/research/specified-sources/${sourceId}`, body);
    return {
      handled: true,
      value: await runtimeRequest<T>("GET", `/api/runtime/v1/projects/${projectId}/research`)
    };
  }
  const projectResearchDecisionMatch = /^\/content-projects\/([0-9a-f-]{36})\/research\/sources\/([0-9a-f-]{36})$/u.exec(path);
  if (projectResearchDecisionMatch && method === "PATCH" && typeof body === "object" && body !== null) {
    const decision = body as { adoptionStatus?: unknown };
    if (decision.adoptionStatus !== "recommended" && decision.adoptionStatus !== "adopted" &&
        decision.adoptionStatus !== "rejected" && decision.adoptionStatus !== "pending_verification") {
      throw new Error("资料审核状态无效，请重新选择作者决定。");
    }
    const [, projectId, sourceId] = projectResearchDecisionMatch;
    await runtimeRequest("PUT", `/api/runtime/v1/projects/${projectId}/research/sources/${sourceId}/review`, {
      adoptionStatus: decision.adoptionStatus,
      confirmed: true
    });
    return {
      handled: true,
      value: await runtimeRequest<T>("GET", `/api/runtime/v1/projects/${projectId}/research`)
    };
  }
  const projectResearchSourceSplitMatch = /^\/content-projects\/([0-9a-f-]{36})\/research\/sources\/([0-9a-f-]{36})\/split$/u.exec(path);
  if (projectResearchSourceSplitMatch && method === "POST") {
    const [, projectId, sourceId] = projectResearchSourceSplitMatch;
    await runtimeRequest("POST", `/api/runtime/v1/projects/${projectId}/research/sources/${sourceId}/split`);
    return { handled: true, value: await runtimeRequest<T>("GET", `/api/runtime/v1/projects/${projectId}/research`) };
  }
  const projectResearchSourceMergeMatch = /^\/content-projects\/([0-9a-f-]{36})\/research\/sources\/([0-9a-f-]{36})\/merge$/u.exec(path);
  if (projectResearchSourceMergeMatch && method === "POST" && typeof body === "object" && body !== null) {
    const [, projectId, sourceId] = projectResearchSourceMergeMatch;
    const merge = body as { targetId?: unknown };
    if (typeof merge.targetId !== "string") throw new Error("请选择合并目标资料卡。");
    await runtimeRequest("POST", `/api/runtime/v1/projects/${projectId}/research/sources/${sourceId}/merge`, { targetId: merge.targetId });
    return { handled: true, value: await runtimeRequest<T>("GET", `/api/runtime/v1/projects/${projectId}/research`) };
  }
  const projectOutlineMatch = /^\/content-projects\/([0-9a-f-]{36})\/outline$/u.exec(path);
  if (projectOutlineMatch && method === "GET") {
    const result = await runtimeRequest<{ outline: T }>("GET", `/api/runtime/v1/projects/${projectOutlineMatch[1]}/outline`);
    return { handled: true, value: result.outline };
  }
  if (projectOutlineMatch && method === "PUT" && typeof body === "object" && body !== null) {
    const outlineBody = body as { markdown?: unknown };
    const result = await runtimeRequest<T>("PUT", `/api/runtime/v1/projects/${projectOutlineMatch[1]}/outline`, {
      markdown: outlineBody.markdown, draft: false
    });
    return { handled: true, value: result };
  }
  if (path === "/integrations/cnblogs/channel-drafts" && method === "GET") {
    const result = await runtimeRequest<{ drafts: T[] }>("GET", "/api/runtime/v1/publishing/cnblogs/drafts");
    return { handled: true, value: { items: result.drafts } as T };
  }
  if (path === "/integrations/cnblogs/channel-drafts" && method === "POST" && typeof body === "object" && body !== null) {
    const input = body as { accountId?: unknown; relativePath?: unknown; projectId?: unknown; generationMode?: unknown };
    return {
      handled: true,
      value: await runtimeRequest<T>("POST", "/api/runtime/v1/publishing/cnblogs/drafts", {
        accountId: input.accountId,
        sourceRelativePath: input.relativePath,
        ...(typeof input.projectId === "string" ? { projectId: input.projectId } : {}),
        ...(input.generationMode === "source" || input.generationMode === "rewrite" ? { generationMode: input.generationMode } : {})
      })
    };
  }
  const cnblogsDraftMatch = /^\/integrations\/cnblogs\/channel-drafts\/([0-9a-f-]{36})(?:\/(approve|jobs))?$/u.exec(path);
  if (cnblogsDraftMatch && method === "DELETE" && !cnblogsDraftMatch[2]) {
    await runtimeRequest("DELETE", `/api/runtime/v1/publishing/cnblogs/drafts/${cnblogsDraftMatch[1]}`, { confirmed: true });
    return { handled: true, value: undefined as T };
  }
  if (cnblogsDraftMatch && method === "PUT" && !cnblogsDraftMatch[2]) {
    return { handled: true, value: await runtimeRequest<T>("PUT", `/api/runtime/v1/publishing/cnblogs/drafts/${cnblogsDraftMatch[1]}`, body) };
  }
  if (cnblogsDraftMatch && method === "POST" && cnblogsDraftMatch[2] === "approve") {
    return { handled: true, value: await runtimeRequest<T>("POST", `/api/runtime/v1/publishing/cnblogs/drafts/${cnblogsDraftMatch[1]}/approve`, { confirmed: true }) };
  }
  if (cnblogsDraftMatch && method === "POST" && cnblogsDraftMatch[2] === "jobs" && typeof body === "object" && body !== null) {
    return {
      handled: true,
      value: await runtimeRequest<T>("POST", `/api/runtime/v1/publishing/cnblogs/drafts/${cnblogsDraftMatch[1]}/jobs`, { ...body as Record<string, unknown>, confirmed: true })
    };
  }
  if (path === "/integrations/cnblogs/jobs" && method === "GET") {
    const result = await runtimeRequest<{ jobs: T[] }>("GET", "/api/runtime/v1/publishing/cnblogs/jobs");
    return { handled: true, value: { items: result.jobs } as T };
  }
  const cnblogsJobMatch = /^\/integrations\/cnblogs\/jobs\/([0-9a-f-]{36})(?:\/(confirm|status))?$/u.exec(path);
  if (cnblogsJobMatch && method === "GET" && !cnblogsJobMatch[2]) {
    return { handled: true, value: await runtimeRequest<T>("GET", `/api/runtime/v1/publishing/cnblogs/jobs/${cnblogsJobMatch[1]}`) };
  }
  if (cnblogsJobMatch && method === "POST" && cnblogsJobMatch[2] === "confirm") {
    return { handled: true, value: await runtimeRequest<T>("POST", `/api/runtime/v1/publishing/cnblogs/jobs/${cnblogsJobMatch[1]}/confirm`, { confirmed: true }) };
  }
  if (cnblogsJobMatch && method === "POST" && cnblogsJobMatch[2] === "status" && typeof body === "object" && body !== null) {
    return {
      handled: true,
      value: await runtimeRequest<T>("POST", `/api/runtime/v1/publishing/cnblogs/jobs/${cnblogsJobMatch[1]}/correction`, { ...body as Record<string, unknown>, confirmed: true })
    };
  }
  const wechatMaterialsMatch = /^\/integrations\/wechat\/accounts\/([0-9a-f-]{36})\/materials\/images(?:\?.*)?$/u.exec(path);
  if (wechatMaterialsMatch && method === "GET") {
    const requested = new URL(path, "http://renderer.local");
    const offset = requested.searchParams.get("offset") ?? "0";
    const count = requested.searchParams.get("count") ?? "20";
    return {
      handled: true,
      value: await runtimeRequest<T>("GET", `/api/runtime/v1/publishing/wechat/accounts/${wechatMaterialsMatch[1]}/materials/images?offset=${encodeURIComponent(offset)}&count=${encodeURIComponent(count)}`)
    };
  }
  const wechatAccountTestMatch = /^\/integrations\/wechat\/accounts\/([0-9a-f-]{36})\/test$/u.exec(path);
  if (wechatAccountTestMatch && method === "POST") {
    return { handled: true, value: await runtimeRequest<T>("POST", `/api/runtime/v1/publishing/wechat/accounts/${wechatAccountTestMatch[1]}/test`, {}) };
  }
  if (path === "/integrations/wechat/jobs" && method === "GET") {
    const result = await runtimeRequest<{ jobs: T[] }>("GET", "/api/runtime/v1/publishing/wechat/jobs");
    return { handled: true, value: { items: result.jobs } as T };
  }
  const wechatDraftsMatch = path === "/integrations/wechat/source-drafts" || path === "/integrations/wechat/drafts";
  if (wechatDraftsMatch && method === "POST" && typeof body === "object" && body !== null) {
    const input = body as Record<string, unknown>;
    return { handled: true, value: await runtimeRequest<T>("POST", "/api/runtime/v1/publishing/wechat/drafts", {
      accountId: input.accountId,
      ...(typeof input.projectId === "string" ? { projectId: input.projectId } : {}),
      ...(typeof input.relativePath === "string" ? { sourceRelativePath: input.relativePath } : {}),
      ...(typeof input.author === "string" ? { author: input.author } : {}),
      ...(typeof input.digest === "string" ? { digest: input.digest } : {}),
      ...(typeof input.thumbMediaId === "string" ? { thumbMediaId: input.thumbMediaId } : {}),
      ...(typeof input.coverSource === "string" ? { coverSource: input.coverSource } : {}),
      ...(typeof input.needOpenComment === "boolean" ? { needOpenComment: input.needOpenComment } : {}),
      ...(typeof input.onlyFansCanComment === "boolean" ? { onlyFansCanComment: input.onlyFansCanComment } : {}),
      ...(typeof input.declareOriginal === "boolean" ? { declareOriginal: input.declareOriginal } : {}),
      ...(typeof input.enableReward === "boolean" ? { enableReward: input.enableReward } : {}),
      ...(typeof input.isAiGenerated === "boolean" ? { isAiGenerated: input.isAiGenerated } : {}),
      ...(typeof input.collectionName === "string" ? { collectionName: input.collectionName } : {}),
      confirmed: true
    }) };
  }
  const wechatJobMatch = /^\/integrations\/wechat\/jobs\/([0-9a-f-]{36})(?:\/(submit|browser-assist|status))?$/u.exec(path);
  if (wechatJobMatch && method === "GET" && !wechatJobMatch[2]) {
    const job = await runtimeRequest<T>("GET", `/api/runtime/v1/publishing/wechat/jobs/${wechatJobMatch[1]}`);
    return { handled: true, value: { job } as T };
  }
  if (wechatJobMatch && method === "DELETE" && !wechatJobMatch[2]) {
    await runtimeRequest("DELETE", `/api/runtime/v1/publishing/wechat/jobs/${wechatJobMatch[1]}`, { confirmed: true });
    return { handled: true, value: undefined as T };
  }
  if (wechatJobMatch && method === "POST" && wechatJobMatch[2] === "submit" && typeof body === "object" && body !== null) {
    return { handled: true, value: await runtimeRequest<T>("POST", `/api/runtime/v1/publishing/wechat/jobs/${wechatJobMatch[1]}/confirm`, { ...body as Record<string, unknown>, confirmed: true }) };
  }
  if (wechatJobMatch && method === "POST" && wechatJobMatch[2] === "browser-assist") {
    return { handled: true, value: await runtimeRequest<T>("POST", `/api/runtime/v1/publishing/wechat/jobs/${wechatJobMatch[1]}/browser-assist`, { confirmed: true }) };
  }
  if (wechatJobMatch && method === "PATCH" && wechatJobMatch[2] === "status" && typeof body === "object" && body !== null) {
    return { handled: true, value: await runtimeRequest<T>("POST", `/api/runtime/v1/publishing/wechat/jobs/${wechatJobMatch[1]}/correction`, { ...body as Record<string, unknown>, confirmed: true }) };
  }
  if (path === "/integrations/51cto/channel-drafts" && method === "GET") {
    const result = await runtimeRequest<{ drafts: T[] }>("GET", "/api/runtime/v1/publishing/51cto/drafts");
    return { handled: true, value: { items: result.drafts } as T };
  }
  if (path === "/integrations/51cto/channel-drafts" && method === "POST" && typeof body === "object" && body !== null) {
    const input = body as { accountId?: unknown; relativePath?: unknown; projectId?: unknown };
    return { handled: true, value: await runtimeRequest<T>("POST", "/api/runtime/v1/publishing/51cto/drafts", {
      accountId: input.accountId, sourceRelativePath: input.relativePath,
      ...(typeof input.projectId === "string" ? { projectId: input.projectId } : {})
    }) };
  }
  const fiftyoneDraftMatch = /^\/integrations\/51cto\/channel-drafts\/([0-9a-f-]{36})(?:\/(approve|jobs))?$/u.exec(path);
  if (fiftyoneDraftMatch && method === "DELETE" && !fiftyoneDraftMatch[2]) {
    await runtimeRequest("DELETE", `/api/runtime/v1/publishing/51cto/drafts/${fiftyoneDraftMatch[1]}`, { confirmed: true });
    return { handled: true, value: undefined as T };
  }
  if (fiftyoneDraftMatch && method === "PUT" && !fiftyoneDraftMatch[2]) {
    return { handled: true, value: await runtimeRequest<T>("PUT", `/api/runtime/v1/publishing/51cto/drafts/${fiftyoneDraftMatch[1]}`, body) };
  }
  if (fiftyoneDraftMatch && method === "POST" && fiftyoneDraftMatch[2] === "approve") {
    return { handled: true, value: await runtimeRequest<T>("POST", `/api/runtime/v1/publishing/51cto/drafts/${fiftyoneDraftMatch[1]}/approve`, { confirmed: true }) };
  }
  if (fiftyoneDraftMatch && method === "POST" && fiftyoneDraftMatch[2] === "jobs" && typeof body === "object" && body !== null) {
    return { handled: true, value: await runtimeRequest<T>("POST", `/api/runtime/v1/publishing/51cto/drafts/${fiftyoneDraftMatch[1]}/jobs`, { ...body as Record<string, unknown>, confirmed: true }) };
  }
  if (path === "/integrations/51cto/jobs" && method === "GET") {
    const result = await runtimeRequest<{ jobs: T[] }>("GET", "/api/runtime/v1/publishing/51cto/jobs");
    return { handled: true, value: { items: result.jobs } as T };
  }
  const fiftyoneJobMatch = /^\/integrations\/51cto\/jobs\/([0-9a-f-]{36})(?:\/(confirm|retry|status))?$/u.exec(path);
  if (fiftyoneJobMatch && method === "GET" && !fiftyoneJobMatch[2]) {
    return { handled: true, value: await runtimeRequest<T>("GET", `/api/runtime/v1/publishing/51cto/jobs/${fiftyoneJobMatch[1]}`) };
  }
  if (fiftyoneJobMatch && method === "POST" && (fiftyoneJobMatch[2] === "retry" || fiftyoneJobMatch[2] === "confirm")) {
    return { handled: true, value: await runtimeRequest<T>("POST", `/api/runtime/v1/publishing/51cto/jobs/${fiftyoneJobMatch[1]}/retry`, { confirmed: true }) };
  }
  if (fiftyoneJobMatch && method === "POST" && fiftyoneJobMatch[2] === "status" && typeof body === "object" && body !== null) {
    return { handled: true, value: await runtimeRequest<T>("POST", `/api/runtime/v1/publishing/51cto/jobs/${fiftyoneJobMatch[1]}/correction`, { ...body as Record<string, unknown>, confirmed: true }) };
  }
  const juejinTagsMatch = /^\/integrations\/juejin\/tags\/([0-9a-f-]{36})$/u.exec(path);
  if (juejinTagsMatch && method === "GET") {
    const result = await runtimeRequest<{ tags: T[] }>("GET", `/api/runtime/v1/publishing/juejin/tags/${juejinTagsMatch[1]}`);
    return { handled: true, value: { items: result.tags } as T };
  }
  if (path === "/integrations/juejin/channel-drafts" && method === "GET") {
    const result = await runtimeRequest<{ drafts: T[] }>("GET", "/api/runtime/v1/publishing/juejin/drafts");
    return { handled: true, value: { items: result.drafts } as T };
  }
  const juejinDraftMatch = /^\/integrations\/juejin\/channel-drafts\/([0-9a-f-]{36})(?:\/(approve|jobs))?$/u.exec(path);
  if (path === "/integrations/juejin/channel-drafts" && method === "POST" && typeof body === "object" && body !== null) {
    const input = body as { accountId?: unknown; relativePath?: unknown; projectId?: unknown };
    return {
      handled: true,
      value: await runtimeRequest<T>("POST", "/api/runtime/v1/publishing/juejin/drafts", {
        accountId: input.accountId, sourceRelativePath: input.relativePath,
        ...(typeof input.projectId === "string" ? { projectId: input.projectId } : {}), generationMode: "source"
      })
    };
  }
  if (juejinDraftMatch && method === "DELETE" && !juejinDraftMatch[2]) {
    await runtimeRequest("DELETE", `/api/runtime/v1/publishing/juejin/drafts/${juejinDraftMatch[1]}`, { confirmed: true });
    return { handled: true, value: undefined as T };
  }
  if (juejinDraftMatch && method === "PUT" && !juejinDraftMatch[2]) {
    return { handled: true, value: await runtimeRequest<T>("PUT", `/api/runtime/v1/publishing/juejin/drafts/${juejinDraftMatch[1]}`, body) };
  }
  if (juejinDraftMatch && method === "POST" && juejinDraftMatch[2] === "approve") {
    return { handled: true, value: await runtimeRequest<T>("POST", `/api/runtime/v1/publishing/juejin/drafts/${juejinDraftMatch[1]}/approve`, { confirmed: true }) };
  }
  if (juejinDraftMatch && method === "POST" && juejinDraftMatch[2] === "jobs" && typeof body === "object" && body !== null) {
    return {
      handled: true,
      value: await runtimeRequest<T>("POST", `/api/runtime/v1/publishing/juejin/drafts/${juejinDraftMatch[1]}/jobs`, { ...body as Record<string, unknown>, confirmed: true })
    };
  }
  if (path === "/integrations/juejin/jobs" && method === "GET") {
    const result = await runtimeRequest<{ jobs: T[] }>("GET", "/api/runtime/v1/publishing/juejin/jobs");
    return { handled: true, value: { items: result.jobs } as T };
  }
  const juejinJobMatch = /^\/integrations\/juejin\/jobs\/([0-9a-f-]{36})(?:\/(confirm|status))?$/u.exec(path);
  if (juejinJobMatch && method === "GET" && !juejinJobMatch[2]) {
    return { handled: true, value: await runtimeRequest<T>("GET", `/api/runtime/v1/publishing/juejin/jobs/${juejinJobMatch[1]}`) };
  }
  if (juejinJobMatch && method === "POST" && juejinJobMatch[2] === "confirm") {
    return { handled: true, value: await runtimeRequest<T>("POST", `/api/runtime/v1/publishing/juejin/jobs/${juejinJobMatch[1]}/confirm`, { confirmed: true }) };
  }
  if (juejinJobMatch && method === "POST" && juejinJobMatch[2] === "status" && typeof body === "object" && body !== null) {
    return { handled: true, value: await runtimeRequest<T>("POST", `/api/runtime/v1/publishing/juejin/jobs/${juejinJobMatch[1]}/correction`, { ...body as Record<string, unknown>, confirmed: true }) };
  }
  if (path === "/content-source" && method === "GET") {
    return { handled: true, value: await runtimeRequest<T>("GET", "/api/runtime/v1/workspace/content-source") };
  }
  if (path === "/content-source" && method === "PUT") {
    return { handled: true, value: await runtimeRequest<T>("PUT", "/api/runtime/v1/workspace/content-source", body) };
  }
  if (path === "/content-source/preview" && method === "GET") {
    const [source, preview] = await Promise.all([
      runtimeRequest<{ rootPath: string | null }>("GET", "/api/runtime/v1/workspace/content-source"),
      runtimeRequest<Omit<T, "rootPath">>("GET", "/api/runtime/v1/articles")
    ]);
    return { handled: true, value: { ...preview, rootPath: source.rootPath } as T };
  }
  if (path.startsWith("/content-source/article?") && method === "GET") {
    const requested = new URL(path, "http://renderer.local");
    const article = await runtimeRequest<T & { version?: string }>("GET", `/api/runtime/v1/article?path=${encodeURIComponent(requested.searchParams.get("path") ?? "")}`);
    const withRelativePath = article as T & { relativePath?: string; version?: string };
    if (withRelativePath.relativePath && withRelativePath.version) runtimeArticleVersions.set(withRelativePath.relativePath, withRelativePath.version);
    return { handled: true, value: article };
  }
  if (path === "/content-source/article" && method === "PUT" && typeof body === "object" && body !== null) {
    const articleBody = body as { path?: unknown; markdown?: unknown };
    const version = typeof articleBody.path === "string" ? runtimeArticleVersions.get(articleBody.path) : undefined;
    if (typeof articleBody.path !== "string" || typeof articleBody.markdown !== "string" || !version) {
      throw new Error("请重新打开文章后再保存，以确认它没有被其他客户端修改。");
    }
    const saved = await runtimeRequest<T & { version?: string }>("PUT", "/api/runtime/v1/article", {
      path: articleBody.path, markdown: articleBody.markdown, expectedVersion: version
    });
    const updated = saved as T & { relativePath?: string; version?: string };
    if (updated.relativePath && updated.version) runtimeArticleVersions.set(updated.relativePath, updated.version);
    return { handled: true, value: saved };
  }
  if (path === "/content-source/article/archive" && method === "PUT" && typeof body === "object" && body !== null) {
    const archiveBody = body as { path?: unknown; archived?: unknown };
    const version = typeof archiveBody.path === "string" ? runtimeArticleVersions.get(archiveBody.path) : undefined;
    if (typeof archiveBody.path !== "string" || typeof archiveBody.archived !== "boolean" || !version) {
      throw new Error("请重新打开文章后再归档，以确认它没有被其他客户端修改。");
    }
    const saved = await runtimeRequest<T & { relativePath?: string; version?: string }>("PUT", "/api/runtime/v1/article/archive", {
      path: archiveBody.path, archived: archiveBody.archived, expectedVersion: version
    });
    if (saved.relativePath && saved.version) runtimeArticleVersions.set(saved.relativePath, saved.version);
    return { handled: true, value: saved };
  }
  return { handled: false };
}

export async function loadSettings(): Promise<AppSettingsContract> {
  // On a clean install the first-run wizard is intentionally shown before
  // the local HTTP service/database starts. Prefer preload IPC there; retain
  // the HTTP fallback for browser-only development.
  if (window.contentFerry?.app) {
    return (await window.contentFerry.app.getSettings()) as AppSettingsContract;
  }
  const response = await fetch(`${apiBase}/app/settings`);
  if (!response.ok) {
    throw new Error(`无法读取应用设置（${response.status}）。`);
  }
  return (await response.json()) as AppSettingsContract;
}

export async function patchAppSettings(patch: Partial<AppSettingsContract>): Promise<AppSettingsContract> {
  if (window.contentFerry?.app) {
    return (await window.contentFerry.app.updateSettings(patch)) as AppSettingsContract;
  }
  const response = await fetch(`${apiBase}/app/settings`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(patch)
  });
  if (!response.ok) {
    throw new Error(`无法保存应用设置（${response.status}）。`);
  }
  return (await response.json()) as AppSettingsContract;
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const migrated = await migratedRequest<T>(path, init);
  if (migrated.handled) return migrated.value;
  const headers = new Headers(init?.headers);
  if (init?.body != null && !headers.has("content-type")) headers.set("content-type", "application/json");
  const response = await fetch(`${apiBase}${path}`, { ...init, headers });
  if (!response.ok) {
    const payload = await response.json().catch(() => undefined) as { error?: string } | undefined;
    throw new Error(payload?.error ?? `本地服务暂不可用（${response.status}）`);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export async function streamGeneration<T>(path: string, signal: AbortSignal, onEvent: (event: string, data: Record<string, unknown>) => void, body?: string): Promise<T> {
  try {
    const response = await fetch(`${apiBase}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: body ?? "{}", signal });
    if (!response.ok) {
      const payload = await response.json().catch(() => undefined) as { error?: unknown } | undefined;
      throw new Error(typeof payload?.error === "string" ? payload.error : `本地服务暂不可用（${response.status}）。`);
    }
    if (!response.body) throw new Error("本地服务没有返回生成进度。");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let completed: T | undefined;
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value ?? new Uint8Array(), { stream: !done });
      const frames = buffer.split("\n\n");
      buffer = frames.pop() ?? "";
      for (const frame of frames) {
        const event = /^event:\s*(.+)$/m.exec(frame)?.[1] ?? "message";
        const raw = /^data:\s*(.+)$/m.exec(frame)?.[1];
        if (!raw) continue;
        const data = JSON.parse(raw) as Record<string, unknown>;
        onEvent(event, data);
        if (event === "paused") throw new Error("补研已暂停，可点击“继续补研”恢复。");
        if (event === "error") throw new Error(String(data.error ?? "AI 生成失败。"));
        if (event === "complete") completed = data as T;
      }
      if (done) break;
    }
    if (!completed) throw new Error("AI 生成未返回完成结果。");
    return completed;
  } catch (cause) {
    if (signal.aborted) throw new Error("已停止本次 AI 生成。");
    const message = cause instanceof Error ? cause.message : "";
    if (/BodyStreamBuffer was aborted|stream.*aborted|networkerror/i.test(message)) {
      throw new Error("生成过程中的本地连接被中断，可能是文渡正在重启。请等待窗口稳定后重试。");
    }
    throw cause;
  }
}

export const platformName = (platform: AccountPlatform) => ({ wechat_official: "微信公众号", csdn: "CSDN", cnblogs: "博客园", juejin: "掘金", "51cto": "51CTO" } as const)[platform];
