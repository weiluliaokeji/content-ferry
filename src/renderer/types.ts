// 应用与业务类型定义（自 main.tsx 拆分，语义保持不变）
import type { ResearchPlan } from "../shared/research-state";
export type AppSettingsContract = {
  schemaVersion: 1;
  dataDir: string;
  agentWorkspaceDir: string;
  firstRunCompleted: boolean;
  aiInitStatus: "not_initialized" | "ready" | "login_required" | "binary_missing";
  codexBinaryPath: string | null;
  auditAiCalls: boolean;
  imageReviewMode: ImageReviewMode;
  imageReviewProvider: string | null;
  createdAt: string;
  updatedAt: string;
};

export type RootState =
  | { status: "loading" }
  | { status: "wizard"; settings: AppSettingsContract }
  | { status: "ready"; settings: AppSettingsContract };

export type PublishLifecycleStatus = "queued" | "preparing" | "waiting_user" | "ready" | "submitting" | "published" | "needs_credentials" | "failed" | "needs_manual_reconciliation" | "cancelled";
export type PublishLifecycleEvent = {
  id: string;
  jobId: string;
  previousStatus: PublishLifecycleStatus | "";
  newStatus: PublishLifecycleStatus;
  source: "system" | "manual" | "platform" | "legacy_sync";
  reason: string;
  createdAt: string;
};

