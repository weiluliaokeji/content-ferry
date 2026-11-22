export type RendererRuntimeRequestMethod = "GET" | "POST" | "PUT" | "DELETE";

const allowedByMethod: Record<RendererRuntimeRequestMethod, RegExp[]> = {
  GET: [
    /^\/api\/runtime\/v1\/(?:accounts|projects|articles|article|workspace|workspace\/content-source|workspace\/content-source\/preview)(?:\?.*)?$/u,
    /^\/api\/runtime\/v1\/projects\/[0-9a-f-]{36}(?:\/(?:context|brief|outline|research(?:\/(?:tasks|runs))?))?$/u,
    /^\/api\/runtime\/v1\/accounts\/[0-9a-f-]{36}\/credentials$/u,
    /^\/api\/runtime\/v1\/publishing\/cnblogs\/(?:drafts|jobs|jobs\/[0-9a-f-]{36})$/u,
    /^\/api\/runtime\/v1\/publishing\/juejin\/(?:drafts|jobs|jobs\/[0-9a-f-]{36}|tags\/[0-9a-f-]{36})$/u,
    /^\/api\/runtime\/v1\/publishing\/51cto\/(?:drafts|jobs|jobs\/[0-9a-f-]{36})$/u,
    /^\/api\/runtime\/v1\/publishing\/wechat\/jobs(?:\/[0-9a-f-]{36})?$/u,
    /^\/api\/runtime\/v1\/publishing\/wechat\/accounts\/[0-9a-f-]{36}\/materials\/images(?:\?[^\s]*)?$/u,
    /^\/api\/runtime\/v1\/publishing\/wechat\/accounts\/[0-9a-f-]{36}\/materials\/images\/[^/?]+\/data$/u
  ],
  POST: [
    /^\/api\/runtime\/v1\/(?:accounts|projects|articles)$/u,
    /^\/api\/runtime\/v1\/projects\/[0-9a-f-]{36}\/research\/sources$/u,
    /^\/api\/runtime\/v1\/projects\/[0-9a-f-]{36}\/research\/sources\/[0-9a-f-]{36}\/merge$/u,
    /^\/api\/runtime\/v1\/projects\/[0-9a-f-]{36}\/research\/sources\/[0-9a-f-]{36}\/split$/u,
    /^\/api\/runtime\/v1\/projects\/[0-9a-f-]{36}\/research\/tasks\/[0-9a-f-]{36}\/(?:cancel|pause|archive)$/u,
    /^\/api\/runtime\/v1\/publishing\/cnblogs\/drafts(?:\/[0-9a-f-]{36}\/(?:approve|jobs))?$/u,
    /^\/api\/runtime\/v1\/publishing\/cnblogs\/jobs\/[0-9a-f-]{36}\/(?:confirm|correction)$/u,
    /^\/api\/runtime\/v1\/publishing\/juejin\/drafts(?:\/[0-9a-f-]{36}\/(?:approve|jobs))?$/u,
    /^\/api\/runtime\/v1\/publishing\/juejin\/jobs\/[0-9a-f-]{36}\/(?:confirm|correction)$/u,
    /^\/api\/runtime\/v1\/publishing\/51cto\/drafts(?:\/[0-9a-f-]{36}\/(?:approve|jobs))?$/u,
    /^\/api\/runtime\/v1\/publishing\/51cto\/jobs\/[0-9a-f-]{36}\/(?:retry|correction)$/u,
    /^\/api\/runtime\/v1\/publishing\/wechat\/accounts\/[0-9a-f-]{36}\/test$/u,
    /^\/api\/runtime\/v1\/publishing\/wechat\/drafts$/u,
    /^\/api\/runtime\/v1\/publishing\/wechat\/jobs\/[0-9a-f-]{36}\/(?:confirm|browser-assist|correction)$/u
  ],
  PUT: [
    /^\/api\/runtime\/v1\/(?:article(?:\/archive)?|workspace\/content-source)$/u,
    /^\/api\/runtime\/v1\/projects\/[0-9a-f-]{36}\/(?:brief|outline)$/u,
    /^\/api\/runtime\/v1\/projects\/[0-9a-f-]{36}\/research\/sources\/[0-9a-f-]{36}\/review$/u,
    /^\/api\/runtime\/v1\/projects\/[0-9a-f-]{36}\/research\/specified-sources\/[0-9a-f-]{36}$/u,
    /^\/api\/runtime\/v1\/accounts\/[0-9a-f-]{36}(?:\/(?:profile|platform-options|credentials\/[a-z_]+))?$/u,
    /^\/api\/runtime\/v1\/publishing\/cnblogs\/drafts\/[0-9a-f-]{36}$/u,
    /^\/api\/runtime\/v1\/publishing\/juejin\/drafts\/[0-9a-f-]{36}$/u,
    /^\/api\/runtime\/v1\/publishing\/51cto\/drafts\/[0-9a-f-]{36}$/u
  ],
  DELETE: [
    /^\/api\/runtime\/v1\/accounts\/[0-9a-f-]{36}$/u,
    /^\/api\/runtime\/v1\/publishing\/cnblogs\/drafts\/[0-9a-f-]{36}$/u,
    /^\/api\/runtime\/v1\/publishing\/juejin\/drafts\/[0-9a-f-]{36}$/u,
    /^\/api\/runtime\/v1\/publishing\/51cto\/drafts\/[0-9a-f-]{36}$/u,
    /^\/api\/runtime\/v1\/publishing\/wechat\/jobs\/[0-9a-f-]{36}$/u
  ]
};

/** Keep the Electron renderer's authenticated runtime IPC limited to explicitly migrated routes. */
export function isAllowedRendererRuntimeRequest(method: string, route: string): boolean {
  if (method !== "GET" && method !== "POST" && method !== "PUT" && method !== "DELETE") return false;
  return allowedByMethod[method].some((pattern) => pattern.test(route));
}
