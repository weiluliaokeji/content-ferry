import Fastify, { type FastifyBaseLogger } from "fastify";
import cors from "@fastify/cors";
import { z } from "zod";
import path from "node:path";
import type { AppDatabase } from "../db/database";
import { AccountAlreadyExistsError, AccountRepository } from "../accounts/account-repository";
import { ContentSourceError, ContentSourceService } from "../content/content-source-service";
import { ContentProjectRepository } from "../content/content-project-repository";
import { ContentBriefRepository } from "../content/content-brief-repository";
import { ContentOutlineRepository } from "../content/content-outline-repository";
import { ContentPracticePlanRepository } from "../content/content-practice-plan-repository";
import { ContentDraftRepository } from "../content/content-draft-repository";
import { ContentResearchError, ContentResearchRepository } from "../content/content-research-repository";
import { ContentReviewRepository } from "../content/content-review-repository";
import { ContentGenerationReviewRepository } from "../content/content-generation-review-repository";
import { LocalAssetStore } from "../content/local-asset-store";
import { RemoteImageImportService } from "../content/remote-image-import-service";
import type { ImageReviewImageSource } from "../ai/image-candidate-review-service";
import { ImageCandidateReviewService } from "../ai/image-candidate-review-service";
import { DraftImageCurationService } from "../ai/draft-image-curation-service";
import { AiContentService } from "../ai/ai-content-service";
import { AwenConversationService } from "../ai/awen-conversation-service";
import { createWebSearchClient, type VisibleBrowserSearch, type WebSearchClient, type WebSearchFetch } from "../ai/web-search";
import { ModelProviderUnavailableError, UnavailableModelProvider, type ModelProvider } from "../ai/model-provider";
import type { CredentialVault } from "../security/credential-vault";
import type { HealthResponse } from "../../shared/contracts";
import { WechatApiError } from "../wechat/wechat-publishing-service";
import { CsdnChannelError } from "../csdn/csdn-channel-service";
import { CnblogsChannelError } from "../cnblogs/cnblogs-channel-service";
import { JuejinChannelError } from "../juejin/juejin-channel-service";
import { FiftyoneCtoChannelError } from "../fiftyone-cto/fiftyone-cto-channel-service";
import { createDailyLogStream } from "../logging/daily-log-stream";
import { AppCredentialRepository } from "../security/app-credential-repository";
import { CoverGenerationService } from "../content/modelscope-cover-service";
import { ModelConnectionRepository } from "../ai/model-connection-repository";
import { SkillRegistry } from "../skills/skill-registry";
import { ConfiguredModelProvider } from "../ai/configured-model-provider";
import { AiAuditLog, auditLogDirectory } from "../ai/ai-audit-log";
import type { RuntimeSettingsPort } from "../runtime/runtime-settings";
import type {
  AppSettings as AppSettingsContract,
  CodexStatus as CodexStatusContract
} from "../../shared/contracts";
import type { CsdnBrowserConfirmResult } from "./schemas";
import { describeValidationIssue } from "./helpers";
import type { ServerContext } from "./server-context";
import { registerSystemRoutes } from "./routes-system";
import { registerContentSourceRoutes } from "./routes-content-source";
import { registerImageSearchRoutes } from "./routes-image-search";
import { registerChannelsRoutes } from "./routes-channels";
import { registerJuejinRoutes } from "./routes-juejin";
import { registerFiftyoneCtoRoutes } from "./routes-fiftyone-cto";
import { registerProjectsRoutes } from "./routes-projects";
import { registerAccountsRoutes } from "./routes-accounts";
import { registerSettingsRoutes } from "./routes-settings";
import { registerChatRoutes } from "./routes-chat";
import { registerWechatRoutes } from "./routes-wechat";
import { registerExecutionRoutes } from "./routes-execution";
import { ExecutionPolicyError, ExecutionService } from "../agent/execution-service";
import { ExecutionRepository } from "../agent/execution-repository";
import { AwenPracticeCodeRunner } from "../agent/awen-practice-code-runner";
import { AwenPracticeCommandRunner } from "../agent/awen-practice-command-runner";
import { AwenPracticeProjectEditor } from "../agent/awen-practice-project-editor";
import { AwenPracticeWebCapture } from "../agent/awen-practice-web-capture";
import { AwenPracticeDemoCapture } from "../agent/awen-practice-demo-capture";
import { AgentMemoryRepository } from "../ai/agent-memory-repository";
import { ResearchTaskRepository } from "../content/research-task-repository";
import { ArticlePracticeTaskRepository } from "../content/article-practice-task-repository";
import { ArticleDraftRunRepository } from "../content/article-draft-run-repository";
import { contentRevisionSha256 } from "../content/content-generation-review-repository";
import { ResearchTaskRunner } from "../content/research-task-runner";
import { ResearchRunRepository } from "../content/research-run-repository";
import { ImageSearchHistoryRepository } from "../content/image-search-history-repository";
import { SystemToolRegistry } from "../agent/system-tool-registry";
import { PermissionGrantRepository } from "../agent/permission-grant-repository";
import { ToolWorkflowRepository } from "../agent/tool-workflow-repository";
import { GitSourceService } from "../agent/git-source-service";
import { createContentFerryCore, type ContentFerryPublishingOptions } from "../core/contentferry-core";
import { createStartupRecoveryController } from "./startup-recovery-controller";
import type { MermaidRenderer } from "../publishing/mermaid-markdown";
import type { CsdnChannelService } from "../csdn/csdn-channel-service";