export type AccountPlatform = "wechat_official" | "csdn" | "cnblogs" | "juejin" | "51cto";
export type AccountProfile = { positioning: string; targetAudience: string; prohibitedTopics: string; writingStyle: string; regularColumns: string; articleSignature: string };
export type MediaAccount = { id: string; platform: AccountPlatform; displayName: string; externalAccountId: string | null; credentialsConfigured: boolean; profile: AccountProfile; cnblogsCategories: string[]; cnblogsTags: string[]; fiftyoneCtoPidOptions: Array<{ value: string; label: string }>; fiftyoneCtoCateOptions: Array<{ value: string; label: string }>; fiftyoneCtoCateOptionsByPid: Record<string, Array<{ value: string; label: string }>> };
export type ContentSourcePreview = { rootPath: string; articleCount: number; sitePageCount: number; items: Array<{ relativePath: string; title: string | null; frontMatterKeys: string[]; tags: string[]; createdAt: string | null; status: "draft" | "published" | null; archived: boolean }>; truncated: boolean; warnings: string[] };
export type ContentSourceArticle = { relativePath: string; title: string | null; markdown: string; frontMatter: string };
export type ContentProject = { id: string; targetAccountId: string | null; sourceRelativePath: string | null; topic: string; status: "idea"; createdAt: string; updatedAt: string; briefReady: boolean; researchReady: boolean; outlineReady: boolean; outlineDraftReady: boolean; draftReady: boolean; reviewStatus: "pending" | "needs_revision" | "approved" | null };
export type ContentBrief = { projectId: string; topic: string; objective: string; audience: string; angle: string; sourceNotes: string; draftDepthPreference: "concise" | "standard" | "detailed" | null; generatedFromAccountProfile: boolean };
export type { DraftRunEvent } from "../shared/draft-workflow";
export type { ResearchDepth, ResearchPlan } from "../shared/research-state";
export type { ResearchEvidence } from "../shared/research-evidence";
export type ResearchSource = { id: string; title: string; url: string; excerpt: string; keyClaims: string[]; sourceType: "official" | "public"; evidence?: import("../shared/research-evidence").ResearchEvidence; adoptionHistory?: import("../shared/research-evidence").ResearchAdoptionDecision[]; adoptionStatus: "recommended" | "adopted" | "rejected" | "pending_verification"; retrievedAt: string; selected: boolean; provenance?: { kind: "execution_observation"; executionRunId: string; observationId: string; status: "pending" | "accepted" | "rejected"; targetType: string; runtime: string; command: string[]; networkPolicy: string; artifacts: Array<{ path: string; sha256: string }> } };
export type SpecifiedSource = { id: string; url: string; status: "pending_manual_verification" | "verified" | "rejected" | "failed"; verificationNote: string; failureReason: string; createdAt: string; updatedAt: string };
export type ContentResearch = { projectId: string; planMarkdown: string; plan: ResearchPlan | null; sources: ResearchSource[]; specifiedSources: SpecifiedSource[]; updatedAt: string | null; taskId?: string; provider?: string; model?: string | null };
export type ResearchRun = { id: string; projectId: string; taskId: string; kind: "generate" | "follow_up" | "refresh"; research: ContentResearch; createdAt: string };
export type ResearchTask = { id: string; projectId: string; kind: "generate" | "follow_up"; request: { kind?: string; message?: string; depth?: "quick" | "balanced" | "deep" }; status: "queued" | "running" | "waiting_user" | "paused" | "completed" | "completed_with_warnings" | "failed" | "cancelled"; attempt: number; lastCheckpoint: string; lastError: string; archivedAt: string | null; createdAt: string; updatedAt: string };
export type TemporaryResearchScope = "selection" | "paragraph" | "article";
export type TemporaryResearchResult = { scope: TemporaryResearchScope; context: string; planMarkdown: string; sources: Array<Omit<ResearchSource, "id" | "adoptionStatus" | "selected" | "retrievedAt"> & { retrievedAt?: string; sourceUrls?: string[]; claim?: string; recommendation?: string; qualityReason?: string; freshness?: string; boundary?: string; evidenceKind?: string; evidence?: ResearchSource["evidence"] }>; provider?: string; model?: string | null };
export type TitleSuggestion = { projectId: string; titles: string[]; historicalSeries: Array<{ name: string; count: number; examples: string[] }> };
export type ContentGenerationReview = {
  id: string; projectId: string; artifactType: "outline" | "draft" | "channel_draft"; revisionSha256: string;
  status: "passed" | "needs_author" | "review_failed"; repairRounds: number;
  report: { findings: Array<{ severity: "blocker" | "warning"; resolution?: "research" | "practice" | "revision" | "scope_decision"; title: string; detail: string; evidence?: string[] }>; evidenceUsed: string[]; summary: string; error?: string };
  createdAt: string; stale: boolean;
};
export type ContentOutline = { projectId: string; markdown: string; generatedFromBrief: boolean; generationReview?: ContentGenerationReview | null };
export type ContentPracticePlan = { projectId: string; markdown: string; status: "draft" | "confirmed" | "skipped"; updatedAt: string };
export type ArticlePracticeStatus = "queued" | "assessing" | "practicing" | "waiting_permission" | "waiting_feedback" | "waiting_stop_choice" | "drafting" | "waiting_edit_confirmation" | "waiting_resume_choice" | "completed" | "completed_with_gaps" | "stopped" | "failed";
export type ArticlePracticeTask = {
  id: string; projectId: string; sourceType: "awen" | "legacy_manual"; legacyExecutionRunId: string | null;
  status: ArticlePracticeStatus; goalRevision: number; latestGoal: string;
  waitingReason: string | null; feedbackDeadline: string | null; createdAt: string; updatedAt: string;
  checkpoint: { workflowId?: string; uncertainSideEffect?: boolean; stepId?: string }; hasGaps: boolean;
  events?: Array<{ sequence: number; kind: string; payload: Record<string, unknown>; createdAt: string }>;
};
export type ContentDraft = { projectId: string; markdown: string; generatedFromOutline: boolean; sourceRelativePath?: string | null; recoveredCandidate?: boolean; recoveryOutlineChanged?: boolean; recoveryArticleChanged?: boolean; styleSelectionNote?: string; imageCuration?: { inserted: number; outcome: "added" | "not_added" | "unavailable"; reason: string }; generationReview?: ContentGenerationReview | null };
export type ContentReview = { projectId: string; status: "pending" | "needs_revision" | "approved"; factChecked: boolean; accountFitChecked: boolean; aiCheckResult: string; notes: string };
export type WechatPublishJob = {
  id: string; accountId: string; projectId: string | null; sourceRelativePath: string | null; mode: "draft" | "publish" | "mass"; title: string;
  draftMediaId: string | null; publishId: string | null; messageId: string | null;
  status: "draft_creating" | "draft_ready" | "browser_editing" | "submitted" | "published" | "failed" | "needs_manual_reconciliation" | "cancelled"; errorMessage: string | null;
  statusSource: "system" | "wechat" | "browser" | "manual"; statusNote: string | null;
  declareOriginal: boolean; enableReward: boolean; isAiGenerated: boolean; collectionName: string; updatedAt: string;
};
export type CsdnChannelDraft = {
  id: string; accountId: string; projectId: string | null; sourceRelativePath: string; sourceHash: string;
  generationMode: "rewrite" | "source"; title: string; markdown: string; author: string; digest: string; coverSource: string;
  status: "draft" | "approved" | "superseded"; updatedAt: string; generationReview?: ContentGenerationReview | null;
};
export type CsdnPublishJob = {
  id: string; accountId: string; channelDraftId: string;
  status: "queued" | "needs_login" | "filling" | "needs_user" | "ready_for_final_confirmation" | "submitting" | "published" | "needs_manual_reconciliation" | "failed_before_submit" | "failed" | "cancelled";
  lifecycleStatus: "queued" | "preparing" | "waiting_user" | "ready" | "submitting" | "published" | "needs_credentials" | "failed" | "needs_manual_reconciliation" | "cancelled";
  statusNote: string | null; errorMessage: string | null;
  statusSource: "system" | "manual";
  remoteUrl: string | null; remoteContentId: string | null;
  updatedAt: string;
};
export type CnblogsChannelDraft = {
  id: string; accountId: string; projectId: string | null; sourceRelativePath: string; sourceHash: string;
  generationMode: "rewrite" | "source"; title: string; markdown: string; author: string; digest: string; coverSource: string;
  status: "draft" | "approved" | "superseded"; updatedAt: string; generationReview?: ContentGenerationReview | null;
};
export type CnblogsPublishJob = {
  id: string; accountId: string; channelDraftId: string;
  status: "queued" | "draft_creating" | "draft_created" | "confirming" | "published" | "failed" | "needs_manual_reconciliation" | "cancelled" | "needs_credentials";
  lifecycleStatus: "queued" | "preparing" | "waiting_user" | "ready" | "submitting" | "published" | "needs_credentials" | "failed" | "needs_manual_reconciliation" | "cancelled";
  statusNote: string | null; errorMessage: string | null;
  statusSource: "system" | "manual";
  remoteUrl: string | null; remoteContentId: string | null;
  updatedAt: string;
};
export type CnblogsPublishOptions = {
  categories: string[];
  tags: string[];
};
export type JuejinChannelDraft = {
  id: string; accountId: string; projectId: string | null; sourceRelativePath: string; sourceHash: string;
  generationMode: "rewrite" | "source"; title: string; markdown: string; author: string; digest: string; coverSource: string;
  status: "draft" | "approved" | "superseded"; updatedAt: string; generationReview?: ContentGenerationReview | null;
  suggestedCategoryId: string; suggestedTagIds: string[];
};
export type JuejinPublishJob = {
  id: string; accountId: string; channelDraftId: string;
  status: "queued" | "draft_creating" | "draft_created" | "confirming" | "published" | "failed" | "needs_manual_reconciliation" | "cancelled" | "needs_credentials";
  lifecycleStatus: "queued" | "preparing" | "waiting_user" | "ready" | "submitting" | "published" | "needs_credentials" | "failed" | "needs_manual_reconciliation" | "cancelled";
  statusNote: string | null; errorMessage: string | null;
  statusSource: "system" | "manual";
  remoteUrl: string | null; remoteContentId: string | null;
  updatedAt: string;
};
export type JuejinPublishOptions = {
  categoryId: string;
  tagIds: string[];
};
export type FiftyoneCtoChannelDraft = {
  id: string; accountId: string; projectId: string | null; sourceRelativePath: string; sourceHash: string;
  generationMode: "rewrite" | "source"; title: string; markdown: string; author: string; digest: string; coverSource: string;
  status: "draft" | "approved" | "superseded"; updatedAt: string; generationReview?: ContentGenerationReview | null;
};
export type FiftyoneCtoPublishJob = {
  id: string; accountId: string; channelDraftId: string;
  status: "queued" | "draft_creating" | "draft_created" | "confirming" | "published" | "failed" | "needs_manual_reconciliation" | "cancelled" | "needs_credentials";
  lifecycleStatus: "queued" | "preparing" | "waiting_user" | "ready" | "submitting" | "published" | "needs_credentials" | "failed" | "needs_manual_reconciliation" | "cancelled";
  statusNote: string | null; errorMessage: string | null;
  statusSource: "system" | "manual";
  remoteUrl: string | null; remoteContentId: string | null;
  pid: string | null; cateId: string | null; tags: string[]; blogType: "1" | "2" | "3";
  updatedAt: string;
};
export type FiftyoneCtoPublishOptions = {
  pid: string;
  cateId: string;
  tags: string[];
  blogType: "1" | "2" | "3";
};
export type ChannelAction =
  | { kind: "enter"; label: string; onClick: () => void }
  | { kind: "generate"; label: string; onClick: () => void }
  | { kind: "continue"; label: string; onClick: () => void }
  | { kind: "none" };
