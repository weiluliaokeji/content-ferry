import type { FastifyInstance } from "fastify";
import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  RUNTIME_HANDSHAKE_PATH,
  RUNTIME_BOOTSTRAP_PATH,
  RUNTIME_API_PREFIX,
  RUNTIME_PROTOCOL_VERSION,
  type RuntimeCapability,
  type RuntimeErrorCode
} from "../../shared/runtime-contracts";
import { runtimeCompatibilityReportSchema, runtimeErrorResponseSchema, runtimeHandshakeRequestSchema, runtimeHandshakeResponseSchema } from "./runtime-contract-schemas";
import { RuntimeSessionError, RuntimeSessionManager, type RuntimeSessionIdentity } from "./runtime-session-manager";
import type { AccountPlatform, AccountRepository } from "../accounts/account-repository";
import { AccountAlreadyExistsError } from "../accounts/account-repository";
import type { ContentProjectRepository } from "../content/content-project-repository";
import type { ContentSourceService } from "../content/content-source-service";
import type { ContentBriefRepository } from "../content/content-brief-repository";
import type { ContentResearch, ContentResearchRepository } from "../content/content-research-repository";
import type { ContentOutlineRepository } from "../content/content-outline-repository";
import type { ResearchRun, ResearchRunRepository } from "../content/research-run-repository";
import type { ResearchTaskRepository } from "../content/research-task-repository";
import type { CredentialMigrationService } from "./credential-migration-service";
import type { CredentialVault } from "../security/credential-vault";
import type { ContentFerryPublishingServices } from "../core/contentferry-core";
import { CnblogsChannelError } from "../cnblogs/cnblogs-channel-service";
import { JuejinChannelError } from "../juejin/juejin-channel-service";
import { WechatApiError } from "../wechat/wechat-publishing-service";
import { FiftyoneCtoChannelError } from "../fiftyone-cto/fiftyone-cto-channel-service";
import { RESEARCH_DEPTHS } from "../../shared/research-state";
import { buildResearchPlan } from "../content/research-plan";
import { initialArticleTitle } from "../../shared/article-title";

const credentialKindsByPlatform: Record<AccountPlatform, readonly string[]> = {
  wechat_official: ["app_id", "app_secret", "callback_token"],
  csdn: ["cookie"],
  cnblogs: ["username", "api_key"],
  juejin: ["juejin_cookie", "juejin_aid", "juejin_uuid"],
  "51cto": ["fiftyone_cto_cookie"]
};

export interface RuntimeRouteCore {
  accounts: Pick<AccountRepository, "getWorkspaceById" | "listAccounts" | "createAccount" | "requireAccount" | "updateDisplayName" | "updateExternalAccountId" | "deleteAccount" | "updateProfile" | "saveCredential" | "listCredentialKinds" | "credentialStatus" | "saveCnblogsOptions" | "saveFiftyoneCtoOptions">;
  credentialVault?: CredentialVault;
  contentProjects: Pick<ContentProjectRepository, "list" | "require" | "create">;
  contentSources: Pick<ContentSourceService, "getArticle" | "saveArticle" | "createArticle" | "setArchived" | "getSourceConfig" | "preview" | "previewDirectory" | "setSource">;
  contentBriefs?: Pick<ContentBriefRepository, "get" | "save">;
  contentResearch?: Pick<ContentResearchRepository, "get" | "beginPlan" | "addSpecifiedSources" | "addManualWithId" | "updateAdoption" | "verifySpecifiedSourceFromManualCard" | "updateSpecifiedSource" | "split" | "merge">;
  contentOutlines?: Pick<ContentOutlineRepository, "get" | "getDraft" | "save" | "saveDraft">;
  researchRuns?: Pick<ResearchRunRepository, "list">;
  researchTasks?: Pick<ResearchTaskRepository, "list" | "require" | "requestCancel" | "requestPause" | "archive">;
  credentialMigration?: Pick<CredentialMigrationService, "listLegacyCiphertexts" | "replaceLegacyCiphertexts" | "completeIfNoLegacyCiphertextsRemain">;
  publishingServices?: ContentFerryPublishingServices;
}

function sendError(reply: { code(statusCode: number): { send(payload: unknown): unknown } }, status: number, code: RuntimeErrorCode, message: string, retryable: boolean): unknown {
  const payload = runtimeErrorResponseSchema.parse({ error: { code, message, retryable } });
  return reply.code(status).send(payload);
}

function toSafeResearchSnapshot(research: ContentResearch) {
  return {
    projectId: research.projectId,
    planMarkdown: research.planMarkdown,
    plan: research.plan ? {
      questions: research.plan.questions,
      evidenceDimensions: research.plan.evidenceDimensions,
      covered: research.plan.covered,
      gaps: research.plan.gaps,
      partial: research.plan.partial,
      updatedAt: research.plan.updatedAt
    } : null,
    sources: research.sources.slice(0, 100).map(({ id, title, url, excerpt, keyClaims, sourceType, adoptionStatus, retrievedAt, selected }) =>
      ({ id, title, url, excerpt, keyClaims, sourceType, adoptionStatus, retrievedAt, selected })),
    specifiedSources: research.specifiedSources.map(({ id, url, status, verificationNote, failureReason, createdAt, updatedAt }) =>
      ({ id, url, status, verificationNote, failureReason, createdAt, updatedAt })),
    updatedAt: research.updatedAt
  };
}

function toSafeResearchRun(run: ResearchRun) {
  return { ...run, research: toSafeResearchSnapshot(run.research) };
}

function bearerToken(authorization: string | undefined): string | undefined {
  const match = authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/);
  return match?.[1];
}

export function registerRuntimeRoutes(server: FastifyInstance, sessions: RuntimeSessionManager): void {
  server.get(`${RUNTIME_API_PREFIX}/compatibility`, async (request, reply) => {
    const query = z.object({
      minimumProtocol: z.coerce.number().int().min(1),
      maximumProtocol: z.coerce.number().int().min(1),
      minimumSchema: z.coerce.number().int().min(0),
      maximumSchema: z.coerce.number().int().min(0)
    }).refine((range) => range.maximumProtocol >= range.minimumProtocol && range.maximumSchema >= range.minimumSchema)
      .safeParse(request.query);
    if (!query.success) return sendError(reply, 400, "validation_failed", "兼容性检查参数无效。", false);
    const runtime = sessions.runtimeInfo();
    const protocolCompatible = query.data.minimumProtocol <= RUNTIME_PROTOCOL_VERSION && query.data.maximumProtocol >= RUNTIME_PROTOCOL_VERSION;
    const databaseSchemaCompatible = query.data.minimumSchema <= runtime.databaseSchemaVersion && query.data.maximumSchema >= runtime.databaseSchemaVersion;
    return runtimeCompatibilityReportSchema.parse({
      runtimeVersion: runtime.runtimeVersion,
      runtimeProtocolVersion: RUNTIME_PROTOCOL_VERSION,
      databaseSchemaVersion: runtime.databaseSchemaVersion,
      protocolCompatible,
      databaseSchemaCompatible,
      compatible: protocolCompatible && databaseSchemaCompatible
    });
  });

  server.post(RUNTIME_HANDSHAKE_PATH, async (request, reply) => {
    const parsed = runtimeHandshakeRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      request.log.warn({ issueCount: parsed.error.issues.length }, "Runtime handshake rejected by input validation");
      return sendError(reply, 400, "validation_failed", "连接请求格式无效，请检查插件版本和工作区设置。", false);
    }

    try {
      const response = runtimeHandshakeResponseSchema.parse(sessions.handshake(parsed.data));
      return reply.code(200).send(response);
    } catch (error) {
      if (error instanceof RuntimeSessionError) {
        const status = error.code === "unauthorized" ? 401 : error.code === "workspace_not_found" ? 404 : 409;
        return sendError(reply, status, error.code, error.message, error.code === "unauthorized");
      }
      request.log.error({ errorName: error instanceof Error ? error.name : "unknown" }, "Runtime handshake failed");
      return sendError(reply, 500, "internal_error", "文渡运行时无法完成连接，请检查运行状态后重试。", true);
    }
  });

  server.get(`${RUNTIME_API_PREFIX}/session`, async (request, reply) => {
    try {
      const identity = sessions.authenticate(bearerToken(request.headers.authorization));
      return {
        clientId: identity.clientId,
        clientKind: identity.clientKind,
        workspaceId: identity.workspaceId,
        capabilities: identity.capabilities
      };
    } catch (error) {
      if (error instanceof RuntimeSessionError) return sendError(reply, 401, "unauthorized", error.message, true);
      request.log.error({ errorName: error instanceof Error ? error.name : "unknown" }, "Runtime session check failed");
      return sendError(reply, 500, "internal_error", "文渡运行时无法验证当前连接。", true);
    }
  });

  server.get(`${RUNTIME_API_PREFIX}/health`, async (request, reply) => {
    try {
      const identity = sessions.authenticate(bearerToken(request.headers.authorization));
      return {
        status: "ok",
        ...sessions.runtimeInfo(),
        workspaceId: identity.workspaceId
      };
    } catch (error) {
      if (error instanceof RuntimeSessionError) return sendError(reply, 401, "unauthorized", error.message, true);
      request.log.error({ errorName: error instanceof Error ? error.name : "unknown" }, "Runtime health check failed");
      return sendError(reply, 500, "internal_error", "文渡运行时状态暂时不可用。", true);
    }
  });
}

/** Exchange the DPAPI-protected instance secret for a client-bound one-use handshake credential. */
export function registerRuntimeBootstrapRoute(
  server: FastifyInstance,
  sessions: RuntimeSessionManager,
  bootstrapSecret: string
): void {
  const expected = createHash("sha256").update(bootstrapSecret, "utf8").digest();
  server.post(RUNTIME_BOOTSTRAP_PATH, async (request, reply) => {
    const parsed = z.object({ clientId: z.string().trim().min(1).max(128), bootstrapSecret: z.string().min(32).max(256) }).strict().safeParse(request.body);
    if (!parsed.success) return sendError(reply, 400, "validation_failed", "本地运行时引导请求无效。", false);
    const supplied = createHash("sha256").update(parsed.data.bootstrapSecret, "utf8").digest();
    if (!timingSafeEqual(expected, supplied)) return sendError(reply, 401, "unauthorized", "本地运行时引导密钥无效，请检查当前 Windows 用户和数据目录。", false);
    return reply.code(201).send({ bootstrapCredential: sessions.issueBootstrapCredential(parsed.data.clientId) });
  });
}

function authenticateRequest(
  sessions: RuntimeSessionManager,
  authorization: string | undefined,
  capability: RuntimeCapability
): RuntimeSessionIdentity {
  const identity = sessions.authenticate(bearerToken(authorization));
  sessions.requireCapability(identity, capability);
  return identity;
}

function contentVersion(article: { frontMatter: string; markdown: string }): string {
  return createHash("sha256").update(`${article.frontMatter}\0${article.markdown}`, "utf8").digest("hex");
}