const startupRecoveryHandlers = new WeakMap<ReturnType<typeof Fastify>, () => void>();

/** Resume deferred task recovery after the host has completed startup prerequisites. */
export function resumeServerStartupRecovery(server: ReturnType<typeof Fastify>): void {
  startupRecoveryHandlers.get(server)?.();
}
import type { CnblogsChannelService } from "../cnblogs/cnblogs-channel-service";
import type { ContentFerryPublishingServices } from "../core/contentferry-core";
import type { JuejinChannelService } from "../juejin/juejin-channel-service";
import { registerRuntimeContentRoutes, registerRuntimeRoutes } from "../runtime/runtime-routes";
import type { RuntimeSessionManager } from "../runtime/runtime-session-manager";

const LEGACY_ARCHIVE_CUTOFF = "2026-08-11 00:00:00";

function runLegacyArchiveMigration(
  contentSources: ContentSourceService,
  accounts: AccountRepository,
  log: FastifyBaseLogger,
  runtimeSettings: RuntimeSettingsPort
): void {
  const settings = runtimeSettings.load();
  if (settings.legacyArchiveMigrationDone) return;
  try {
    const workspace = accounts.getOrCreateDefaultWorkspace();
    const rootPath = contentSources.getSource(workspace.id);
    if (!rootPath) {
      log.info("Legacy archive migration skipped: no content source configured yet");
      return;
    }
    const result = contentSources.archiveArticlesBefore(workspace.id, LEGACY_ARCHIVE_CUTOFF);
    log.info(
      { archivedCount: result.archivedCount, cutoff: LEGACY_ARCHIVE_CUTOFF },
      "Legacy archive migration completed"
    );
    runtimeSettings.save({ legacyArchiveMigrationDone: true });
  } catch (error) {
    log.warn({ err: error }, "Legacy archive migration failed; will retry on next launch");
  }
}