export type ChannelRow = {
  platform: AccountPlatform;
  label: string;
  statusLabel: string;
  tone: "neutral" | "info" | "success" | "warning";
  action: ChannelAction;
};
export type WechatCredentialStatus = { appId: string; appSecretConfigured: boolean; callbackTokenConfigured: boolean; localCallbackUrl: string; cnblogsUsername?: string; cnblogsApiKeyConfigured?: boolean; juejinCookieConfigured?: boolean; juejinAidConfigured?: boolean; juejinUuidConfigured?: boolean; fiftyoneCtoCookieConfigured?: boolean };
export type WechatMaterial = { mediaId: string; name: string; updatedAt: string; url: string | null };
export type SelectedImage = { fileName: string; mimeType: string; base64: string };
export type ArticleSettings = {
  author: string;
  digest: string;
  coverSource: string;
  coverPrompt: string;
  accountId: string;
  needOpenComment: boolean;
  onlyFansCanComment: boolean;
  declareOriginal: boolean;
  enableReward: boolean;
  isAiGenerated: boolean;
  collectionName: string;
};
export type ModelProviderId = "openai_codex" | "modelscope" | "agnes" | (string & {});
export type VisionInputSupport = "supported" | "unknown" | "unsupported";
export type ModelConnection = {
  provider: ModelProviderId; displayName: string; modelId: string; baseUrl: string; proxyUrl: string;
  enabled: boolean; builtInSearch: boolean; custom: boolean; credentialConfigured: boolean; visionInputSupport: VisionInputSupport;
};
export type ImageReviewMode = "disabled" | "current" | "specific";
export type ImageReviewSettings = {
  mode: ImageReviewMode;
  provider: string | null;
  currentProvider: string;
  effectiveProvider: string | null;
  effectiveVisionInputSupport: VisionInputSupport | null;
};
export type ImageSearchResultItem = {
  imageUrl: string;
  thumbnailUrl: string | null;
  caption: string;
  sourceUrl: string | null;
  sourceTitle: string | null;
  placement?: {
    position: "before" | "after" | "end";
    anchor: string;
    reason: string;
    rank: number;
  };
  review?: {
    status: "accepted" | "uncertain" | "rejected" | "unreviewed" | "failed";
    score: number | null;
    reason: string;
  };
};
export type ImageSearchHistoryRecord = {
  id: string;
  contextKey: string;
  query: string;
  provider: string | null;
  items: ImageSearchResultItem[];
  createdAt: string;
};
export type WebSearchSettings = {
  tavilyConfigured: boolean;
  tavilyCredentialSource: "local" | "environment" | "none";
  researchProxyUrl: string;
};
export type ManagedSkill = {
  id: string; name: string; description: string; category: "创作" | "改写" | "检测" | "图片" | "研究" | "评审";
  enabled: boolean; provider: ModelProviderId | null; providerInherited: boolean; markdown: string; filePath: string;
  files: Array<{ relativePath: string; size: number }>;
};
export type SkillFileContent = { relativePath: string; content: string; size: number };
export type ArticleChatSuggestionOperation = "replace" | "insert_before" | "insert_after";
export type ArticleChatImageSearch = {
  query: string;
  provider: string | null;
  status: "ready" | "failed";
  error?: string;
  items: ImageSearchResultItem[];
};
export type ArticleChatSuggestion = { original: string; replacement: string; reason: string; kind?: "content" | "feedback"; operation?: ArticleChatSuggestionOperation; status?: "pending" | "accepted" | "rejected" | "unavailable"; practiceTaskId?: string };
export type ArticleChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  memorySuggestion: string;
  suggestions: ArticleChatSuggestion[];
  imageSearch?: ArticleChatImageSearch;
  createdAt: string;
  deliveryState?: "sending" | "waiting_permission" | "authorized" | "failed";
};
export type ToolWorkflowStatus = "queued" | "planning" | "running" | "waiting_user" | "replanning" | "completed" | "completed_with_warnings" | "incomplete" | "failed" | "cancel_requested" | "cancelled" | "interrupted";
export type ToolWorkflowSnapshot = {
  workflowId: string;
  status: ToolWorkflowStatus;
  round: number;
  userRequest: string;
  transcript: Array<{ role: "user" | "assistant" | "tool"; content: string }>;
  events: Array<{ id: string; sequence?: number; type: string; at: string; callId?: string; toolId?: string; message: string; data?: Record<string, string | number | boolean | null> }>;
  toolResults: Array<{ callId: string; toolId: string; output: unknown }>;
  pendingPermission: { callId: string; request: { toolId: string; action: string; target?: string; input: unknown }; permission: { decision: "allow" | "ask" | "deny"; reason: string; matchedScope: string | null } } | null;
  finalText: string | null;
  warningCount: number;
};
export type ArticleChatWorkflowResult = { workflow?: ToolWorkflowSnapshot; memory: string; writingMemory: string; provider?: string | null; model?: string | null; message?: ArticleChatMessage };
export type AgentMemoryRecord = { id: string; scopeKey: string; kind: string; content: string; sourceEventIds: string[]; status: string; confidence: number; importance: number; recallCount: number; createdAt: string; updatedAt: string; expiresAt: string | null };
export type AgentMemoryCandidateRecord = { id: string; scopeKey: string; kind: string; content: string; sourceEventIds: string[]; status: string; supportCount: number; confidence: number; importance: number; promotedMemoryId: string | null; createdAt: string; updatedAt: string; expiresAt: string | null };
export type ZhuqueReport = {
  verdict: string;
  humanPercent: number | null;
  uncertainPercent: number | null;
  aiPercent: number | null;
  ratioSource: "official" | "segments";
  segments: Array<{ text: string; kind: "human" | "uncertain" | "ai" }>;
};
export type ContentAnyReference = { label: string; score: string | null; summary: string; detail: string };
export type RuntimeLogEntry = {
  time: number | null; level: number; message: string; requestId: string; method: string; url: string;
  statusCode: number | null; responseTime: number | null; error: string;
};
export type RuntimeLogResponse = {
  filePath: string; items: RuntimeLogEntry[]; availableDates?: string[];
  totalMatched: number; hasMore: boolean; sourceTruncated: boolean; readWindowBytes: number;
};