/** Register the first workspace-scoped content operations exposed to clients. */
export function registerRuntimeContentRoutes(
  server: FastifyInstance,
  sessions: RuntimeSessionManager,
  core: RuntimeRouteCore
): void {
  if (core.credentialMigration) {
    server.get(`${RUNTIME_API_PREFIX}/credentials/migration`, async (request, reply) => {
      try {
        const identity = authenticateRequest(sessions, request.headers.authorization, "accounts:manage");
        if (identity.clientKind !== "electron") return sendError(reply, 403, "capability_denied", "凭据迁移只能由文渡桌面端执行。", false);
        return { credentials: core.credentialMigration!.listLegacyCiphertexts() };
      } catch (error) {
        return handleRuntimeRouteError(request.log, reply, error);
      }
    });

    server.put(`${RUNTIME_API_PREFIX}/credentials/migration`, async (request, reply) => {
      try {
        const identity = authenticateRequest(sessions, request.headers.authorization, "accounts:manage");
        if (identity.clientKind !== "electron") return sendError(reply, 403, "capability_denied", "凭据迁移只能由文渡桌面端执行。", false);
        const parsed = z.object({ credentials: z.array(z.object({
          secretId: z.string().uuid(),
          expectedCiphertextSha256: z.string().regex(/^[a-f0-9]{64}$/u),
          encryptedValue: z.string().min(24).max(16384).refine((value) => {
            try { return Buffer.from(value, "base64").toString("base64") === value; } catch { return false; }
          })
        }).strict()).max(1000) }).strict().safeParse(request.body);
        if (!parsed.success) return sendError(reply, 400, "validation_failed", "凭据迁移清单无效。", false);
        const entries = parsed.data.credentials.map(({ secretId, expectedCiphertextSha256, encryptedValue }) => ({ secretId, expectedCiphertextSha256, encryptedValue: Buffer.from(encryptedValue, "base64") }));
        const migratedCount = core.credentialMigration!.replaceLegacyCiphertexts(entries);
        return { migratedCount };
      } catch (error) {
        return handleRuntimeRouteError(request.log, reply, error);
      }
    });

    server.post(`${RUNTIME_API_PREFIX}/credentials/migration/complete`, async (request, reply) => {
      try {
        const identity = authenticateRequest(sessions, request.headers.authorization, "accounts:manage");
        if (identity.clientKind !== "electron") return sendError(reply, 403, "capability_denied", "凭据迁移只能由文渡桌面端完成。", false);
        if (!core.credentialMigration!.completeIfNoLegacyCiphertextsRemain()) {
          return sendError(reply, 409, "state_conflict", "仍有旧版凭据未迁移；后台发布任务暂不恢复。", true);
        }
        return { complete: true };
      } catch (error) {
        return handleRuntimeRouteError(request.log, reply, error);
      }
    });
  }

  server.post(`${RUNTIME_API_PREFIX}/accounts`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "accounts:manage");
      const parsed = z.object({
        platform: z.enum(["wechat_official", "csdn", "cnblogs", "juejin", "51cto"]),
        displayName: z.string().trim().min(1).max(120),
        externalAccountId: z.string().trim().max(500).optional()
      }).strict().safeParse(request.body);
      if (!parsed.success) return sendError(reply, 400, "validation_failed", "账号信息无效，请检查平台和名称。", false);
      const account = core.accounts.createAccount({ workspaceId: identity.workspaceId, ...parsed.data });
      return reply.code(201).send({
        id: account.id,
        platform: account.platform,
        displayName: account.displayName,
        externalAccountId: account.externalAccountId,
        credentialsConfigured: account.credentialsConfigured,
        profile: account.profile,
        cnblogsCategories: account.cnblogsCategories,
        cnblogsTags: account.cnblogsTags,
        fiftyoneCtoPidOptions: account.fiftyoneCtoPidOptions,
        fiftyoneCtoCateOptions: account.fiftyoneCtoCateOptions,
        fiftyoneCtoCateOptionsByPid: account.fiftyoneCtoCateOptionsByPid
      });
    } catch (error) {
      if (error instanceof AccountAlreadyExistsError) return sendError(reply, 409, "state_conflict", error.message, false);
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.put<{ Params: { accountId: string } }>(`${RUNTIME_API_PREFIX}/accounts/:accountId/profile`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "accounts:manage");
      const accountId = z.string().uuid().safeParse(request.params.accountId);
      if (!accountId.success) return sendError(reply, 400, "validation_failed", "账号标识无效。", false);
      const parsed = z.object({
        positioning: z.string().max(2000),
        targetAudience: z.string().max(2000),
        prohibitedTopics: z.string().max(2000),
        writingStyle: z.string().max(2000),
        regularColumns: z.string().max(2000),
        articleSignature: z.string().max(1000)
      }).strict().safeParse(request.body);
      if (!parsed.success) return sendError(reply, 400, "validation_failed", "账号资料无效。", false);
      const account = core.accounts.requireAccount(accountId.data);
      if (account.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到账号。", false);
      const updated = core.accounts.updateProfile(account.id, parsed.data);
      return {
        id: updated.id,
        platform: updated.platform,
        displayName: updated.displayName,
        credentialsConfigured: updated.credentialsConfigured,
        profile: updated.profile,
        cnblogsCategories: updated.cnblogsCategories,
        cnblogsTags: updated.cnblogsTags,
        fiftyoneCtoPidOptions: updated.fiftyoneCtoPidOptions,
        fiftyoneCtoCateOptions: updated.fiftyoneCtoCateOptions,
        fiftyoneCtoCateOptionsByPid: updated.fiftyoneCtoCateOptionsByPid
      };
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.put<{ Params: { accountId: string } }>(`${RUNTIME_API_PREFIX}/accounts/:accountId`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "accounts:manage");
      const accountId = z.string().uuid().safeParse(request.params.accountId);
      if (!accountId.success) return sendError(reply, 400, "validation_failed", "账号标识无效。", false);
      const parsed = z.object({
        displayName: z.string().trim().min(1).max(80).optional(),
        externalAccountId: z.string().trim().max(200).optional()
      }).strict().refine((value) => value.displayName !== undefined || value.externalAccountId !== undefined).safeParse(request.body);
      if (!parsed.success) return sendError(reply, 400, "validation_failed", "账号更新参数无效。", false);
      const account = core.accounts.requireAccount(accountId.data);
      if (account.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到账号。", false);
      if (parsed.data.displayName !== undefined) core.accounts.updateDisplayName(account.id, parsed.data.displayName);
      const updated = parsed.data.externalAccountId !== undefined
        ? core.accounts.updateExternalAccountId(account.id, parsed.data.externalAccountId)
        : core.accounts.requireAccount(account.id);
      return { ...updated, workspaceId: identity.workspaceId };
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.delete<{ Params: { accountId: string } }>(`${RUNTIME_API_PREFIX}/accounts/:accountId`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "accounts:manage");
      const accountId = z.string().uuid().safeParse(request.params.accountId);
      if (!accountId.success) return sendError(reply, 400, "validation_failed", "账号标识无效。", false);
      const account = core.accounts.requireAccount(accountId.data);
      if (account.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到账号。", false);
      core.accounts.deleteAccount(account.id);
      return reply.code(204).send();
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.put<{ Params: { accountId: string } }>(`${RUNTIME_API_PREFIX}/accounts/:accountId/platform-options`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "accounts:manage");
      const accountId = z.string().uuid().safeParse(request.params.accountId);
      if (!accountId.success) return sendError(reply, 400, "validation_failed", "账号标识无效。", false);
      const account = core.accounts.requireAccount(accountId.data);
      if (account.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到账号。", false);
      if (account.platform === "cnblogs") {
        const parsed = z.object({ categories: z.array(z.string().max(200)).max(500), tags: z.array(z.string().max(200)).max(500) }).strict().safeParse(request.body);
        if (!parsed.success) return sendError(reply, 400, "validation_failed", "博客园账号选项无效。", false);
        return core.accounts.saveCnblogsOptions(account.id, parsed.data.categories, parsed.data.tags);
      }
      if (account.platform === "51cto") {
        const option = z.object({ value: z.string().min(1).max(12), label: z.string().min(1).max(200) });
        const parsed = z.object({
          pidOptions: z.array(option).max(500),
          cateOptions: z.array(option).max(500),
          cateOptionsByPid: z.record(z.string(), z.array(option).max(500)).optional()
        }).strict().safeParse(request.body);
        if (!parsed.success) return sendError(reply, 400, "validation_failed", "51CTO 账号选项无效。", false);
        return core.accounts.saveFiftyoneCtoOptions(account.id, parsed.data.pidOptions, parsed.data.cateOptions, parsed.data.cateOptionsByPid);
      }
      return sendError(reply, 400, "validation_failed", "该账号平台没有可配置的发布选项。", false);
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.get(`${RUNTIME_API_PREFIX}/accounts`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "accounts:read");
      return {
        workspaceId: identity.workspaceId,
        accounts: core.accounts.listAccounts(identity.workspaceId).map((account) => ({
          id: account.id,
          platform: account.platform,
          displayName: account.displayName,
          credentialsConfigured: account.credentialsConfigured,
          profile: account.profile,
          cnblogsCategories: account.cnblogsCategories,
          cnblogsTags: account.cnblogsTags,
          fiftyoneCtoPidOptions: account.fiftyoneCtoPidOptions,
          fiftyoneCtoCateOptions: account.fiftyoneCtoCateOptions,
          fiftyoneCtoCateOptionsByPid: account.fiftyoneCtoCateOptionsByPid
        }))
      };
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.get<{ Params: { accountId: string } }>(`${RUNTIME_API_PREFIX}/accounts/:accountId/credentials`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "accounts:read");
      const accountId = z.string().uuid().safeParse(request.params.accountId);
      if (!accountId.success) return sendError(reply, 400, "validation_failed", "账号标识无效。", false);
      const account = core.accounts.requireAccount(accountId.data);
      if (account.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到账号。", false);
      const status = core.credentialVault ? core.accounts.credentialStatus(account.id, core.credentialVault) : undefined;
      return {
        accountId: account.id,
        configuredKinds: core.accounts.listCredentialKinds(account.id),
        // These identifiers are intentionally visible in the existing account UI. Secret values remain booleans only.
        appId: status?.appId ?? "",
        localCallbackUrl: `http://127.0.0.1:${request.raw.socket.localPort ?? 4318}/wechat/callback/${account.id}`,
        cnblogsUsername: status?.cnblogsUsername ?? "",
        appSecretConfigured: status?.appSecretConfigured ?? false,
        callbackTokenConfigured: status?.callbackTokenConfigured ?? false,
        cnblogsApiKeyConfigured: status?.cnblogsApiKeyConfigured ?? false,
        juejinCookieConfigured: status?.juejinCookieConfigured ?? false,
        juejinAidConfigured: status?.juejinAidConfigured ?? false,
        juejinUuidConfigured: status?.juejinUuidConfigured ?? false,
        fiftyoneCtoCookieConfigured: status?.fiftyoneCtoCookieConfigured ?? false
      };
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.put<{ Params: { accountId: string; credentialKind: string } }>(`${RUNTIME_API_PREFIX}/accounts/:accountId/credentials/:credentialKind`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "accounts:manage");
      if (!core.credentialVault) return sendError(reply, 501, "state_conflict", "当前运行时未启用受保护的凭据存储。", false);
      const params = z.object({
        accountId: z.string().uuid(),
        credentialKind: z.enum(["app_id", "app_secret", "callback_token", "cookie", "username", "api_key", "juejin_cookie", "juejin_aid", "juejin_uuid", "fiftyone_cto_cookie"])
      }).strict().safeParse(request.params);
      if (!params.success) return sendError(reply, 400, "validation_failed", "账号凭据类型无效。", false);
      const parsed = z.object({ secret: z.string().min(1).max(10_000) }).strict().safeParse(request.body);
      if (!parsed.success) return sendError(reply, 400, "validation_failed", "账号凭据内容无效。", false);
      const account = core.accounts.requireAccount(params.data.accountId);
      if (account.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到账号。", false);
      if (!credentialKindsByPlatform[account.platform].includes(params.data.credentialKind)) {
        return sendError(reply, 400, "validation_failed", "凭据类型与该账号平台不匹配。", false);
      }
      core.accounts.saveCredential(account.id, params.data.credentialKind, parsed.data.secret, core.credentialVault);
      return reply.code(204).send();
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.get(`${RUNTIME_API_PREFIX}/workspace/content-source`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "workspace:read");
      const source = core.contentSources.getSourceConfig(identity.workspaceId);
      return source ? { rootPath: source.rootPath, sourceType: source.sourceType, pattern: source.pattern } : { rootPath: null };
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.get(`${RUNTIME_API_PREFIX}/workspace/content-source/preview`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "workspace:read");
      return core.contentSources.preview(identity.workspaceId);
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.post(`${RUNTIME_API_PREFIX}/workspace/content-source/preview-candidate`, async (request, reply) => {
    try {
      authenticateRequest(sessions, request.headers.authorization, "workspace:manage");
      const parsed = z.object({
        rootPath: z.string().trim().min(1).max(2000),
        sourceType: z.enum(["vitepress", "plain"]).optional()
      }).strict().safeParse(request.body);
      if (!parsed.success) return sendError(reply, 400, "validation_failed", "文章目录预览参数无效。", false);
      return core.contentSources.previewDirectory(parsed.data.rootPath, parsed.data.sourceType);
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.put(`${RUNTIME_API_PREFIX}/workspace/content-source`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "workspace:manage");
      const patternSchema = z.object({
        baseDir: z.string().trim().min(1).max(500),
        entryFile: z.string().trim().min(1).max(128),
        assetDir: z.string().trim().min(1).max(128),
        extraIgnoreDirs: z.array(z.string().trim().min(1).max(128)).max(64)
      }).partial().strict();
      const parsed = z.object({
        rootPath: z.string().trim().min(1).max(2000),
        sourceType: z.enum(["vitepress", "plain"]).optional(),
        pattern: patternSchema.optional()
      }).strict().safeParse(request.body);
      if (!parsed.success) return sendError(reply, 400, "validation_failed", "文章目录配置无效。", false);
      const rootPath = core.contentSources.setSource(identity.workspaceId, parsed.data.rootPath, parsed.data.sourceType, parsed.data.pattern);
      return { rootPath, sourceType: parsed.data.sourceType ?? "vitepress" };
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.get(`${RUNTIME_API_PREFIX}/workspace`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "workspace:read");
      const workspace = core.accounts.getWorkspaceById(identity.workspaceId);
      if (!workspace) return sendError(reply, 404, "workspace_not_found", "所选工作区不存在或不可用。", false);
      return workspace;
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.get(`${RUNTIME_API_PREFIX}/projects`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "content:read");
      return { projects: core.contentProjects.list(identity.workspaceId), workspaceId: identity.workspaceId };
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.post(`${RUNTIME_API_PREFIX}/projects`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "content:write");
      const parsed = z.object({
        topic: z.string().trim().min(1).max(200),
        title: z.string().trim().min(1).max(200).optional(),
        sourceRelativePath: z.string().trim().min(1).max(1000).optional(),
        targetAccountId: z.string().uuid().optional(),
        brief: z.object({
          topic: z.string().trim().min(1).max(200).optional(),
          objective: z.string().max(4000).optional(),
          audience: z.string().max(2000).optional(),
          angle: z.string().max(2000).optional(),
          sourceNotes: z.string().max(8000).optional(),
          draftDepthPreference: z.union([z.literal("concise"), z.literal("standard"), z.literal("detailed"), z.null()]).optional()
        }).strict().optional(),
        researchDepth: z.enum(RESEARCH_DEPTHS).default("balanced"),
        specifiedSources: z.array(z.string().url().max(2000).refine((value) => {
          try {
            const url = new URL(value);
            return (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password;
          } catch { return false; }
        })).max(50).default([])
      }).strict().safeParse(request.body);
      if (!parsed.success) return sendError(reply, 400, "validation_failed", "文章项目参数无效。", false);
      if (parsed.data.targetAccountId) {
        const account = core.accounts.requireAccount(parsed.data.targetAccountId);
        if (account.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到目标账号。", false);
      }
      let sourceRelativePath = parsed.data.sourceRelativePath;
      const projectTopic = sourceRelativePath ? parsed.data.title ?? parsed.data.topic : initialArticleTitle(parsed.data.topic, parsed.data.title);
      if (sourceRelativePath) core.contentSources.getArticle(identity.workspaceId, sourceRelativePath);
      else sourceRelativePath = core.contentSources.createArticle(identity.workspaceId, projectTopic).relativePath;
      const project = core.contentProjects.create({ workspaceId: identity.workspaceId, topic: projectTopic,
        sourceRelativePath,
        ...(parsed.data.targetAccountId ? { targetAccountId: parsed.data.targetAccountId } : {}) });
      const brief = parsed.data.brief;
      const briefTopic = brief?.topic ?? project.topic;
      if (brief && core.contentBriefs) core.contentBriefs.save(project.id, {
        topic: briefTopic, objective: brief.objective ?? "", audience: brief.audience ?? "",
        angle: brief.angle ?? "", sourceNotes: brief.sourceNotes ?? "", draftDepthPreference: brief.draftDepthPreference ?? null
      });
      if (core.contentResearch) {
        if (parsed.data.specifiedSources.length > 0) core.contentResearch.addSpecifiedSources(project.id, parsed.data.specifiedSources);
        core.contentResearch.beginPlan(project.id, buildResearchPlan({
          topic: briefTopic, objective: brief?.objective ?? "", angle: brief?.angle ?? "", sourceNotes: brief?.sourceNotes ?? "",
          depth: parsed.data.researchDepth
        }));
      }
      return reply.code(201).send(project);
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.get<{ Params: { projectId: string } }>(`${RUNTIME_API_PREFIX}/projects/:projectId`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "content:read");
      const projectId = z.string().uuid().safeParse(request.params.projectId);
      if (!projectId.success) return sendError(reply, 400, "validation_failed", "文章项目标识无效。", false);
      const project = core.contentProjects.require(projectId.data);
      if (project.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到文章项目。", false);
      return project;
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.get<{ Params: { projectId: string } }>(`${RUNTIME_API_PREFIX}/projects/:projectId/context`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "content:read");
      const projectId = z.string().uuid().safeParse(request.params.projectId);
      if (!projectId.success) return sendError(reply, 400, "validation_failed", "文章项目标识无效。", false);
      const project = core.contentProjects.require(projectId.data);
      if (project.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到文章项目。", false);
      if (!core.contentBriefs || !core.contentResearch || !core.contentOutlines) {
        return sendError(reply, 501, "state_conflict", "当前运行时尚未提供完整的文章上下文。", false);
      }

      const account = project.targetAccountId
        ? core.accounts.listAccounts(identity.workspaceId).find((item) => item.id === project.targetAccountId)
        : undefined;
      const research = core.contentResearch.get(project.id);
      return {
        project: {
          id: project.id,
          topic: project.topic,
          status: project.status,
          sourceRelativePath: project.sourceRelativePath,
          briefReady: project.briefReady,
          researchReady: project.researchReady,
          outlineReady: project.outlineReady,
          draftReady: project.draftReady,
          reviewStatus: project.reviewStatus
        },
        brief: core.contentBriefs.get(project.id),
        targetAccount: account ? {
          id: account.id,
          platform: account.platform,
          displayName: account.displayName,
          profile: account.profile
        } : null,
        research: {
          planMarkdown: research.planMarkdown,
          sources: research.sources.filter((source) => source.selected).slice(0, 20).map((source) => ({
            title: source.title,
            url: source.url,
            excerpt: source.excerpt.slice(0, 2000),
            keyClaims: source.keyClaims.slice(0, 10),
            sourceType: source.sourceType,
            adoptionStatus: source.adoptionStatus
          })),
          specifiedSources: research.specifiedSources.map((source) => ({ url: source.url, status: source.status }))
        },
        outline: project.outlineReady ? core.contentOutlines.get(project.id) : null
      };
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.get<{ Params: { projectId: string } }>(`${RUNTIME_API_PREFIX}/projects/:projectId/brief`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "content:read");
      const projectId = z.string().uuid().safeParse(request.params.projectId);
      if (!projectId.success) return sendError(reply, 400, "validation_failed", "文章项目标识无效。", false);
      const project = core.contentProjects.require(projectId.data);
      if (project.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到文章项目。", false);
      if (!core.contentBriefs) return sendError(reply, 501, "state_conflict", "当前运行时尚未提供创作简报。", false);
      return core.contentBriefs.get(project.id);
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.put<{ Params: { projectId: string } }>(`${RUNTIME_API_PREFIX}/projects/:projectId/brief`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "content:write");
      const projectId = z.string().uuid().safeParse(request.params.projectId);
      if (!projectId.success) return sendError(reply, 400, "validation_failed", "文章项目标识无效。", false);
      const project = core.contentProjects.require(projectId.data);
      if (project.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到文章项目。", false);
      if (!core.contentBriefs) return sendError(reply, 501, "state_conflict", "当前运行时尚未提供创作简报。", false);
      const parsed = z.object({
        topic: z.string().trim().min(1).max(200),
        objective: z.string().max(4000),
        audience: z.string().max(2000),
        angle: z.string().max(2000),
        sourceNotes: z.string().max(8000),
        draftDepthPreference: z.union([z.literal("concise"), z.literal("standard"), z.literal("detailed"), z.null()]).optional()
      }).strict().safeParse(request.body);
      if (!parsed.success) return sendError(reply, 400, "validation_failed", "创作简报内容无效。", false);
      return core.contentBriefs.save(project.id, parsed.data);
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.get<{ Params: { projectId: string } }>(`${RUNTIME_API_PREFIX}/projects/:projectId/outline`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "content:read");
      const projectId = z.string().uuid().safeParse(request.params.projectId);
      if (!projectId.success) return sendError(reply, 400, "validation_failed", "文章项目标识无效。", false);
      const project = core.contentProjects.require(projectId.data);
      if (project.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到文章项目。", false);
      if (!core.contentOutlines) return sendError(reply, 501, "state_conflict", "当前运行时尚未提供文章提纲。", false);
      return {
        outline: project.outlineReady ? core.contentOutlines.get(project.id) : null,
        draft: core.contentOutlines.getDraft(project.id)
      };
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.put<{ Params: { projectId: string } }>(`${RUNTIME_API_PREFIX}/projects/:projectId/outline`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "content:write");
      const projectId = z.string().uuid().safeParse(request.params.projectId);
      if (!projectId.success) return sendError(reply, 400, "validation_failed", "文章项目标识无效。", false);
      const project = core.contentProjects.require(projectId.data);
      if (project.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到文章项目。", false);
      if (!core.contentOutlines) return sendError(reply, 501, "state_conflict", "当前运行时尚未提供文章提纲。", false);
      const parsed = z.object({ markdown: z.string().trim().min(1).max(100_000), draft: z.boolean().default(false) }).strict().safeParse(request.body);
      if (!parsed.success) return sendError(reply, 400, "validation_failed", "文章提纲无效。", false);
      return parsed.data.draft
        ? core.contentOutlines.saveDraft(project.id, parsed.data.markdown)
        : core.contentOutlines.save(project.id, parsed.data.markdown);
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.get<{ Params: { projectId: string } }>(`${RUNTIME_API_PREFIX}/projects/:projectId/research`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "research:read");
      const projectId = z.string().uuid().safeParse(request.params.projectId);
      if (!projectId.success) return sendError(reply, 400, "validation_failed", "文章项目标识无效。", false);
      const project = core.contentProjects.require(projectId.data);
      if (project.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到文章项目。", false);
      if (!core.contentResearch) return sendError(reply, 501, "state_conflict", "当前运行时尚未提供资料管理。", false);
      return toSafeResearchSnapshot(core.contentResearch.get(project.id));
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.get<{ Params: { projectId: string } }>(`${RUNTIME_API_PREFIX}/projects/:projectId/research/tasks`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "research:read");
      const projectId = z.string().uuid().safeParse(request.params.projectId);
      if (!projectId.success) return sendError(reply, 400, "validation_failed", "文章项目标识无效。", false);
      const project = core.contentProjects.require(projectId.data);
      if (project.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到文章项目。", false);
      if (!core.researchTasks) return sendError(reply, 501, "state_conflict", "当前运行时尚未提供研究任务记录。", false);
      return { items: core.researchTasks.list(project.id) };
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.get<{ Params: { projectId: string } }>(`${RUNTIME_API_PREFIX}/projects/:projectId/research/runs`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "research:read");
      const projectId = z.string().uuid().safeParse(request.params.projectId);
      if (!projectId.success) return sendError(reply, 400, "validation_failed", "文章项目标识无效。", false);
      const project = core.contentProjects.require(projectId.data);
      if (project.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到文章项目。", false);
      if (!core.researchRuns) return sendError(reply, 501, "state_conflict", "当前运行时尚未提供研究运行记录。", false);
      return { items: core.researchRuns.list(project.id).map(toSafeResearchRun) };
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  for (const action of ["cancel", "pause", "archive"] as const) {
    server.post<{ Params: { projectId: string; taskId: string } }>(`${RUNTIME_API_PREFIX}/projects/:projectId/research/tasks/:taskId/${action}`, async (request, reply) => {
      try {
        const identity = authenticateRequest(sessions, request.headers.authorization, "research:run");
        const params = z.object({ projectId: z.string().uuid(), taskId: z.string().uuid() }).strict().safeParse(request.params);
        if (!params.success) return sendError(reply, 400, "validation_failed", "研究任务标识无效。", false);
        const project = core.contentProjects.require(params.data.projectId);
        if (project.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到研究任务。", false);
        if (!core.researchTasks) return sendError(reply, 501, "state_conflict", "当前运行时尚未提供研究任务记录。", false);
        const task = core.researchTasks.require(params.data.taskId);
        if (task.projectId !== project.id) return sendError(reply, 404, "resource_not_found", "找不到研究任务。", false);
        if (action === "cancel") return core.researchTasks.requestCancel(task.id);
        if (action === "pause") return core.researchTasks.requestPause(task.id);
        return core.researchTasks.archive(task.id);
      } catch (error) {
        return handleRuntimeRouteError(request.log, reply, error);
      }
    });
  }

  server.post<{ Params: { projectId: string } }>(`${RUNTIME_API_PREFIX}/projects/:projectId/research/specified-sources`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "research:run");
      const projectId = z.string().uuid().safeParse(request.params.projectId);
      if (!projectId.success) return sendError(reply, 400, "validation_failed", "文章项目标识无效。", false);
      const project = core.contentProjects.require(projectId.data);
      if (project.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到文章项目。", false);
      if (!core.contentResearch) return sendError(reply, 501, "state_conflict", "当前运行时尚未提供资料管理。", false);
      const parsed = z.object({
        urls: z.array(z.string().url().max(2000).refine((value) => {
          try {
            const url = new URL(value);
            return (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password;
          } catch { return false; }
        })).min(1).max(50)
      }).strict().safeParse(request.body);
      if (!parsed.success) return sendError(reply, 400, "validation_failed", "指定资料链接无效。", false);
      const research = core.contentResearch.addSpecifiedSources(project.id, parsed.data.urls);
      return { specifiedSources: research.specifiedSources };
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.post<{ Params: { projectId: string } }>(`${RUNTIME_API_PREFIX}/projects/:projectId/research/manual-notes`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "research:run");
      const projectId = z.string().uuid().safeParse(request.params.projectId);
      if (!projectId.success) return sendError(reply, 400, "validation_failed", "文章项目标识无效。", false);
      const project = core.contentProjects.require(projectId.data);
      if (project.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到文章项目。", false);
      if (!core.contentResearch) return sendError(reply, 501, "state_conflict", "当前运行时尚未提供资料管理。", false);
      const parsed = z.object({
        title: z.string().trim().min(1).max(300),
        excerpt: z.string().trim().min(1).max(8000),
        keyClaims: z.array(z.string().trim().min(1).max(1000)).max(30)
      }).strict().safeParse(request.body);
      if (!parsed.success) return sendError(reply, 400, "validation_failed", "手工资料卡内容无效。", false);
      const result = core.contentResearch.addManualWithId(project.id, { ...parsed.data, adoptionStatus: "pending_verification" });
      return { sourceId: result.sourceId, saved: true, verificationRequired: true };
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.post<{ Params: { projectId: string } }>(`${RUNTIME_API_PREFIX}/projects/:projectId/research/sources`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "research:run");
      const projectId = z.string().uuid().safeParse(request.params.projectId);
      if (!projectId.success) return sendError(reply, 400, "validation_failed", "文章项目标识无效。", false);
      const project = core.contentProjects.require(projectId.data);
      if (project.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到文章项目。", false);
      if (!core.contentResearch) return sendError(reply, 501, "state_conflict", "当前运行时尚未提供资料管理。", false);
      const publicUrl = z.string().trim().max(4000).refine((value) => {
        try {
          const url = new URL(value);
          return (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password;
        } catch { return false; }
      });
      const evidenceSchema = z.object({
        claim: z.string().trim().min(1).max(500),
        recommendation: z.string().trim().min(1).max(500),
        qualityReason: z.string().trim().min(1).max(500),
        freshness: z.string().trim().min(1).max(500),
        boundary: z.string().trim().min(1).max(500),
        kind: z.enum(["official", "review", "experience", "counterexample", "manual"]),
        sourceUrls: z.array(publicUrl).min(1).max(20),
        snapshots: z.array(z.object({ url: publicUrl, excerpt: z.string().max(2000), capturedAt: z.string().max(80), sha256: z.string().regex(/^[0-9a-f]{64}$/i) }).strict()).max(20)
      }).strict();
      const parsed = z.object({
        title: z.string().trim().min(1).max(300),
        url: publicUrl.optional(),
        excerpt: z.string().trim().min(1).max(5000),
        keyClaims: z.array(z.string().trim().min(1).max(1000)).max(10).default([]),
        adoptionStatus: z.enum(["adopted", "pending_verification"]).optional(),
        evidence: evidenceSchema.optional()
      }).strict().safeParse(request.body);
      if (!parsed.success) return sendError(reply, 400, "validation_failed", "手工资料卡内容无效。", false);
      core.contentResearch.addManualWithId(project.id, { ...parsed.data, adoptionStatus: "pending_verification" });
      core.contentResearch.verifySpecifiedSourceFromManualCard(project.id, parsed.data.url, `手工补录摘要：${parsed.data.title}`);
      return core.contentResearch.get(project.id);
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.put<{ Params: { projectId: string; sourceId: string } }>(`${RUNTIME_API_PREFIX}/projects/:projectId/research/sources/:sourceId/review`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "research:run");
      const params = z.object({ projectId: z.string().uuid(), sourceId: z.string().uuid() }).safeParse(request.params);
      if (!params.success) return sendError(reply, 400, "validation_failed", "文章项目或资料标识无效。", false);
      const project = core.contentProjects.require(params.data.projectId);
      if (project.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到文章项目。", false);
      if (!core.contentResearch) return sendError(reply, 501, "state_conflict", "当前运行时尚未提供资料管理。", false);
      const parsed = z.object({ adoptionStatus: z.enum(["adopted", "rejected", "pending_verification"]), confirmed: z.literal(true) }).strict().safeParse(request.body);
      if (!parsed.success) return sendError(reply, 400, "validation_failed", "审核资料需要用户明确确认采纳、拒绝或退回待核验。", false);
      if (!core.contentResearch.get(project.id).sources.some((item) => item.id === params.data.sourceId)) {
        return sendError(reply, 404, "resource_not_found", "找不到这张资料卡。", false);
      }
      const research = core.contentResearch.updateAdoption(project.id, params.data.sourceId, parsed.data.adoptionStatus);
      const source = research.sources.find((item) => item.id === params.data.sourceId);
      if (!source) return sendError(reply, 404, "resource_not_found", "找不到这张资料卡。", false);
      return { sourceId: source.id, adoptionStatus: source.adoptionStatus, selected: source.selected };
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.put<{ Params: { projectId: string; sourceId: string } }>(`${RUNTIME_API_PREFIX}/projects/:projectId/research/specified-sources/:sourceId`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "research:run");
      const params = z.object({ projectId: z.string().uuid(), sourceId: z.string().uuid() }).safeParse(request.params);
      if (!params.success) return sendError(reply, 400, "validation_failed", "文章项目或资料标识无效。", false);
      const project = core.contentProjects.require(params.data.projectId);
      if (project.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到文章项目。", false);
      if (!core.contentResearch) return sendError(reply, 501, "state_conflict", "当前运行时尚未提供资料管理。", false);
      const parsed = z.object({
        status: z.enum(["pending_manual_verification", "verified", "rejected", "failed"]),
        verificationNote: z.string().trim().max(5000).default(""),
        failureReason: z.string().trim().max(5000).default("")
      }).strict().superRefine((value, ctx) => {
        if (value.status === "verified" && !value.verificationNote) ctx.addIssue({ code: "custom", message: "核验说明不能为空。", path: ["verificationNote"] });
        if (value.status === "failed" && !value.failureReason) ctx.addIssue({ code: "custom", message: "失败原因不能为空。", path: ["failureReason"] });
      }).safeParse(request.body);
      if (!parsed.success) return sendError(reply, 400, "validation_failed", "指定资料状态无效。", false);
      return core.contentResearch.updateSpecifiedSource(project.id, params.data.sourceId, parsed.data);
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.post<{ Params: { projectId: string; sourceId: string } }>(`${RUNTIME_API_PREFIX}/projects/:projectId/research/sources/:sourceId/split`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "research:run");
      const params = z.object({ projectId: z.string().uuid(), sourceId: z.string().uuid() }).safeParse(request.params);
      if (!params.success) return sendError(reply, 400, "validation_failed", "文章项目或资料标识无效。", false);
      const project = core.contentProjects.require(params.data.projectId);
      if (project.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到文章项目。", false);
      if (!core.contentResearch) return sendError(reply, 501, "state_conflict", "当前运行时尚未提供资料管理。", false);
      return core.contentResearch.split(project.id, params.data.sourceId);
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.post<{ Params: { projectId: string; sourceId: string } }>(`${RUNTIME_API_PREFIX}/projects/:projectId/research/sources/:sourceId/merge`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "research:run");
      const params = z.object({ projectId: z.string().uuid(), sourceId: z.string().uuid() }).safeParse(request.params);
      if (!params.success) return sendError(reply, 400, "validation_failed", "文章项目或资料标识无效。", false);
      const project = core.contentProjects.require(params.data.projectId);
      if (project.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到文章项目。", false);
      if (!core.contentResearch) return sendError(reply, 501, "state_conflict", "当前运行时尚未提供资料管理。", false);
      const parsed = z.object({ targetId: z.string().uuid() }).strict().safeParse(request.body);
      if (!parsed.success) return sendError(reply, 400, "validation_failed", "合并目标无效。", false);
      return core.contentResearch.merge(project.id, parsed.data.targetId, params.data.sourceId);
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.get(`${RUNTIME_API_PREFIX}/articles`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "content:read");
      const preview = core.contentSources.preview(identity.workspaceId);
      const { rootPath: _rootPath, ...publicPreview } = preview;
      return publicPreview;
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.get(`${RUNTIME_API_PREFIX}/article`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "content:read");
      const parsed = z.object({ path: z.string().trim().min(1).max(1000) }).safeParse(request.query);
      if (!parsed.success) return sendError(reply, 400, "validation_failed", "文章路径无效。", false);
      const article = core.contentSources.getArticle(identity.workspaceId, parsed.data.path);
      return { ...article, version: contentVersion(article) };
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.post(`${RUNTIME_API_PREFIX}/articles`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "content:write");
      const parsed = z.object({
        title: z.string().trim().min(1).max(200),
        markdown: z.string().max(2_000_000).default("")
      }).strict().safeParse(request.body);
      if (!parsed.success) return sendError(reply, 400, "validation_failed", "新文章参数无效。", false);
      const article = core.contentSources.createArticle(identity.workspaceId, parsed.data.title, parsed.data.markdown);
      return reply.code(201).send({ ...article, version: contentVersion(article) });
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.put(`${RUNTIME_API_PREFIX}/article`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "content:write");
      const parsed = z.object({
        path: z.string().trim().min(1).max(1000),
        markdown: z.string().min(1).max(2_000_000),
        expectedVersion: z.string().regex(/^[a-f0-9]{64}$/)
      }).strict().safeParse(request.body);
      if (!parsed.success) return sendError(reply, 400, "validation_failed", "文章保存参数无效。", false);
      const current = core.contentSources.getArticle(identity.workspaceId, parsed.data.path);
      if (contentVersion(current) !== parsed.data.expectedVersion) {
        return sendError(reply, 409, "version_conflict", "文章已在其他客户端或编辑器中修改。请重新读取并合并内容后再保存。", false);
      }
      const saved = core.contentSources.saveArticle(identity.workspaceId, parsed.data.path, parsed.data.markdown);
      return { ...saved, version: contentVersion(saved) };
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.put(`${RUNTIME_API_PREFIX}/article/archive`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "content:write");
      const parsed = z.object({
        path: z.string().trim().min(1).max(1000),
        archived: z.boolean(),
        expectedVersion: z.string().regex(/^[a-f0-9]{64}$/)
      }).strict().safeParse(request.body);
      if (!parsed.success) return sendError(reply, 400, "validation_failed", "文章归档参数无效。", false);
      const current = core.contentSources.getArticle(identity.workspaceId, parsed.data.path);
      if (contentVersion(current) !== parsed.data.expectedVersion) {
        return sendError(reply, 409, "version_conflict", "文章已在其他客户端或编辑器中修改。请重新读取并确认后再归档。", false);
      }
      const updated = core.contentSources.setArchived(identity.workspaceId, parsed.data.path, parsed.data.archived);
      return { ...updated, archived: parsed.data.archived, version: contentVersion(updated) };
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });
}

/** Workspace-scoped first publishing slice, sharing the runtime's sole channel and task instances. */
export function registerRuntimePublishingRoutes(
  server: FastifyInstance,
  sessions: RuntimeSessionManager,
  core: RuntimeRouteCore
): void {
  const prefix = `${RUNTIME_API_PREFIX}/publishing/cnblogs`;
  const channels = core.publishingServices?.cnblogsChannels;
  if (!channels) return;

  const publicDraft = (draft: ReturnType<typeof channels.getDraftForJob>) => ({
    id: draft.id,
    accountId: draft.accountId,
    projectId: draft.projectId,
    sourceRelativePath: draft.sourceRelativePath,
    generationMode: draft.generationMode,
    title: draft.title,
    markdown: draft.markdown,
    author: draft.author,
    digest: draft.digest,
    coverSource: draft.coverSource,
    status: draft.status,
    createdAt: draft.createdAt,
    updatedAt: draft.updatedAt
  });
  const publicJob = (job: ReturnType<typeof channels.getJob>) => ({
    id: job.id,
    platform: "cnblogs" as const,
    accountId: job.accountId,
    channelDraftId: job.channelDraftId,
    status: job.status,
    lifecycleStatus: job.lifecycleStatus,
    remoteUrl: job.remoteUrl,
    remoteContentId: job.remoteContentId,
    statusNote: job.statusNote,
    statusSource: job.statusSource,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt
  });

  server.get(`${prefix}/drafts`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:read");
      const query = z.object({ accountId: z.string().uuid().optional() }).strict().safeParse(request.query);
      if (!query.success) return sendError(reply, 400, "validation_failed", "博客园账号标识无效。", false);
      if (query.data.accountId) {
        const account = core.accounts.requireAccount(query.data.accountId);
        if (account.workspaceId !== identity.workspaceId || account.platform !== "cnblogs") return sendError(reply, 404, "resource_not_found", "找不到博客园账号。", false);
      }
      return { drafts: channels.listDrafts(identity.workspaceId, query.data.accountId).map(publicDraft) };
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.delete<{ Params: { draftId: string } }>(`${prefix}/drafts/:draftId`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:prepare");
      const draftId = z.string().uuid().safeParse(request.params.draftId);
      const confirmation = z.object({ confirmed: z.literal(true) }).strict().safeParse(request.body);
      if (!draftId.success || !confirmation.success) return sendError(reply, 400, "validation_failed", "删除博客园渠道稿需要有效标识和明确确认。", false);
      const draft = channels.listDrafts(identity.workspaceId).find((item) => item.id === draftId.data);
      if (!draft) return sendError(reply, 404, "resource_not_found", "找不到可删除的博客园渠道稿。", false);
      channels.deleteDraft(draft.id);
      return reply.code(204).send();
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.post(`${prefix}/drafts`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:prepare");
      const parsed = z.object({
        accountId: z.string().uuid(),
        sourceRelativePath: z.string().trim().min(1).max(1000),
        projectId: z.string().uuid().optional(),
        generationMode: z.enum(["source", "rewrite"]).default("source")
      }).strict().safeParse(request.body);
      if (!parsed.success) return sendError(reply, 400, "validation_failed", "博客园渠道稿参数无效。", false);
      const account = core.accounts.requireAccount(parsed.data.accountId);
      if (account.workspaceId !== identity.workspaceId || account.platform !== "cnblogs") return sendError(reply, 404, "resource_not_found", "找不到博客园账号。", false);
      if (parsed.data.projectId) {
        const project = core.contentProjects.require(parsed.data.projectId);
        if (project.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到文章项目。", false);
        if (project.sourceRelativePath !== parsed.data.sourceRelativePath) return sendError(reply, 409, "state_conflict", "文章项目关联的 Markdown 路径已变化，请重新读取项目和文章后再创建渠道稿。", false);
      }
      const draft = await channels.createFromSource({
        accountId: account.id,
        relativePath: parsed.data.sourceRelativePath,
        ...(parsed.data.projectId ? { projectId: parsed.data.projectId } : {}),
        generationMode: parsed.data.generationMode
      });
      return reply.code(201).send(publicDraft(draft));
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.put<{ Params: { draftId: string } }>(`${prefix}/drafts/:draftId`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:prepare");
      const draftId = z.string().uuid().safeParse(request.params.draftId);
      if (!draftId.success) return sendError(reply, 400, "validation_failed", "博客园渠道稿标识无效。", false);
      const draft = channels.listDrafts(identity.workspaceId).find((item) => item.id === draftId.data);
      if (!draft) return sendError(reply, 404, "resource_not_found", "找不到可编辑的博客园渠道稿。", false);
      const parsed = z.object({
        title: z.string().trim().min(1).max(120),
        markdown: z.string().trim().min(1).max(100_000),
        author: z.string().max(16).optional(),
        digest: z.string().max(200).optional(),
        coverSource: z.string().max(2000).optional()
      }).strict().safeParse(request.body);
      if (!parsed.success) return sendError(reply, 400, "validation_failed", "博客园渠道稿内容无效。", false);
      return publicDraft(channels.saveDraft(draft.id, parsed.data));
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.post<{ Params: { draftId: string } }>(`${prefix}/drafts/:draftId/approve`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:prepare");
      const draftId = z.string().uuid().safeParse(request.params.draftId);
      const parsed = z.object({ confirmed: z.literal(true) }).strict().safeParse(request.body);
      if (!draftId.success || !parsed.success) return sendError(reply, 400, "validation_failed", "审核博客园渠道稿需要有效标识和明确确认。", false);
      const draft = channels.listDrafts(identity.workspaceId).find((item) => item.id === draftId.data);
      if (!draft) return sendError(reply, 404, "resource_not_found", "找不到博客园渠道稿。", false);
      return publicDraft(channels.approveDraft(draft.id));
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.post<{ Params: { draftId: string } }>(`${prefix}/drafts/:draftId/jobs`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:prepare");
      const draftId = z.string().uuid().safeParse(request.params.draftId);
      const parsed = z.object({ confirmed: z.literal(true), categories: z.array(z.string().trim().min(1).max(200)).max(100), tags: z.array(z.string().trim().min(1).max(200)).max(100) }).strict().safeParse(request.body);
      if (!draftId.success || !parsed.success) return sendError(reply, 400, "validation_failed", "创建博客园任务并准备平台草稿前，需要用户明确确认已审核的渠道稿和目标账号。", false);
      const draft = channels.listDrafts(identity.workspaceId).find((item) => item.id === draftId.data);
      if (!draft || draft.status !== "approved") return sendError(reply, 404, "resource_not_found", "找不到已审核的博客园渠道稿。", false);
      const job = channels.createPublishJob(draft.id, { categories: parsed.data.categories, tags: parsed.data.tags });
      return reply.code(201).send({ job: publicJob(job), operationUncertain: false });
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.get(`${prefix}/jobs`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:read");
      return { jobs: channels.listJobs(identity.workspaceId).map(publicJob) };
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.get<{ Params: { jobId: string } }>(`${prefix}/jobs/:jobId`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:read");
      const jobId = z.string().uuid().safeParse(request.params.jobId);
      if (!jobId.success) return sendError(reply, 400, "validation_failed", "博客园任务标识无效。", false);
      const job = channels.getJob(jobId.data);
      if (job.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到博客园发布任务。", false);
      const detail = core.publishingServices!.publishTasks.listEvents(job.id, 100).map((event) => ({
        id: event.id, previousStatus: event.previousStatus, newStatus: event.newStatus, source: event.source, reason: event.reason, createdAt: event.createdAt
      }));
      return { job: publicJob(job), draft: publicDraft(channels.getDraftForJob(job.id)), events: detail };
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.post<{ Params: { jobId: string } }>(`${prefix}/jobs/:jobId/confirm`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:confirm");
      const jobId = z.string().uuid().safeParse(request.params.jobId);
      const parsed = z.object({ confirmed: z.literal(true) }).strict().safeParse(request.body);
      if (!jobId.success || !parsed.success) return sendError(reply, 400, "validation_failed", "公开文章必须由用户针对具体博客园任务明确确认。", false);
      const current = channels.getJob(jobId.data);
      if (current.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到博客园发布任务。", false);
      const job = await channels.confirmPublish(current.id);
      return { job: publicJob(job), operationUncertain: job.status === "needs_manual_reconciliation" };
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.post<{ Params: { jobId: string } }>(`${prefix}/jobs/:jobId/receipt`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:confirm");
      const jobId = z.string().uuid().safeParse(request.params.jobId);
      const parsed = z.object({
        confirmed: z.literal(true),
        remoteUrl: z.string().url().max(2000).nullable(),
        remoteContentId: z.string().trim().max(200).nullable(),
        state: z.enum(["published", "needs_manual_reconciliation"]),
        reason: z.string().max(500).optional()
      }).strict().safeParse(request.body);
      if (!jobId.success || !parsed.success) return sendError(reply, 400, "validation_failed", "博客园发布回执无效。", false);
      const current = channels.getJob(jobId.data);
      if (current.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到博客园发布任务。", false);
      if (parsed.data.remoteUrl) {
        const url = new URL(parsed.data.remoteUrl);
        if (url.protocol !== "https:" || !(url.hostname === "cnblogs.com" || url.hostname.endsWith(".cnblogs.com"))) return sendError(reply, 400, "validation_failed", "回执链接必须是 HTTPS 博客园文章地址。", false);
      }
      const job = channels.recordSubmission(current.id, parsed.data);
      return { job: publicJob(job), operationUncertain: job.status === "needs_manual_reconciliation" };
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.post<{ Params: { jobId: string } }>(`${prefix}/jobs/:jobId/correction`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:confirm");
      const jobId = z.string().uuid().safeParse(request.params.jobId);
      const parsed = z.object({ confirmed: z.literal(true), status: z.enum(["published", "failed", "cancelled"]), reason: z.string().trim().max(500).default("") }).strict().safeParse(request.body);
      if (!jobId.success || !parsed.success) return sendError(reply, 400, "validation_failed", "人工校正必须提供任务、状态和核实依据。", false);
      const current = channels.getJob(jobId.data);
      if (current.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到博客园发布任务。", false);
      const job = channels.correctStatus(current.id, parsed.data.status, parsed.data.reason);
      return { job: publicJob(job), operationUncertain: job.status === "needs_manual_reconciliation" };
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });
}

/** Workspace-scoped Juejin publishing routes; all mutations use the runtime-owned service instances. */
export function registerRuntimeJuejinPublishingRoutes(
  server: FastifyInstance,
  sessions: RuntimeSessionManager,
  core: RuntimeRouteCore
): void {
  const prefix = `${RUNTIME_API_PREFIX}/publishing/juejin`;
  const channels = core.publishingServices?.juejinChannels;
  if (!channels) return;

  const publicDraft = (draft: ReturnType<typeof channels.getDraftForJob>) => ({
    id: draft.id,
    accountId: draft.accountId,
    projectId: draft.projectId,
    sourceRelativePath: draft.sourceRelativePath,
    generationMode: draft.generationMode,
    title: draft.title,
    markdown: draft.markdown,
    author: draft.author,
    digest: draft.digest,
    coverSource: draft.coverSource,
    suggestedCategoryId: draft.suggestedCategoryId,
    suggestedTagIds: draft.suggestedTagIds,
    status: draft.status,
    createdAt: draft.createdAt,
    updatedAt: draft.updatedAt
  });
  const publicJob = (job: ReturnType<typeof channels.getJob>) => ({
    id: job.id,
    platform: "juejin" as const,
    accountId: job.accountId,
    channelDraftId: job.channelDraftId,
    status: job.status,
    lifecycleStatus: job.lifecycleStatus,
    remoteUrl: job.remoteUrl,
    remoteContentId: job.remoteContentId,
    statusNote: job.statusNote,
    statusSource: job.statusSource,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt
  });

  server.get(`${prefix}/drafts`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:read");
      const query = z.object({ accountId: z.string().uuid().optional() }).strict().safeParse(request.query);
      if (!query.success) return sendError(reply, 400, "validation_failed", "掘金账号标识无效。", false);
      if (query.data.accountId) {
        const account = core.accounts.requireAccount(query.data.accountId);
        if (account.workspaceId !== identity.workspaceId || account.platform !== "juejin") return sendError(reply, 404, "resource_not_found", "找不到掘金账号。", false);
      }
      return { drafts: channels.listDrafts(identity.workspaceId, query.data.accountId).map(publicDraft) };
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.get<{ Params: { accountId: string } }>(`${prefix}/tags/:accountId`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:read");
      const accountId = z.string().uuid().safeParse(request.params.accountId);
      if (!accountId.success) return sendError(reply, 400, "validation_failed", "掘金账号标识无效。", false);
      const account = core.accounts.requireAccount(accountId.data);
      if (account.workspaceId !== identity.workspaceId || account.platform !== "juejin") return sendError(reply, 404, "resource_not_found", "找不到掘金账号。", false);
      return { tags: await channels.listTags(account.id) };
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.post(`${prefix}/drafts`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:prepare");
      const parsed = z.object({
        accountId: z.string().uuid(),
        sourceRelativePath: z.string().trim().min(1).max(1000),
        projectId: z.string().uuid().optional(),
        generationMode: z.literal("source").default("source")
      }).strict().safeParse(request.body);
      if (!parsed.success) return sendError(reply, 400, "validation_failed", "掘金渠道稿必须引用已保存 Markdown 原文。", false);
      const account = core.accounts.requireAccount(parsed.data.accountId);
      if (account.workspaceId !== identity.workspaceId || account.platform !== "juejin") return sendError(reply, 404, "resource_not_found", "找不到掘金账号。", false);
      if (parsed.data.projectId) {
        const project = core.contentProjects.require(parsed.data.projectId);
        if (project.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到文章项目。", false);
        if (project.sourceRelativePath !== parsed.data.sourceRelativePath) return sendError(reply, 409, "state_conflict", "文章项目关联的 Markdown 路径已变化，请重新读取项目和文章后再创建渠道稿。", false);
      }
      const draft = await channels.createFromSource({
        accountId: account.id,
        relativePath: parsed.data.sourceRelativePath,
        ...(parsed.data.projectId ? { projectId: parsed.data.projectId } : {}),
        generationMode: "source"
      });
      return reply.code(201).send(publicDraft(draft));
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.put<{ Params: { draftId: string } }>(`${prefix}/drafts/:draftId`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:prepare");
      const draftId = z.string().uuid().safeParse(request.params.draftId);
      if (!draftId.success) return sendError(reply, 400, "validation_failed", "掘金渠道稿标识无效。", false);
      const draft = channels.listDrafts(identity.workspaceId).find((item) => item.id === draftId.data);
      if (!draft) return sendError(reply, 404, "resource_not_found", "找不到可编辑的掘金渠道稿。", false);
      const parsed = z.object({
        title: z.string().trim().min(1).max(80),
        markdown: z.string().trim().min(1).max(100_000),
        author: z.string().max(16).optional(),
        digest: z.string().max(200).optional(),
        coverSource: z.string().max(2000).optional()
      }).strict().safeParse(request.body);
      if (!parsed.success) return sendError(reply, 400, "validation_failed", "掘金渠道稿内容无效。", false);
      return publicDraft(channels.saveDraft(draft.id, parsed.data));
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.delete<{ Params: { draftId: string } }>(`${prefix}/drafts/:draftId`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:prepare");
      const draftId = z.string().uuid().safeParse(request.params.draftId);
      const parsed = z.object({ confirmed: z.literal(true) }).strict().safeParse(request.body);
      if (!draftId.success || !parsed.success) return sendError(reply, 400, "validation_failed", "删除掘金渠道稿需要明确确认。", false);
      const draft = channels.listDrafts(identity.workspaceId).find((item) => item.id === draftId.data);
      if (!draft) return sendError(reply, 404, "resource_not_found", "找不到掘金渠道稿。", false);
      channels.deleteDraft(draft.id);
      return reply.code(204).send();
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.post<{ Params: { draftId: string } }>(`${prefix}/drafts/:draftId/approve`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:prepare");
      const draftId = z.string().uuid().safeParse(request.params.draftId);
      const parsed = z.object({ confirmed: z.literal(true) }).strict().safeParse(request.body);
      if (!draftId.success || !parsed.success) return sendError(reply, 400, "validation_failed", "审核掘金渠道稿需要有效标识和明确确认。", false);
      const draft = channels.listDrafts(identity.workspaceId).find((item) => item.id === draftId.data);
      if (!draft) return sendError(reply, 404, "resource_not_found", "找不到掘金渠道稿。", false);
      return publicDraft(channels.approveDraft(draft.id));
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.post<{ Params: { draftId: string } }>(`${prefix}/drafts/:draftId/jobs`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:prepare");
      const draftId = z.string().uuid().safeParse(request.params.draftId);
      const parsed = z.object({
        confirmed: z.literal(true),
        categoryId: z.string().max(100).optional(),
        tagIds: z.array(z.string().min(1).max(100)).min(1).max(20)
      }).strict().safeParse(request.body);
      if (!draftId.success || !parsed.success) return sendError(reply, 400, "validation_failed", "创建掘金任务前需要用户明确确认已审核的渠道稿和目标账号，并至少选择一个掘金官方标签。", false);
      const draft = channels.listDrafts(identity.workspaceId).find((item) => item.id === draftId.data);
      if (!draft || draft.status !== "approved") return sendError(reply, 404, "resource_not_found", "找不到已审核的掘金渠道稿。", false);
      const job = channels.createPublishJob(draft.id, { categoryId: parsed.data.categoryId, tagIds: parsed.data.tagIds });
      return reply.code(201).send({ job: publicJob(job), operationUncertain: job.status === "needs_manual_reconciliation" });
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.get(`${prefix}/jobs`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:read");
      return { jobs: channels.listJobs(identity.workspaceId).map(publicJob) };
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.get<{ Params: { jobId: string } }>(`${prefix}/jobs/:jobId`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:read");
      const jobId = z.string().uuid().safeParse(request.params.jobId);
      if (!jobId.success) return sendError(reply, 400, "validation_failed", "掘金任务标识无效。", false);
      const job = channels.getJob(jobId.data);
      if (job.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到掘金发布任务。", false);
      const events = core.publishingServices!.publishTasks.listEvents(job.id, 100).map((event) => ({
        id: event.id, previousStatus: event.previousStatus, newStatus: event.newStatus, source: event.source, reason: event.reason, createdAt: event.createdAt
      }));
      return { job: publicJob(job), draft: publicDraft(channels.getDraftForJob(job.id)), events };
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.post<{ Params: { jobId: string } }>(`${prefix}/jobs/:jobId/confirm`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:confirm");
      const jobId = z.string().uuid().safeParse(request.params.jobId);
      const parsed = z.object({ confirmed: z.literal(true) }).strict().safeParse(request.body);
      if (!jobId.success || !parsed.success) return sendError(reply, 400, "validation_failed", "公开文章必须由用户针对具体掘金任务明确确认。", false);
      const current = channels.getJob(jobId.data);
      if (current.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到掘金发布任务。", false);
      const job = await channels.confirmPublish(current.id);
      return { job: publicJob(job), operationUncertain: job.status === "needs_manual_reconciliation" };
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.post<{ Params: { jobId: string } }>(`${prefix}/jobs/:jobId/receipt`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:confirm");
      const jobId = z.string().uuid().safeParse(request.params.jobId);
      const parsed = z.object({
        confirmed: z.literal(true),
        remoteUrl: z.string().url().max(2000).nullable(),
        remoteContentId: z.string().trim().max(200).nullable(),
        state: z.enum(["published", "needs_manual_reconciliation"]),
        reason: z.string().max(500).optional()
      }).strict().safeParse(request.body);
      if (!jobId.success || !parsed.success) return sendError(reply, 400, "validation_failed", "掘金发布回执无效。", false);
      const current = channels.getJob(jobId.data);
      if (current.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到掘金发布任务。", false);
      if (parsed.data.remoteUrl) {
        const url = new URL(parsed.data.remoteUrl);
        if (url.protocol !== "https:" || !(url.hostname === "juejin.cn" || url.hostname.endsWith(".juejin.cn"))) return sendError(reply, 400, "validation_failed", "回执链接必须是 HTTPS 掘金文章地址。", false);
      }
      const job = channels.recordSubmission(current.id, parsed.data);
      return { job: publicJob(job), operationUncertain: job.status === "needs_manual_reconciliation" };
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.post<{ Params: { jobId: string } }>(`${prefix}/jobs/:jobId/correction`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:confirm");
      const jobId = z.string().uuid().safeParse(request.params.jobId);
      const parsed = z.object({ confirmed: z.literal(true), status: z.enum(["published", "failed", "cancelled"]), reason: z.string().trim().min(1).max(500) }).strict().safeParse(request.body);
      if (!jobId.success || !parsed.success) return sendError(reply, 400, "validation_failed", "掘金人工校正必须提供任务、状态和核实依据。", false);
      const current = channels.getJob(jobId.data);
      if (current.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到掘金发布任务。", false);
      const job = channels.correctStatus(current.id, parsed.data.status, parsed.data.reason);
      return { job: publicJob(job), operationUncertain: job.status === "needs_manual_reconciliation" };
    } catch (error) {
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });
}

/** Register the official-account publishing workflow used by both desktop and Harness clients. */
export function registerRuntimeWechatPublishingRoutes(
  server: FastifyInstance,
  sessions: RuntimeSessionManager,
  core: RuntimeRouteCore
): void {
  const service = core.publishingServices?.wechat;
  if (!service) return;
  const callbacks = core.publishingServices?.wechatCallbacks;
  const prefix = `${RUNTIME_API_PREFIX}/publishing/wechat`;
  server.addContentTypeParser(["text/xml", "application/xml"], { parseAs: "string" }, (_request, body, done) => done(null, body));
  const publicJob = (job: Awaited<ReturnType<typeof service.createSourceDraft>>) => ({
    id: job.id,
    workspaceId: job.workspaceId,
    accountId: job.accountId,
    sourceRelativePath: job.sourceRelativePath,
    mode: job.mode,
    title: job.title,
    publishId: job.publishId,
    status: job.status,
    declareOriginal: job.declareOriginal,
    enableReward: job.enableReward,
    isAiGenerated: job.isAiGenerated,
    collectionName: job.collectionName,
    statusSource: job.statusSource,
    statusNote: job.statusNote,
    errorMessage: job.errorMessage,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt
  });

  server.get<{ Params: { accountId: string }; Querystring: Record<string, unknown> }>("/wechat/callback/:accountId", async (request, reply) => {
    const params = z.object({ accountId: z.string().uuid() }).safeParse(request.params);
    const query = z.object({ signature: z.string().min(1), timestamp: z.string().min(1), nonce: z.string().min(1), echostr: z.string().min(1) }).strict().safeParse(request.query);
    if (!params.success || !query.success || !callbacks) return reply.code(400).type("text/plain; charset=utf-8").send("invalid callback request");
    try {
      if (!callbacks.verify(params.data.accountId, query.data.signature, query.data.timestamp, query.data.nonce)) {
        return reply.code(403).type("text/plain; charset=utf-8").send("invalid signature");
      }
      return reply.type("text/plain; charset=utf-8").send(query.data.echostr);
    } catch (error) {
      if (error instanceof WechatApiError) return reply.code(403).type("text/plain; charset=utf-8").send("invalid signature");
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.post<{ Params: { accountId: string }; Querystring: Record<string, unknown>; Body: unknown }>("/wechat/callback/:accountId", async (request, reply) => {
    const params = z.object({ accountId: z.string().uuid() }).safeParse(request.params);
    const query = z.object({ signature: z.string().min(1), timestamp: z.string().min(1), nonce: z.string().min(1) }).strict().safeParse(request.query);
    if (!params.success || !query.success || !callbacks || typeof request.body !== "string") {
      return reply.code(400).type("text/plain; charset=utf-8").send("invalid callback request");
    }
    try {
      callbacks.accept(params.data.accountId, query.data.signature, query.data.timestamp, query.data.nonce, request.body);
      return reply.type("text/plain; charset=utf-8").send("success");
    } catch (error) {
      if (error instanceof WechatApiError) return reply.code(403).type("text/plain; charset=utf-8").send("invalid signature");
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });
  server.all("/wechat/callback", async (_request, reply) => reply.code(503).send({ error: "请使用带账号 ID 的微信回调地址。" }));

  server.post<{ Params: { accountId: string } }>(`${prefix}/accounts/:accountId/test`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "accounts:read");
      const accountId = z.string().uuid().safeParse(request.params.accountId);
      if (!accountId.success) return sendError(reply, 400, "validation_failed", "微信公众号账号标识无效。", false);
      const account = core.accounts.listAccounts(identity.workspaceId).find(({ id }) => id === accountId.data);
      if (!account || account.platform !== "wechat_official") return sendError(reply, 404, "resource_not_found", "找不到当前工作区的微信公众号账号。", false);
      return await service.testConnection(account.id);
    } catch (error) {
      if (error instanceof WechatApiError) return sendError(reply, 409, "state_conflict", error.message, false);
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.get<{ Params: { accountId: string } }>(`${prefix}/accounts/:accountId/materials/images`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:read");
      const accountId = z.string().uuid().safeParse(request.params.accountId);
      const query = z.object({ offset: z.coerce.number().int().min(0).default(0), count: z.coerce.number().int().min(1).max(20).default(20) }).strict().safeParse(request.query);
      if (!accountId.success || !query.success) return sendError(reply, 400, "validation_failed", "微信公众号素材查询参数无效。", false);
      const account = core.accounts.listAccounts(identity.workspaceId).find(({ id }) => id === accountId.data);
      if (!account || account.platform !== "wechat_official") return sendError(reply, 404, "resource_not_found", "找不到当前工作区的微信公众号账号。", false);
      return await service.listImageMaterials(account.id, query.data.offset, query.data.count);
    } catch (error) {
      if (error instanceof WechatApiError) return sendError(reply, 409, "state_conflict", error.message, false);
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.get<{ Params: { accountId: string; mediaId: string } }>(`${prefix}/accounts/:accountId/materials/images/:mediaId/data`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:read");
      const params = z.object({ accountId: z.string().uuid(), mediaId: z.string().trim().min(1).max(256) }).strict().safeParse(request.params);
      if (!params.success) return sendError(reply, 400, "validation_failed", "微信公众号素材标识无效。", false);
      const account = core.accounts.listAccounts(identity.workspaceId).find(({ id }) => id === params.data.accountId);
      if (!account || account.platform !== "wechat_official") return sendError(reply, 404, "resource_not_found", "找不到当前工作区的微信公众号账号。", false);
      const material = await service.getImageMaterial(account.id, params.data.mediaId);
      return { dataUrl: `data:${material.mimeType};base64,${material.bytes.toString("base64")}` };
    } catch (error) {
      if (error instanceof WechatApiError) return sendError(reply, 409, "state_conflict", error.message, false);
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.post(`${prefix}/drafts`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:prepare");
      const parsed = z.object({
        accountId: z.string().uuid(),
        projectId: z.string().uuid().optional(),
        sourceRelativePath: z.string().trim().min(1).max(1024).optional(),
        confirmed: z.literal(true),
        author: z.string().max(16).optional(),
        digest: z.string().max(120).optional(),
        thumbMediaId: z.string().max(256).optional(),
        coverSource: z.string().max(1024).optional(),
        needOpenComment: z.boolean().optional(),
        onlyFansCanComment: z.boolean().optional(),
        declareOriginal: z.boolean().optional(),
        enableReward: z.boolean().optional(),
        isAiGenerated: z.boolean().optional(),
        collectionName: z.string().max(80).optional()
      }).strict().refine((input) => Boolean(input.projectId) !== Boolean(input.sourceRelativePath)).safeParse(request.body);
      if (!parsed.success) return sendError(reply, 400, "validation_failed", "微信草稿必须引用一个已保存的项目或 Markdown 原文，并明确确认创建平台私密草稿。", false);
      const account = core.accounts.listAccounts(identity.workspaceId).find(({ id }) => id === parsed.data.accountId);
      if (!account || account.platform !== "wechat_official") return sendError(reply, 404, "resource_not_found", "找不到当前工作区的微信公众号账号。", false);
      if (parsed.data.projectId) {
        const project = core.contentProjects.require(parsed.data.projectId);
        if (project.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到文章项目。", false);
      }
      const options = {
        accountId: account.id,
        author: parsed.data.author,
        digest: parsed.data.digest,
        thumbMediaId: parsed.data.thumbMediaId,
        coverSource: parsed.data.coverSource,
        needOpenComment: parsed.data.needOpenComment,
        onlyFansCanComment: parsed.data.onlyFansCanComment,
        declareOriginal: parsed.data.declareOriginal,
        enableReward: parsed.data.enableReward,
        isAiGenerated: parsed.data.isAiGenerated,
        collectionName: parsed.data.collectionName
      };
      const job = parsed.data.projectId
        ? await service.createProjectDraft({ ...options, projectId: parsed.data.projectId })
        : await service.createSourceDraft({ ...options, relativePath: parsed.data.sourceRelativePath! });
      return reply.code(201).send(publicJob(job));
    } catch (error) {
      if (error instanceof WechatApiError) return sendError(reply, 409, "state_conflict", error.message, false);
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.get(`${prefix}/jobs`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:read");
      return { jobs: service.list(identity.workspaceId).map(publicJob) };
    } catch (error) { return handleRuntimeRouteError(request.log, reply, error); }
  });

  server.get<{ Params: { jobId: string } }>(`${prefix}/jobs/:jobId`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:read");
      const jobId = z.string().uuid().safeParse(request.params.jobId);
      if (!jobId.success) return sendError(reply, 400, "validation_failed", "微信任务标识无效。", false);
      const job = service.findJob(jobId.data);
      if (!job || job.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到当前工作区的微信发布任务。", false);
      return publicJob(job);
    } catch (error) { return handleRuntimeRouteError(request.log, reply, error); }
  });

  server.delete<{ Params: { jobId: string } }>(`${prefix}/jobs/:jobId`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:prepare");
      const jobId = z.string().uuid().safeParse(request.params.jobId);
      const parsed = z.object({ confirmed: z.literal(true) }).strict().safeParse(request.body);
      if (!jobId.success || !parsed.success) return sendError(reply, 400, "validation_failed", "删除微信公众号任务需要明确确认。", false);
      const current = service.findJob(jobId.data);
      if (!current || current.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到当前工作区的微信发布任务。", false);
      service.deleteJob(current.id);
      return reply.code(204).send();
    } catch (error) {
      if (error instanceof WechatApiError) return sendError(reply, 409, "state_conflict", error.message, false);
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.post<{ Params: { jobId: string } }>(`${prefix}/jobs/:jobId/browser-assist`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:prepare");
      const jobId = z.string().uuid().safeParse(request.params.jobId);
      const parsed = z.object({ confirmed: z.literal(true) }).strict().safeParse(request.body);
      if (!jobId.success || !parsed.success) return sendError(reply, 400, "validation_failed", "进入微信后台辅助流程需要明确确认。", false);
      const current = service.findJob(jobId.data);
      if (!current || current.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到当前工作区的微信发布任务。", false);
      return publicJob(service.startBrowserAssistedPublishing(current.id));
    } catch (error) {
      if (error instanceof WechatApiError) return sendError(reply, 409, "state_conflict", error.message, false);
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.post<{ Params: { jobId: string } }>(`${prefix}/jobs/:jobId/confirm`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:confirm");
      const parsed = z.object({ confirmed: z.literal(true), mode: z.enum(["publish", "mass"]) }).strict().safeParse(request.body);
      if (!parsed.success) return sendError(reply, 400, "validation_failed", "公开提交必须针对具体微信任务明确确认。", false);
      const jobId = z.string().uuid().safeParse(request.params.jobId);
      if (!jobId.success) return sendError(reply, 400, "validation_failed", "微信任务标识无效。", false);
      const current = service.findJob(jobId.data);
      if (!current || current.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到当前工作区的微信发布任务。", false);
      return publicJob(await service.submit(current.id, parsed.data.mode));
    } catch (error) {
      if (error instanceof WechatApiError) return sendError(reply, 409, "state_conflict", error.message, false);
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.post<{ Params: { jobId: string } }>(`${prefix}/jobs/:jobId/correction`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:confirm");
      const parsed = z.object({ confirmed: z.literal(true), status: z.enum(["draft_ready", "published", "failed", "cancelled"]), reason: z.string().trim().min(1).max(500), draftMediaId: z.string().trim().min(1).max(256).optional() }).strict().safeParse(request.body);
      if (!parsed.success) return sendError(reply, 400, "validation_failed", "人工校正需要提供已核实状态、依据并明确确认。", false);
      const jobId = z.string().uuid().safeParse(request.params.jobId);
      if (!jobId.success) return sendError(reply, 400, "validation_failed", "微信任务标识无效。", false);
      const current = service.findJob(jobId.data);
      if (!current || current.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到当前工作区的微信发布任务。", false);
      return publicJob(service.correctStatus(current.id, parsed.data.status, parsed.data.reason, parsed.data.draftMediaId));
    } catch (error) {
      if (error instanceof WechatApiError) return sendError(reply, 409, "state_conflict", error.message, false);
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });
}

/** Register the single-shot 51CTO submit workflow; confirmation is required before job creation because creation publishes. */
export function registerRuntimeFiftyoneCtoPublishingRoutes(
  server: FastifyInstance,
  sessions: RuntimeSessionManager,
  core: RuntimeRouteCore
): void {
  const channels = core.publishingServices?.fiftyoneCtoChannels;
  if (!channels) return;
  const prefix = `${RUNTIME_API_PREFIX}/publishing/51cto`;
  const publicDraft = (draft: ReturnType<typeof channels.getDraftForJob>) => ({
    id: draft.id, accountId: draft.accountId, projectId: draft.projectId,
    sourceRelativePath: draft.sourceRelativePath, generationMode: draft.generationMode,
    title: draft.title, markdown: draft.markdown, author: draft.author, digest: draft.digest,
    coverSource: draft.coverSource, status: draft.status, createdAt: draft.createdAt, updatedAt: draft.updatedAt
  });
  const publicJob = (job: ReturnType<typeof channels.getJob>) => ({
    id: job.id, accountId: job.accountId, channelDraftId: job.channelDraftId,
    status: job.status, lifecycleStatus: job.lifecycleStatus, remoteUrl: job.remoteUrl,
    remoteContentId: job.remoteContentId, statusNote: job.statusNote, errorMessage: job.errorMessage,
    statusSource: job.statusSource, createdAt: job.createdAt, updatedAt: job.updatedAt
  });

  server.get(`${prefix}/drafts`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:read");
      const query = z.object({ accountId: z.string().uuid().optional() }).strict().safeParse(request.query);
      if (!query.success) return sendError(reply, 400, "validation_failed", "51CTO 账号标识无效。", false);
      if (query.data.accountId) {
        const account = core.accounts.requireAccount(query.data.accountId);
        if (account.workspaceId !== identity.workspaceId || account.platform !== "51cto") return sendError(reply, 404, "resource_not_found", "找不到 51CTO 账号。", false);
      }
      return { drafts: channels.listDrafts(identity.workspaceId, query.data.accountId).map(publicDraft) };
    } catch (error) { return handleRuntimeRouteError(request.log, reply, error); }
  });

  server.post(`${prefix}/drafts`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:prepare");
      const parsed = z.object({ accountId: z.string().uuid(), sourceRelativePath: z.string().trim().min(1).max(1024), projectId: z.string().uuid().optional() }).strict().safeParse(request.body);
      if (!parsed.success) return sendError(reply, 400, "validation_failed", "51CTO 渠道稿参数无效。", false);
      const account = core.accounts.requireAccount(parsed.data.accountId);
      if (account.workspaceId !== identity.workspaceId || account.platform !== "51cto") return sendError(reply, 404, "resource_not_found", "找不到 51CTO 账号。", false);
      if (parsed.data.projectId) {
        const project = core.contentProjects.require(parsed.data.projectId);
        if (project.workspaceId !== identity.workspaceId || project.sourceRelativePath !== parsed.data.sourceRelativePath) return sendError(reply, 409, "state_conflict", "项目与已保存 Markdown 路径不匹配，请重新读取项目和文章。", false);
      }
      const draft = await channels.createFromSource({ accountId: account.id, relativePath: parsed.data.sourceRelativePath, ...(parsed.data.projectId ? { projectId: parsed.data.projectId } : {}), generationMode: "source" });
      return reply.code(201).send(publicDraft(draft));
    } catch (error) { return handleRuntimeRouteError(request.log, reply, error); }
  });

  server.put<{ Params: { draftId: string } }>(`${prefix}/drafts/:draftId`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:prepare");
      const draftId = z.string().uuid().safeParse(request.params.draftId);
      const parsed = z.object({ title: z.string().trim().min(1).max(120), markdown: z.string().trim().min(1).max(100_000), author: z.string().max(16).optional(), digest: z.string().max(200).optional(), coverSource: z.string().max(2000).optional() }).strict().safeParse(request.body);
      if (!draftId.success || !parsed.success) return sendError(reply, 400, "validation_failed", "51CTO 渠道稿内容或标识无效。", false);
      const draft = channels.listDrafts(identity.workspaceId).find((item) => item.id === draftId.data);
      if (!draft) return sendError(reply, 404, "resource_not_found", "找不到可编辑的 51CTO 渠道稿。", false);
      return publicDraft(channels.saveDraft(draft.id, parsed.data));
    } catch (error) {
      if (error instanceof FiftyoneCtoChannelError) return sendError(reply, 409, "state_conflict", error.message, false);
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.delete<{ Params: { draftId: string } }>(`${prefix}/drafts/:draftId`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:prepare");
      const draftId = z.string().uuid().safeParse(request.params.draftId);
      const body = z.object({ confirmed: z.literal(true) }).strict().safeParse(request.body);
      if (!draftId.success || !body.success) return sendError(reply, 400, "validation_failed", "删除 51CTO 渠道稿需要明确确认。", false);
      const draft = channels.listDrafts(identity.workspaceId).find((item) => item.id === draftId.data);
      if (!draft) return sendError(reply, 404, "resource_not_found", "找不到 51CTO 渠道稿。", false);
      channels.deleteDraft(draft.id);
      return reply.code(204).send();
    } catch (error) {
      if (error instanceof FiftyoneCtoChannelError) return sendError(reply, 409, "state_conflict", error.message, false);
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.post<{ Params: { draftId: string } }>(`${prefix}/drafts/:draftId/approve`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:prepare");
      const draftId = z.string().uuid().safeParse(request.params.draftId);
      const body = z.object({ confirmed: z.literal(true) }).strict().safeParse(request.body);
      if (!draftId.success || !body.success) return sendError(reply, 400, "validation_failed", "审核冻结渠道稿需要明确确认。", false);
      const draft = channels.listDrafts(identity.workspaceId).find((item) => item.id === draftId.data);
      if (!draft) return sendError(reply, 404, "resource_not_found", "找不到 51CTO 渠道稿。", false);
      return publicDraft(channels.approveDraft(draft.id));
    } catch (error) {
      if (error instanceof FiftyoneCtoChannelError) return sendError(reply, 409, "state_conflict", error.message, false);
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.post<{ Params: { draftId: string } }>(`${prefix}/drafts/:draftId/jobs`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:prepare");
      const draftId = z.string().uuid().safeParse(request.params.draftId);
      const parsed = z.object({ confirmed: z.literal(true), pid: z.string().max(12).optional(), cateId: z.string().max(12).optional(), tags: z.array(z.string().trim().min(1).max(60)).max(20).optional(), blogType: z.enum(["1", "2", "3"]).optional(), republishFromJobId: z.string().uuid().optional() }).strict().safeParse(request.body);
      if (!draftId.success || !parsed.success) return sendError(reply, 400, "validation_failed", "51CTO 是单次提交渠道；创建任务会立即调用发布接口，必须先确认目标账号和冻结稿。", false);
      const draft = channels.listDrafts(identity.workspaceId).find((item) => item.id === draftId.data);
      if (!draft || draft.status !== "approved") return sendError(reply, 404, "resource_not_found", "找不到已审核冻结的 51CTO 渠道稿。", false);
      const publishOptions = { pid: parsed.data.pid, cateId: parsed.data.cateId, tags: parsed.data.tags, blogType: parsed.data.blogType };
      const job = parsed.data.republishFromJobId
        ? channels.createPublishJob(draft.id, publishOptions, parsed.data.republishFromJobId)
        : channels.createPublishJob(draft.id, publishOptions);
      return reply.code(201).send({ job: publicJob(job), operationUncertain: job.status === "needs_manual_reconciliation" });
    } catch (error) {
      if (error instanceof FiftyoneCtoChannelError) return sendError(reply, 409, "state_conflict", error.message, false);
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.get(`${prefix}/jobs`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:read");
      return { jobs: channels.listJobs(identity.workspaceId).map(publicJob) };
    } catch (error) { return handleRuntimeRouteError(request.log, reply, error); }
  });

  server.get<{ Params: { jobId: string } }>(`${prefix}/jobs/:jobId`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:read");
      const jobId = z.string().uuid().safeParse(request.params.jobId);
      if (!jobId.success) return sendError(reply, 400, "validation_failed", "51CTO 任务标识无效。", false);
      const job = channels.getJob(jobId.data);
      if (job.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到 51CTO 发布任务。", false);
      const events = core.publishingServices!.publishTasks.listEvents(job.id, 100).map(({ id, previousStatus, newStatus, source, reason, createdAt }) => ({ id, previousStatus, newStatus, source, reason, createdAt }));
      return { job: publicJob(job), draft: publicDraft(channels.getDraftForJob(job.id)), events };
    } catch (error) { return handleRuntimeRouteError(request.log, reply, error); }
  });

  server.post<{ Params: { jobId: string } }>(`${prefix}/jobs/:jobId/retry`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:confirm");
      const jobId = z.string().uuid().safeParse(request.params.jobId);
      const body = z.object({ confirmed: z.literal(true) }).strict().safeParse(request.body);
      if (!jobId.success || !body.success) return sendError(reply, 400, "validation_failed", "重试 51CTO 发布前必须先核实未发布并明确确认。", false);
      const current = channels.getJob(jobId.data);
      if (current.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到 51CTO 发布任务。", false);
      if (current.status === "needs_manual_reconciliation") return sendError(reply, 409, "operation_uncertain", "发布结果尚未核实，必须先人工核对并校正为失败后才能重试。", false);
      return { job: publicJob(await channels.confirmPublish(current.id)), operationUncertain: false };
    } catch (error) {
      if (error instanceof FiftyoneCtoChannelError) return sendError(reply, 409, "state_conflict", error.message, false);
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });

  server.post<{ Params: { jobId: string } }>(`${prefix}/jobs/:jobId/correction`, async (request, reply) => {
    try {
      const identity = authenticateRequest(sessions, request.headers.authorization, "publishing:confirm");
      const jobId = z.string().uuid().safeParse(request.params.jobId);
      const parsed = z.object({ confirmed: z.literal(true), status: z.enum(["published", "failed", "cancelled"]), reason: z.string().trim().min(1).max(500) }).strict().safeParse(request.body);
      if (!jobId.success || !parsed.success) return sendError(reply, 400, "validation_failed", "人工校正需要已核实的状态和依据。", false);
      const current = channels.getJob(jobId.data);
      if (current.workspaceId !== identity.workspaceId) return sendError(reply, 404, "resource_not_found", "找不到 51CTO 发布任务。", false);
      return publicJob(channels.correctStatus(current.id, parsed.data.status, parsed.data.reason));
    } catch (error) {
      if (error instanceof FiftyoneCtoChannelError) return sendError(reply, 409, "state_conflict", error.message, false);
      return handleRuntimeRouteError(request.log, reply, error);
    }
  });
}

function handleRuntimeRouteError(
  log: { error(data: Record<string, unknown>, message: string): void },
  reply: { code(statusCode: number): { send(payload: unknown): unknown } },
  error: unknown
): unknown {
  if (error instanceof AccountAlreadyExistsError) {
    return sendError(reply, 409, "state_conflict", "该平台下已存在同名账号。", false);
  }
  if (error instanceof RuntimeSessionError) {
    const status = error.code === "unauthorized" ? 401
      : error.code === "workspace_not_found" ? 404
        : error.code === "capability_denied" ? 403
          : 409;
    return sendError(reply, status, error.code, error.message, error.code === "unauthorized");
  }
  if (error instanceof CnblogsChannelError) return sendError(reply, 409, "state_conflict", error.message, false);
  if (error instanceof JuejinChannelError) return sendError(reply, 409, "state_conflict", error.message, false);
  if (error instanceof Error && ["找不到内容项目。", "Content project not found.", "Account not found.", "找不到研究任务。"].includes(error.message)) {
    return sendError(reply, 404, "resource_not_found", "找不到请求的文渡工作区内容。", false);
  }
  log.error({ errorName: error instanceof Error ? error.name : "unknown" }, "Runtime content operation failed");
  return sendError(reply, 500, "internal_error", "文渡无法完成此内容操作，请检查运行状态后重试。", true);
}