export function buildServer(
  startedAt: string,
  database: AppDatabase,
  vault: CredentialVault,
  modelProvider: ModelProvider = new UnavailableModelProvider(),
  assetStore?: LocalAssetStore,
  options?: {
    logFilePath?: string;
    buildId?: string;
    skillsDirectory?: string;
    visibleBrowserSearch?: VisibleBrowserSearch;
    /** 可选注入：文章对话使用的应用侧网页检索客户端（测试和桌面装配共用）。 */
    webSearch?: WebSearchClient;
    /** 桌面端使用 Electron/Chromium 网络栈；测试可省略或注入替身。 */
    webSearchFetchImpl?: WebSearchFetch;
    /** 可选注入：图片初审下载源（测试替换远程图片下载，桌面使用默认服务）。 */
    imageReviewImageSource?: ImageReviewImageSource;
    /** 可选注入：阿文代码实践临时工作区（测试隔离；桌面使用默认临时目录）。 */
    practiceWorkspaceRoot?: string;
    csdnBrowserConfirm?: (jobId: string) => Promise<CsdnBrowserConfirmResult | null>;
    /** 可选注入：外部提供博客园渠道稿服务实例（默认由 buildServer 内部构造）。 */
    cnblogsChannel?: CnblogsChannelService;
    /** 可选注入：外部提供掘金渠道稿服务实例（默认由 buildServer 内部构造）。 */
    juejinChannel?: JuejinChannelService;
    /** 是否执行一次性存量数据迁移（应用启动时启用，测试默认关闭）。 */
    runMigrations?: boolean;
    /** Host-owned settings and directory operations. */
    runtimeSettings?: RuntimeSettingsPort;
    /** Host-resolved data directory used when a setting has not been initialized. */
    dataDirectory?: string;
    /** Host-provided diagram renderer; absent hosts keep source Mermaid blocks intact. */
    mermaidRenderer?: MermaidRenderer;
    /** Enabled only when the host owns runtime client authentication. */
    runtimeSessionManager?: RuntimeSessionManager;
    /** Hold background task recovery until host-specific data preparation has completed. */
    deferBackgroundRecovery?: boolean;
    /** Share the runtime-owned publishing services with the Electron compatibility API. */
    publishingServices?: ContentFerryPublishingServices;
    /** Whether this server owns and must stop the publish-task module at close. */
    ownsPublishingServices?: boolean;
    /** Configure the runtime-owned publishing adapters with this host's model connections. */
    setPublishingModelProvider?: (provider: ModelProvider) => void;
  }
) {
  const runtimeSettings = options?.runtimeSettings;
  if (!runtimeSettings) throw new Error("RuntimeSettingsPort must be provided by the host.");
  const server = Fastify({
    bodyLimit: 22 * 1024 * 1024,
    logger: options?.logFilePath
      ? { level: "info", base: { pid: process.pid, buildId: options.buildId ?? "development" }, stream: createDailyLogStream(path.dirname(options.logFilePath)) }
      : true
  });
  const core = createContentFerryCore(database.connection, options?.publishingServices?.publishTasks);
  const {
    accounts,
    articleDraftRuns,
    articlePracticeTasks,
    contentBriefs,
    contentDrafts,
    contentGenerationReviews,
    contentOutlines,
    contentPracticePlans,
    contentProjects,
    contentResearch,
    contentReviews,
    contentSources,
    researchRuns,
    researchTasks
  } = core;
  const interruptedPracticeTasks = articlePracticeTasks.recoverInterrupted();
  if (interruptedPracticeTasks.length > 0) server.log.info({ count: interruptedPracticeTasks.length }, "Article practice tasks await an explicit resume choice");
  const remoteImages = new RemoteImageImportService(assetStore, contentSources);
  const appCredentials = new AppCredentialRepository(database.connection, vault);
  const getTavilyApiKey = (): string | undefined => {
    if (appCredentials.configured("web_search:tavily_api_key")) {
      return appCredentials.get("web_search:tavily_api_key");
    }
    return process.env.TAVILY_API_KEY?.trim() || undefined;
  };
  const getResearchProxyUrl = (): string => runtimeSettings.load().researchProxyUrl?.trim() ?? "";
  const modelConnections = new ModelConnectionRepository(database.connection, appCredentials);
  const skills = options?.skillsDirectory ? new SkillRegistry(database.connection, options.skillsDirectory) : undefined;
  const aiAuditLog = skills ? new AiAuditLog(runtimeSettings.load().dataDir, () => runtimeSettings.load().auditAiCalls) : undefined;
  const webSearch = options?.webSearch ?? createWebSearchClient({
    getTavilyApiKey,
    getResearchProxyUrl,
    visibleBrowserSearch: options?.visibleBrowserSearch,
    systemFetchImpl: options?.webSearchFetchImpl
  });
  const imageSearchHistory = new ImageSearchHistoryRepository(database.connection);
  const effectiveModelProvider = skills
    ? new ConfiguredModelProvider(
      modelConnections,
      skills,
      modelProvider,
      aiAuditLog,
      webSearch,
      () => runtimeSettings.load()
    )
    : modelProvider;
  options?.setPublishingModelProvider?.(effectiveModelProvider);
  const imageCandidateReview = new ImageCandidateReviewService(options?.imageReviewImageSource ?? remoteImages, effectiveModelProvider, modelConnections, skills, () => runtimeSettings.load());
  const draftImageCuration = new DraftImageCurationService(effectiveModelProvider, webSearch, imageCandidateReview, remoteImages, contentSources);
  const aiContent = new AiContentService(database.connection, effectiveModelProvider, contentSources, webSearch);
  const publishingOptions: ContentFerryPublishingOptions = {
    vault,
    modelProvider: effectiveModelProvider,
    assetStore,
    fetcher: fetch,
    mermaidRenderer: options?.mermaidRenderer,
    cnblogsChannel: options?.cnblogsChannel,
    juejinChannel: options?.juejinChannel
  };
  const publishing = options?.publishingServices ?? core.createPublishingServices(publishingOptions);
  const { wechat, wechatCallbacks, csdnChannels, cnblogsChannels, juejinChannels, fiftyoneCtoChannels, publishTasks } = publishing;
  const coverGenerator = new CoverGenerationService(database.connection, modelConnections, assetStore, contentSources, fetch, aiAuditLog);
  const execution = new ExecutionService();
  const executionRuns = new ExecutionRepository(database.connection);
  const interruptedExecutionRuns = executionRuns.recoverInterrupted();
  if (interruptedExecutionRuns > 0) server.log.warn({ interruptedExecutionRuns }, "Execution runs marked interrupted after restart");
  const researchTaskRunner = new ResearchTaskRunner(database, researchTasks, researchRuns, contentProjects, contentResearch, aiContent, server.log);
  server.addHook("onClose", async () => researchTaskRunner.stop());
  if (options?.ownsPublishingServices !== false) server.addHook("onClose", async () => publishTasks.stop());
  const systemTools = new SystemToolRegistry();
  const awenPracticeCodeRunner = new AwenPracticeCodeRunner(
    execution,
    executionRuns,
    systemTools,
    options?.practiceWorkspaceRoot?.trim() || undefined
  );
  const awenPracticeCommandRunner = new AwenPracticeCommandRunner(execution, executionRuns, systemTools, awenPracticeCodeRunner);
  const practiceDataDirectory = runtimeSettings.load().dataDir?.trim() || options?.dataDirectory?.trim() || process.cwd();
  const awenPracticeProjectEditor = new AwenPracticeProjectEditor(contentProjects, articlePracticeTasks, practiceDataDirectory);
  const awenPracticeWebCapture = new AwenPracticeWebCapture(contentSources, contentProjects);
  const awenPracticeDemoCapture = new AwenPracticeDemoCapture(contentSources, contentProjects, awenPracticeCodeRunner, executionRuns);
  const permissionGrants = new PermissionGrantRepository(database.connection);
  const toolWorkflows = new ToolWorkflowRepository(database.connection);
  const interruptedToolWorkflows = toolWorkflows.recoverInterrupted();
  if (interruptedToolWorkflows > 0) server.log.warn({ interruptedToolWorkflows }, "Agent tool workflows marked interrupted after restart");
  const interruptedDraftRuns = articleDraftRuns.listInterrupted();
  for (const run of interruptedDraftRuns) {
    const project = contentProjects.require(run.projectId);
    let currentArticleRevisionSha256: string | null = null;
    let currentOutlineRevisionSha256: string | null = null;
    if (project.sourceRelativePath) {
      try { currentArticleRevisionSha256 = contentRevisionSha256(contentSources.getArticle(project.workspaceId, project.sourceRelativePath).markdown); }
      catch { /* Recovery records the interruption even when an article file is temporarily unavailable. */ }
    }
    try { currentOutlineRevisionSha256 = contentRevisionSha256(contentOutlines.get(run.projectId).markdown); }
    catch { /* Older projects may not have a current outline to compare. */ }
    const adoptedResearchCardIds = contentResearch.get(run.projectId).sources
      .filter((source) => source.adoptionStatus === "adopted").map((source) => source.id);
    const practiceTask = (run.checkpoint.practiceTaskId
      ? articlePracticeTasks.listRecent(run.projectId, 50).find((task) => task.id === run.checkpoint.practiceTaskId)
      : undefined) ?? articlePracticeTasks.findActive(run.projectId) ?? undefined;
    let recoveryPractice: Parameters<typeof articleDraftRuns.reconcileInterrupted>[1]["practiceTask"];
    if (practiceTask) {
      const workflowId = practiceTask.checkpoint.workflowId;
      let workflowStatus: string | undefined;
      let authorizationState: "not_pending" | "requires_reconfirmation" | "workflow_unavailable" = "not_pending";
      if (workflowId) {
        try {
          const workflow = toolWorkflows.require(workflowId).snapshot;
          workflowStatus = workflow.status;
          authorizationState = workflow.pendingPermission ? "requires_reconfirmation" : "not_pending";
        } catch {
          authorizationState = "workflow_unavailable";
        }
      }
      recoveryPractice = { id: practiceTask.id, status: practiceTask.status, ...(workflowStatus ? { workflowStatus } : {}), authorizationState };
    }
    articleDraftRuns.reconcileInterrupted(run.id, {
      currentArticleRevisionSha256,
      currentOutlineRevisionSha256,
      adoptedResearchCardIds,
      ...(recoveryPractice ? { practiceTask: recoveryPractice } : {})
    });
  }
  if (interruptedDraftRuns.length > 0) server.log.info({ count: interruptedDraftRuns.length }, "Interrupted article draft runs were reconciled against current author data");
  const gitSources = new GitSourceService(execution, executionRuns, () => runtimeSettings.load().agentWorkspaceDir);
  const articleChat = new AwenConversationService(
    database.connection,
    effectiveModelProvider,
    skills,
    webSearch,
    (error) => server.log.error({ err: error }, "Agent memory maintenance failed"),
    imageSearchHistory,
    imageCandidateReview,
    {
      provider: effectiveModelProvider,
      webSearch,
      systemTools,
      contentSources,
      contentProjects,
      permissionGrants,
      workflowRepository: toolWorkflows,
      gitSources,
      practiceCodeRunner: awenPracticeCodeRunner,
      practiceCommandRunner: awenPracticeCommandRunner,
      practiceProjectEditor: awenPracticeProjectEditor,
      practiceWebCapture: awenPracticeWebCapture,
      practiceDemoCapture: awenPracticeDemoCapture,
      articlePracticeTasks
    }
  );

  server.addContentTypeParser(["text/xml", "application/xml"], { parseAs: "string" }, (_request, body, done) => {
    done(null, body);
  });

  // The desktop UI normally shares the Electron origin. During development it
  // runs at Vite's fixed local address, so only that origin may call this API.
  server.register(cors, {
    origin: "http://127.0.0.1:5175",
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"]
  });

  server.setErrorHandler((error, request, reply) => {
    if (error instanceof AccountAlreadyExistsError) {
      return reply.code(409).send({ error: error.message });
    }
    if (error instanceof ContentSourceError) {
      request.log.warn({ err: error }, "Content source request rejected");
      return reply.code(400).send({ error: error.message });
    }
    if (error instanceof ModelProviderUnavailableError) {
      return reply.code(503).send({ error: error.message });
    }
    if (error instanceof WechatApiError) {
      return reply.code(400).send({ error: error.message, errcode: error.errcode });
    }
    if (error instanceof CsdnChannelError) {
      return reply.code(400).send({ error: error.message });
    }
    if (error instanceof CnblogsChannelError) {
      return reply.code(400).send({ error: error.message });
    }
    if (error instanceof JuejinChannelError) {
      return reply.code(400).send({ error: error.message });
    }
    if (error instanceof FiftyoneCtoChannelError) {
      return reply.code(400).send({ error: error.message });
    }
    if (error instanceof ContentResearchError) {
      request.log.warn({ err: error }, "Content research request rejected");
      return reply.code(400).send({ error: error.message });
    }
    if (error instanceof ExecutionPolicyError) {
      request.log.warn({ err: error }, "Code execution policy rejected request");
      const executionRunId = (error as { executionRunId?: unknown }).executionRunId;
      return reply.code(400).send({ error: error.message, ...(typeof executionRunId === "string" ? { executionRunId } : {}) });
    }
    const executionRunId = (error as { executionRunId?: unknown }).executionRunId;
    if (typeof executionRunId === "string") {
      request.log.error({ err: error, executionRunId }, "Code execution failed");
      return reply.code(500).send({ error: "代码执行失败。", executionRunId });
    }
    if (error instanceof z.ZodError) {
      const fields = [...new Set(error.issues.map((issue) => issue.path.join(".") || "请求内容"))];
      request.log.warn({ fields, codes: error.issues.map((issue) => issue.code) }, "Local API input validation failed");
      return reply.code(400).send({ error: `提交的信息不符合要求：${describeValidationIssue(error.issues[0])}` });
    }
    if ((error as { statusCode?: number }).statusCode === 413) {
      return reply.code(413).send({ error: "图片文件过大，请选择 15 MB 以内的图片。" });
    }
    request.log.error({ err: error }, "Unhandled local API request error");
    const sqliteCode = (error as { code?: string }).code;
    if (sqliteCode === "SQLITE_BUSY" || sqliteCode === "SQLITE_LOCKED") {
      return reply.code(409).send({ error: "本地数据库正在被另一个 ContentFerry 进程占用。请关闭其他 ContentFerry 窗口，重新启动后再试。" });
    }
    if (sqliteCode?.startsWith("SQLITE_CONSTRAINT")) {
      return reply.code(409).send({ error: "该账号仍有关联数据，暂时无法删除。详细原因已写入本地日志。" });
    }
    return reply.code(500).send({ error: "本地服务处理请求时发生错误。" });
  });

  server.get<{ Reply: HealthResponse }>("/api/health", async () => ({
    status: "ok",
    database: "ready",
    startedAt
  }));

  const appSettingsInput = z
    .object({
      dataDir: z.string().trim().min(1).max(1000).optional(),
      agentWorkspaceDir: z.string().trim().min(1).max(1000).optional(),
      aiInitStatus: z
        .enum(["not_initialized", "ready", "login_required", "binary_missing"])
        .optional(),
      codexBinaryPath: z.string().trim().max(2000).nullable().optional(),
      auditAiCalls: z.boolean().optional(),
      firstRunCompleted: z.boolean().optional()
    })
    .strict();

  server.get<{ Reply: AppSettingsContract }>("/api/app/settings", async () => runtimeSettings.load());

  server.put<{ Body: unknown; Reply: AppSettingsContract }>(
    "/api/app/settings",
    async (request, reply) => {
      const patch = appSettingsInput.parse(request.body);
      if (patch.dataDir !== undefined) {
        const resolved = runtimeSettings.resolveDataDirectory(patch.dataDir);
        if (!resolved.ok) {
          return reply.code(400).send({ error: resolved.reason ?? "数据目录不可用。" } as never);
        }
        patch.dataDir = resolved.path;
      }
      if (patch.agentWorkspaceDir !== undefined) {
        const resolved = runtimeSettings.resolveAgentWorkspaceDirectory(patch.agentWorkspaceDir);
        if (!resolved.ok) return reply.code(400).send({ error: resolved.reason ?? "阿文工作区不可用。" } as never);
        patch.agentWorkspaceDir = resolved.path;
      }
      return runtimeSettings.save(patch);
    }
  );

  server.post<{ Reply: { directory: string } }>("/api/app/audit-log/clear", async () => {
    const auditLog = new AiAuditLog(runtimeSettings.load().dataDir, () => runtimeSettings.load().auditAiCalls);
    auditLog.clear();
    return { directory: auditLogDirectory(runtimeSettings.load().dataDir) };
  });

  server.get<{ Reply: { directory: string; enabled: boolean } }>("/api/app/audit-log", async () => {
    const settings = runtimeSettings.load();
    return { directory: auditLogDirectory(settings.dataDir), enabled: settings.auditAiCalls };
  });

  server.post<{ Reply: AppSettingsContract }>("/api/app/settings/complete-first-run", async (request, reply) => {
    const body = z
      .object({ dataDir: z.string().trim().min(1).max(1000) })
      .safeParse(request.body);
    if (!body.success) {
      return reply.code(400).send({ error: "缺少 dataDir 字段。" } as never);
    }
    return runtimeSettings.completeFirstRun(body.data.dataDir);
  });

  server.get<{ Reply: CodexStatusContract }>("/api/app/codex-status", async () => runtimeSettings.detectCodexBinary());

  server.post<{ Body: unknown; Reply: CodexStatusContract }>(
    "/api/app/codex-status/refresh",
    async (_request, reply) => {
      const status = runtimeSettings.detectCodexBinary();
      if (status.ok && status.binaryPath) {
        runtimeSettings.markCodexReady(status.binaryPath);
      } else {
        runtimeSettings.markCodexBinaryMissing();
      }
      return status;
    }
  );

  server.post<{ Reply: { ok: boolean; message?: string } }>("/api/app/codex-login", async (_request, reply) => {
    const status = runtimeSettings.detectCodexBinary();
    if (!status.ok || !status.binaryPath) {
      runtimeSettings.markCodexBinaryMissing();
      return reply.code(404).send({ ok: false, message: status.reason ?? "codex 二进制缺失" });
    }
    runtimeSettings.markCodexLoginRequired();
    return { ok: true, message: "已记录登录请求，请在浏览器中完成 ChatGPT 登录。" };
  });


  const ctx: ServerContext = {
    server,
    runtimeSettings,
    startedAt,
    logFilePath: options?.logFilePath,
    csdnBrowserConfirm: options?.csdnBrowserConfirm,
    database,
    vault,
    modelProvider,
    assetStore,
    accounts,
    contentSources,
    contentProjects,
    contentBriefs,
    contentOutlines,
    contentPracticePlans,
    contentDrafts,
    contentResearch,
    contentReviews,
    contentGenerationReviews,
    remoteImages,
    wechat,
    wechatCallbacks,
    appCredentials,
    getTavilyApiKey,
    getResearchProxyUrl,
    webSearch,
    imageSearchHistory,
    imageCandidateReview,
    draftImageCuration,
    modelConnections,
    skills,
    aiAuditLog,
    effectiveModelProvider,
    aiContent,
    articleChat,
    csdnChannels,
    cnblogsChannels,
    publishTasks,
    juejinChannels,
    fiftyoneCtoChannels,
    coverGenerator,
    execution,
    executionRuns,
    awenPracticeCodeRunner,
    awenPracticeProjectEditor,
    awenPracticeWebCapture,
    researchTasks,
    articlePracticeTasks,
    articleDraftRuns,
    researchRuns,
    researchTaskRunner,
    systemTools,
    permissionGrants,
    toolWorkflows,
    gitSources
  };

  if (options?.runtimeSessionManager) {
    registerRuntimeRoutes(server, options.runtimeSessionManager);
    registerRuntimeContentRoutes(server, options.runtimeSessionManager, core);
  }

  registerSystemRoutes(ctx);
  registerContentSourceRoutes(ctx);
  registerImageSearchRoutes(ctx);
  registerChannelsRoutes(ctx);
  registerJuejinRoutes(ctx);
  registerFiftyoneCtoRoutes(ctx);
  registerProjectsRoutes(ctx);
  registerAccountsRoutes(ctx);
  registerSettingsRoutes(ctx);
  registerChatRoutes(ctx);
  registerWechatRoutes(ctx);
  registerExecutionRoutes(ctx);

  // Memory maintenance is derived data; it must never delay server startup or
  // article editing. A failed pass is retained in memory_maintenance_state.
  setTimeout(() => {
    try {
      if (!database.connection.open) return;
      const result = new AgentMemoryRepository(database.connection).maintain();
      if (result.expired || result.consolidated) server.log.info({ ...result }, "Agent memory maintenance completed");
    } catch (error) {
      server.log.warn({ err: error }, "Agent memory maintenance failed");
    }
  }, 0);

  const resumeBackgroundRecovery = createStartupRecoveryController(() => {
    if (!database.connection.open) return;
    researchTaskRunner.start();
    void publishTasks.recover()
      .then((result) => {
        if (result.scheduled || result.reconciled) server.log.info({ ...result }, "Publish task recovery completed");
      })
      .catch((error: unknown) => server.log.warn({ err: error }, "Publish task recovery failed"));
  }, options?.deferBackgroundRecovery === true);
  startupRecoveryHandlers.set(server, resumeBackgroundRecovery);

  if (options?.runMigrations) {
    runLegacyArchiveMigration(contentSources, accounts, server.log, runtimeSettings);
  }

  return server;
}

