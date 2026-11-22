import { describe, expect, it } from "vitest";
import { isAllowedRendererRuntimeRequest } from "./renderer-runtime-route-policy";

describe("renderer runtime route policy", () => {
  it("allows only the migrated CNBlogs client operations with their intended methods", () => {
    const draftId = "6b7f79e9-8cb9-42c0-ae3e-342c0de2c79d";
    const jobId = "5e27ec8e-82ba-4efb-9bb8-90bbce37a226";
    for (const [method, route] of [
      ["GET", "/api/runtime/v1/publishing/cnblogs/drafts"],
      ["POST", "/api/runtime/v1/publishing/cnblogs/drafts"],
      ["PUT", `/api/runtime/v1/publishing/cnblogs/drafts/${draftId}`],
      ["DELETE", `/api/runtime/v1/publishing/cnblogs/drafts/${draftId}`],
      ["POST", `/api/runtime/v1/publishing/cnblogs/drafts/${draftId}/approve`],
      ["POST", `/api/runtime/v1/publishing/cnblogs/drafts/${draftId}/jobs`],
      ["GET", "/api/runtime/v1/publishing/cnblogs/jobs"],
      ["GET", `/api/runtime/v1/publishing/cnblogs/jobs/${jobId}`],
      ["POST", `/api/runtime/v1/publishing/cnblogs/jobs/${jobId}/confirm`],
      ["POST", `/api/runtime/v1/publishing/cnblogs/jobs/${jobId}/correction`]
    ] as const) {
      expect(isAllowedRendererRuntimeRequest(method, route), `${method} ${route}`).toBe(true);
    }
  });

  it("allows the migrated Juejin workflow and rejects wrong methods", () => {
    const draftId = "6b7f79e9-8cb9-42c0-ae3e-342c0de2c79d";
    const jobId = "5e27ec8e-82ba-4efb-9bb8-90bbce37a226";
    const accountId = "8bd36fc5-b7c4-4d50-9fe1-cdc8c1757c26";
    for (const [method, route] of [
      ["GET", "/api/runtime/v1/publishing/juejin/drafts"],
      ["GET", `/api/runtime/v1/publishing/juejin/tags/${accountId}`],
      ["POST", "/api/runtime/v1/publishing/juejin/drafts"],
      ["PUT", `/api/runtime/v1/publishing/juejin/drafts/${draftId}`],
      ["DELETE", `/api/runtime/v1/publishing/juejin/drafts/${draftId}`],
      ["POST", `/api/runtime/v1/publishing/juejin/drafts/${draftId}/approve`],
      ["POST", `/api/runtime/v1/publishing/juejin/drafts/${draftId}/jobs`],
      ["GET", "/api/runtime/v1/publishing/juejin/jobs"],
      ["GET", `/api/runtime/v1/publishing/juejin/jobs/${jobId}`],
      ["POST", `/api/runtime/v1/publishing/juejin/jobs/${jobId}/confirm`],
      ["POST", `/api/runtime/v1/publishing/juejin/jobs/${jobId}/correction`]
    ] as const) {
      expect(isAllowedRendererRuntimeRequest(method, route), `${method} ${route}`).toBe(true);
    }
    expect(isAllowedRendererRuntimeRequest("DELETE", `/api/runtime/v1/publishing/juejin/jobs/${jobId}`)).toBe(false);
  });

  it("allows the migrated 51CTO single-shot publishing workflow", () => {
    const draftId = "6b7f79e9-8cb9-42c0-ae3e-342c0de2c79d";
    const jobId = "5e27ec8e-82ba-4efb-9bb8-90bbce37a226";
    for (const [method, route] of [
      ["GET", "/api/runtime/v1/publishing/51cto/drafts"],
      ["POST", "/api/runtime/v1/publishing/51cto/drafts"],
      ["PUT", `/api/runtime/v1/publishing/51cto/drafts/${draftId}`],
      ["DELETE", `/api/runtime/v1/publishing/51cto/drafts/${draftId}`],
      ["POST", `/api/runtime/v1/publishing/51cto/drafts/${draftId}/approve`],
      ["POST", `/api/runtime/v1/publishing/51cto/drafts/${draftId}/jobs`],
      ["GET", "/api/runtime/v1/publishing/51cto/jobs"],
      ["GET", `/api/runtime/v1/publishing/51cto/jobs/${jobId}`],
      ["POST", `/api/runtime/v1/publishing/51cto/jobs/${jobId}/retry`],
      ["POST", `/api/runtime/v1/publishing/51cto/jobs/${jobId}/correction`]
    ] as const) {
      expect(isAllowedRendererRuntimeRequest(method, route), `${method} ${route}`).toBe(true);
    }
    expect(isAllowedRendererRuntimeRequest("POST", `/api/runtime/v1/publishing/51cto/jobs/${jobId}`)).toBe(false);
  });

  it("allows the migrated WeChat publishing and account-test routes", () => {
    const jobId = "5e27ec8e-82ba-4efb-9bb8-90bbce37a226";
    const accountId = "8bd36fc5-b7c4-4d50-9fe1-cdc8c1757c26";
    for (const [method, route] of [
      ["POST", `/api/runtime/v1/publishing/wechat/accounts/${accountId}/test`],
      ["GET", "/api/runtime/v1/publishing/wechat/jobs"],
      ["GET", `/api/runtime/v1/publishing/wechat/jobs/${jobId}`],
      ["POST", "/api/runtime/v1/publishing/wechat/drafts"],
      ["POST", `/api/runtime/v1/publishing/wechat/jobs/${jobId}/confirm`],
      ["POST", `/api/runtime/v1/publishing/wechat/jobs/${jobId}/browser-assist`],
      ["POST", `/api/runtime/v1/publishing/wechat/jobs/${jobId}/correction`],
      ["DELETE", `/api/runtime/v1/publishing/wechat/jobs/${jobId}`]
    ] as const) {
      expect(isAllowedRendererRuntimeRequest(method, route), `${method} ${route}`).toBe(true);
    }
    expect(isAllowedRendererRuntimeRequest("PATCH", `/api/runtime/v1/publishing/wechat/jobs/${jobId}/correction`)).toBe(false);
  });

  it("rejects unmigrated channels, unsupported operations, and wrong methods", () => {
    expect(isAllowedRendererRuntimeRequest("POST", "/api/runtime/v1/publishing/cnblogs/jobs/not-a-uuid/confirm")).toBe(false);
    expect(isAllowedRendererRuntimeRequest("DELETE", "/api/runtime/v1/publishing/cnblogs/jobs/5e27ec8e-82ba-4efb-9bb8-90bbce37a226")).toBe(false);
    expect(isAllowedRendererRuntimeRequest("POST", "/api/runtime/v1/publishing/csdn/jobs")).toBe(false);
    expect(isAllowedRendererRuntimeRequest("PATCH", "/api/runtime/v1/publishing/cnblogs/drafts")).toBe(false);
  });

  it("allows only the migrated research source create and review operations", () => {
    const projectId = "6b7f79e9-8cb9-42c0-ae3e-342c0de2c79d";
    const sourceId = "5e27ec8e-82ba-4efb-9bb8-90bbce37a226";
    expect(isAllowedRendererRuntimeRequest("GET", `/api/runtime/v1/projects/${projectId}/research/tasks`)).toBe(true);
    expect(isAllowedRendererRuntimeRequest("GET", `/api/runtime/v1/projects/${projectId}/research/runs`)).toBe(true);
    expect(isAllowedRendererRuntimeRequest("POST", `/api/runtime/v1/projects/${projectId}/research/tasks/${sourceId}/cancel`)).toBe(true);
    expect(isAllowedRendererRuntimeRequest("POST", `/api/runtime/v1/projects/${projectId}/research/tasks/${sourceId}/pause`)).toBe(true);
    expect(isAllowedRendererRuntimeRequest("POST", `/api/runtime/v1/projects/${projectId}/research/tasks/${sourceId}/archive`)).toBe(true);
    expect(isAllowedRendererRuntimeRequest("GET", `/api/runtime/v1/projects/${projectId}/research/tasks/${sourceId}/cancel`)).toBe(false);
    expect(isAllowedRendererRuntimeRequest("POST", `/api/runtime/v1/projects/${projectId}/research/sources`)).toBe(true);
    expect(isAllowedRendererRuntimeRequest("POST", `/api/runtime/v1/projects/${projectId}/research/sources/${sourceId}/split`)).toBe(true);
    expect(isAllowedRendererRuntimeRequest("POST", `/api/runtime/v1/projects/${projectId}/research/sources/${sourceId}/merge`)).toBe(true);
    expect(isAllowedRendererRuntimeRequest("PUT", `/api/runtime/v1/projects/${projectId}/research/sources/${sourceId}/review`)).toBe(true);
    expect(isAllowedRendererRuntimeRequest("PUT", `/api/runtime/v1/projects/${projectId}/research/specified-sources/${sourceId}`)).toBe(true);
    expect(isAllowedRendererRuntimeRequest("POST", `/api/runtime/v1/projects/${projectId}/research/sources/${sourceId}/review`)).toBe(false);
    expect(isAllowedRendererRuntimeRequest("PUT", `/api/runtime/v1/projects/${projectId}/research/sources/${sourceId}/merge`)).toBe(false);
  });
});