export async function createServer(
  startedAt: string,
  database: AppDatabase,
  vault: CredentialVault,
  modelProvider?: ModelProvider,
  assetStore?: LocalAssetStore,
  logFilePath?: string,
  skillsDirectory?: string,
  visibleBrowserSearch?: VisibleBrowserSearch,
  csdnBrowserConfirm?: (jobId: string) => Promise<CsdnBrowserConfirmResult | null>,
  juejinChannel?: JuejinChannelService,
  buildId?: string,
  webSearchFetchImpl?: WebSearchFetch,
  runtimeSettings?: RuntimeSettingsPort,
  dataDirectory?: string,
  mermaidRenderer?: MermaidRenderer,
  runtimeSessionManager?: RuntimeSessionManager,
  deferBackgroundRecovery = false,
  publishingServices?: ContentFerryPublishingServices,
  ownsPublishingServices = true,
  setPublishingModelProvider?: (provider: ModelProvider) => void
) {
  const server = buildServer(startedAt, database, vault, modelProvider, assetStore, { logFilePath, buildId, skillsDirectory, visibleBrowserSearch, csdnBrowserConfirm, juejinChannel, webSearchFetchImpl, runtimeSettings, dataDirectory, mermaidRenderer, runtimeSessionManager, deferBackgroundRecovery, publishingServices, ownsPublishingServices, setPublishingModelProvider, runMigrations: true });
  await server.listen({ host: "127.0.0.1", port: 4317 });
  return server;
}

