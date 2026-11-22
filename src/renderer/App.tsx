import { FormEvent, lazy, Suspense, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import wenduLogo from "./assets/wendu-icon.png";
import { apiBase, loadSettings, patchAppSettings, platformName, request, streamGeneration } from "./api";
import { HelpCenter } from "./components/HelpCenter";
import { CsdnDraftWorkspace } from "./components/CsdnDraftWorkspace";
import { CnblogsDraftWorkspace } from "./components/CnblogsDraftWorkspace";
import { JuejinDraftWorkspace } from "./components/JuejinDraftWorkspace";
import { FiftyoneCtoDraftWorkspace } from "./components/FiftyoneCtoDraftWorkspace";
import { WorkspaceLoading } from "./components/WorkspaceLoading";
import { Modal, ProfileFields } from "./components/Modal";
import { AccountStyleSamplesModal } from "./components/AccountStyleSamplesModal";
import { CoverCropModal } from "./components/CoverCropModal";
import { parsePromptAspectRatio } from "../shared/image-aspect-ratio";
import { QualityWorkspace } from "./components/QualityWorkspace";
import { ArticleWorkspace } from "./components/ArticleWorkspace";
import { GenerationReviewSummary } from "./components/GenerationReviewSummary";
import { MarkdownDiffPreview } from "./components/MarkdownDiffPreview";
import { ZhuqueReportView } from "./components/ZhuqueReportViews";
import { resolveArticleImageUrl } from "./markdown-preview";
import { bestWechatJob, csdnJobCanConfirm, csdnJobCanCorrect, csdnJobLabel, cnblogsJobLabel, isSettledPublishStatus, juejinJobLabel, wechatJobLabel } from "./publish-labels";
import { emptyProfile, isHighAiDetectionResult, markdownOffsetAtTextareaTop, markdownTitle, parseZhuqueReport, providerName, runtimeLogLevel, skillModelStatus, skillUsesSameConnectionAsWriter, sourceAssetContextId } from "./utils";
import { skillModelGroups } from "./app-constants";
import { byUpdatedAtDesc, getPageTitle, PublishEntry } from "./app-helpers";
import { useWorkbench } from "./hooks/useWorkbench";
import { useChannelOperations } from "./hooks/useChannelOperations";
import { useAccountsConnections } from "./hooks/useAccountsConnections";
import { useWechatPublish } from "./hooks/useWechatPublish";
import { useSkillsSettings } from "./hooks/useSkillsSettings";
import { AccountsView } from "./views/AccountsView";
import { DashboardView } from "./views/DashboardView";
import { LibraryView } from "./views/LibraryView";
import { LogsView } from "./views/LogsView";
import { PublishView } from "./views/PublishView";
import { SkillsView } from "./views/SkillsView";
import type { AppSettingsContract, RootState, AccountPlatform, AccountProfile, MediaAccount, ContentSourcePreview, ContentSourceArticle, ContentProject, ContentBrief, ResearchSource, ContentResearch, ResearchRun, ResearchTask, TitleSuggestion, ContentOutline, ContentDraft, ContentReview, WechatPublishJob, CsdnChannelDraft, CsdnPublishJob, CnblogsChannelDraft, CnblogsPublishJob, CnblogsPublishOptions, JuejinChannelDraft, JuejinPublishJob, JuejinPublishOptions, ChannelAction, ChannelRow, WechatCredentialStatus, WechatMaterial, SelectedImage, ArticleSettings, ModelProviderId, ModelConnection, WebSearchSettings, ImageReviewSettings, ManagedSkill, SkillFileContent, ArticleChatSuggestion, ArticleChatMessage, ZhuqueReport, ContentAnyReference, RuntimeLogEntry, RuntimeLogResponse } from "./types";

// 可视化 Markdown 编辑器（按需加载）
const VisualMarkdownEditor = lazy(() =>
  import("./components/VisualMarkdownEditor").then((module) => ({ default: module.VisualMarkdownEditor }))
);

type ResearchFailureKind = "verification" | "network" | "service";

function classifyResearchFailure(message: string): ResearchFailureKind {
  if (/(验证|验证码|登录|人工完成|captcha|browserverification)/i.test(message)) return "verification";
  if (/(tls|handshake|eof|network|fetch failed|socket|timeout|timed out|连接|代理|reconnect)/i.test(message)) return "network";
  return "service";
}

function formatResearchElapsed(seconds: number): string {
  if (seconds < 60) return `${seconds} 秒`;
  return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
}

// 主界面（自 main.tsx 拆分）
export function App() {
  const [accounts, setAccounts] = useState<MediaAccount[]>([]);
  const [projects, setProjects] = useState<ContentProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [settings, setSettings] = useState<AppSettingsContract | null>(null);
  useEffect(() => {
    void loadSettings().then(setSettings).catch(() => {});
  }, []);
  const [platform, setPlatform] = useState<AccountPlatform>("wechat_official");
  const [displayName, setDisplayName] = useState("");
  const [platformExternalId, setPlatformExternalId] = useState("");
  const [editing, setEditing] = useState<MediaAccount>();
  const [styleSamplesAccount, setStyleSamplesAccount] = useState<MediaAccount>();
  const [editingDisplayName, setEditingDisplayName] = useState("");
  const [editingExternalId, setEditingExternalId] = useState("");
  const [profile, setProfile] = useState<AccountProfile>(emptyProfile);
  const [notice, setNotice] = useState("");
  // The audit directory's separator format is decided by the main process
  // (path.join) and surfaced via GET /api/app/audit-log, so the displayed path
  // is always correct for the current OS instead of hard-coding "/".
  const [auditDir, setAuditDir] = useState("");
  const [wechatJobs, setWechatJobs] = useState<WechatPublishJob[]>([]);
  const [runtimeLogs, setRuntimeLogs] = useState<RuntimeLogEntry[]>([]);
  const [runtimeLogPath, setRuntimeLogPath] = useState("");
  const [runtimeLogsLoading, setRuntimeLogsLoading] = useState(false);
  const [logDate, setLogDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [runtimeLogFilter, setRuntimeLogFilter] = useState<"all" | "errors" | "wechat" | "callbacks">("all");
  const [runtimeLogSearch, setRuntimeLogSearch] = useState("");
  const [runtimeLogMeta, setRuntimeLogMeta] = useState<Pick<RuntimeLogResponse, "totalMatched" | "hasMore" | "sourceTruncated" | "readWindowBytes">>({ totalMatched: 0, hasMore: false, sourceTruncated: false, readWindowBytes: 0 });
  const [dashboardPage, setDashboardPage] = useState(1);
  const [dashboardPageSize, setDashboardPageSize] = useState(5);
  const [sourcePreviewRefreshing, setSourcePreviewRefreshing] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [researchAuxiliaryPanel, setResearchAuxiliaryPanel] = useState<"history" | "refresh" | "correction" | null>(null);

  // 资料卡"打开来源"链接的 URL tooltip：用 fixed + portal 挂到 body，
  // 彻底脱离 Modal 的 overflow 裁剪容器。
  type SourceLinkTipSide = "top" | "bottom" | "left" | "right";
  type SourceLinkTipState = { url: string; x: number; y: number; side: SourceLinkTipSide };
  const [sourceLinkTip, setSourceLinkTip] = useState<SourceLinkTipState | null>(null);
  const sourceLinkTipRef = useRef<HTMLDivElement | null>(null);
  const handleSourceLinkEnter = (event: React.MouseEvent<HTMLAnchorElement>, url: string) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const tipW = 320; const tipH = 36; const gap = 8;
    const vw = window.innerWidth; const vh = window.innerHeight;
    // 优先向右（链接左侧常被标题占据，向右通常空间充足），再向左、向下、向上
    let side: SourceLinkTipSide = "right";
    let x = rect.right + gap;
    let y = rect.top + rect.height / 2 - tipH / 2;
    if (x + tipW > vw - 8) { side = "left"; x = rect.left - gap - tipW; y = rect.top + rect.height / 2 - tipH / 2; }
    if (x < 8) { side = "bottom"; x = rect.left + rect.width / 2 - tipW / 2; y = rect.bottom + gap; }
    if (y + tipH > vh - 8) { side = "top"; x = rect.left + rect.width / 2 - tipW / 2; y = rect.top - gap - tipH; }
    setSourceLinkTip({ url, x: Math.max(8, Math.min(x, vw - tipW - 8)), y: Math.max(8, Math.min(y, vh - tipH - 8)), side });
  };
  const handleSourceLinkLeave = () => setSourceLinkTip(null);

  const loadAccounts = async () => {
    setLoading(true);
    try { setAccounts((await request<{ items: MediaAccount[] }>("/media-accounts")).items); setError(""); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "无法读取账号。"); }
    finally { setLoading(false); }
  };
  const loadProjects = async () => {
    try { setProjects((await request<{ items: ContentProject[] }>("/content-projects")).items); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "无法读取内容项目。"); }
  };
  const refreshSourcePreview = async (): Promise<ContentSourcePreview | undefined> => {
    const source = await request<{ rootPath: string | null; sourceType?: "vitepress" | "plain" }>("/content-source");
    if (!source.rootPath) { setSourcePreview(undefined); return undefined; }
    setSourcePath(source.rootPath);
    setSourceType(source.sourceType ?? "vitepress");
    setLibraryPage(1);
    const preview = await request<ContentSourcePreview>("/content-source/preview");
    setSourcePreview(preview);
    return preview;
  };

  // ── 工作台业务域（拆分自 App.tsx） ──
  const {
    sourceModalOpen,
    setSourceModalOpen,
    sourcePath,
    setSourcePath,
    sourceType,
    setSourceType,
    sourcePreview,
    setSourcePreview,
    sourceCandidatePreview,
    setSourceCandidatePreview,
    libraryPage,
    setLibraryPage,
    publishPendingPage,
    setPublishPendingPage,
    publishCompletedPage,
    setPublishCompletedPage,
    libraryPageSize,
    setLibraryPageSize,
    publishPendingPageSize,
    setPublishPendingPageSize,
    publishCompletedPageSize,
    setPublishCompletedPageSize,
    sourceArticle,
    setSourceArticle,
    articleWorkspacePanel,
    setArticleWorkspacePanel,
    projectModalOpen,
    setProjectModalOpen,
    projectCreationMode,
    setProjectCreationMode,
    projectTopic,
    setProjectTopic,
    projectTitle,
    setProjectTitle,
    projectAccountId,
    setProjectAccountId,
    projectObjective,
    setProjectObjective,
    projectAudience,
    setProjectAudience,
    projectAngle,
    setProjectAngle,
    projectSourceNotes,
    setProjectSourceNotes,
    projectSpecifiedSources,
    setProjectSpecifiedSources,
    projectResearchDepth,
    setProjectResearchDepth,
    briefProject,
    setBriefProject,
    brief,
    setBrief,
    briefRequestVersionRef,
    setBriefRequestVersionRef,
    titleSuggestionAbortRef,
    setTitleSuggestionAbortRef,
    briefTitle,
    setBriefTitle,
    titleSuggestions,
    setTitleSuggestions,
    historicalSeries,
    setHistoricalSeries,
    titleSuggesting,
    setTitleSuggesting,
    outlineProject,
    setOutlineProject,
    outline,
    setOutline,
    outlineHasDraft,
    outlineGenerating,
    setOutlineGenerating,
    outlineGenerationStatus,
    setOutlineGenerationStatus,
    outlineRefinementInstruction,
    setOutlineRefinementInstruction,
    outlineRefinementMode,
    setOutlineRefinementMode,
    outlineRefinementProposal,
    setOutlineRefinementProposal,
    outlineRefinementBaseMarkdown,
    outlineTitleSuggestions,
    setOutlineTitleSuggestions,
    outlineTitleSuggesting,
    outlineRefining,
    outlinePreviousMarkdown,
    outlineAbortRef,
    setOutlineAbortRef,
    outlineEditorMode,
    setOutlineEditorMode,
    outlineModeScrollOffset,
    setOutlineModeScrollOffset,
    outlineMarkdownSourceRef,
    setOutlineMarkdownSourceRef,
    researchProject,
    setResearchProject,
    research,
    setResearch,
    researchDepth,
    setResearchDepth,
    researchGenerating,
    setResearchGenerating,
    researchFollowUp,
    setResearchFollowUp,
    researchSpecifiedSources,
    setResearchSpecifiedSources,
    specifiedSourceNotes,
    setSpecifiedSourceNotes,
    researchFollowingUp,
    setResearchFollowingUp,
    researchTaskId,
    setResearchTaskId,
    researchPaused,
    researchAbortRef,
    setResearchAbortRef,
    researchStatus,
    researchElapsedSeconds,
    researchProgressStalled,
    setResearchStatus,
    researchError,
    setResearchError,
    manualSourceTitle,
    setManualSourceTitle,
    manualSourceUrl,
    setManualSourceUrl,
    manualSourceExcerpt,
    setManualSourceExcerpt,
    manualSourceClaims,
    setManualSourceClaims,
    draftProject,
    setDraftProject,
    draft,
    setDraft,
    draftGenerating,
    setDraftGenerating,
    draftGenerationStatus,
    draftRunId,
    draftRunEvents,
    setDraftGenerationStatus,
    draftAbortRef,
    setDraftAbortRef,
    stopDraftGeneration,
    continueDraftAfterPractice,
    adjustDraftScope,
    reviewProject,
    setReviewProject,
    review,
    setReview,
    zhuqueReport,
    setZhuqueReport,
    zhuqueRunning,
    setZhuqueRunning,
    addAccount,
    saveProfile,
    openSource,
    scanSource,
    connectSource,
    chooseDirectory,
    openProjectCreator,
    closeBrief,
    openSourceArticle,
    saveSourceArticle,
    setArticleArchived,
    createProject,
    deleteProjectDraft,
    openBrief,
    saveBrief,
    suggestBriefTitles,
    changeBrief,
    openResearch,
    toggleResearchSource,
    updateResearchAdoption,
    splitResearchSource,
    mergeResearchSources,
    updateSpecifiedSource,
    continueResearch,
    refreshResearch,
    cancelResearch,
    pauseResearch,
    resumeResearch,
    retryResearchTask,
    archiveResearchTask,
    addManualResearchSource,
    generateOutline,
    openOutline,
    reviewOutline,
    switchOutlineToMarkdown,
    switchOutlineToVisual,
    saveOutline,
    saveOutlineDraft,
    refineOutline,
    suggestOutlineTitles,
    applyOutlineTitle,
    applyOutlineRefinement,
    discardOutlineRefinement,
    undoOutlineRefinement,
    outlineRegenerated,
    regenerateOutline,
    openTitleEdit,
    closeTitleEdit,
    suggestResearchTitle,
    saveTitleEdit,
    titleEditProject,
    titleEditText,
    setTitleEditText,
    titleEditSuggestions,
    titleEditSuggesting,
    openDraft,
    openDraftDirectly,
    saveDraft,
    openReview,
    openZhuque,
    runZhuque,
    saveReview,
    optimizeDraft,
    activeView, setActiveView,
  } = useWorkbench({
    accounts, setAccounts, setProjects, error, setError, saving, setSaving,
    wechatJobs, loadAccounts, loadProjects, refreshSourcePreview,
    platform, setPlatform, displayName, setDisplayName, platformExternalId, setPlatformExternalId,
    editing, setEditing, editingDisplayName, setEditingDisplayName, editingExternalId, setEditingExternalId,
    profile, setProfile
  });

  // ── 渠道业务域（拆分自 App.tsx） ──
  const {
    wechatJobsRefreshing,
    setWechatJobsRefreshing,
    wechatJobsRefreshedAt,
    setWechatJobsRefreshedAt,
    correctingWechatJob,
    setCorrectingWechatJob,
    orphanedWechatJob,
    setOrphanedWechatJob,
    correctedWechatStatus,
    setCorrectedWechatStatus,
    correctedWechatDraftMediaId,
    setCorrectedWechatDraftMediaId,
    wechatStatusReason,
    setWechatStatusReason,
    wechatCorrectionSaving,
    setWechatCorrectionSaving,
    wechatCorrectionError,
    setWechatCorrectionError,
    correctingCsdnJob,
    setCorrectingCsdnJob,
    correctedCsdnStatus,
    setCorrectedCsdnStatus,
    csdnStatusReason,
    setCsdnStatusReason,
    csdnCorrectionSaving,
    setCsdnCorrectionSaving,
    csdnCorrectionError,
    setCsdnCorrectionError,
    csdnDraftSource,
    setCsdnDraftSource,
    csdnDraftAccountId,
    setCsdnDraftAccountId,
    csdnDraftGenerationMode,
    setCsdnDraftGenerationMode,
    csdnDraft,
    setCsdnDraft,
    csdnDraftSaving,
    setCsdnDraftSaving,
    csdnPublishJob,
    setCsdnPublishJob,
    csdnDrafts,
    setCsdnDrafts,
    csdnJobs,
    setCsdnJobs,
    csdnEntryChoices,
    setCsdnEntryChoices,
    cnblogsDrafts,
    setCnblogsDrafts,
    cnblogsJobs,
    setCnblogsJobs,
    cnblogsDraft,
    setCnblogsDraft,
    cnblogsPublishJob,
    setCnblogsPublishJob,
    cnblogsDraftSource,
    setCnblogsDraftSource,
    cnblogsDraftAccountId,
    setCnblogsDraftAccountId,
    cnblogsDraftGenerationMode,
    setCnblogsDraftGenerationMode,
    cnblogsDraftSaving,
    setCnblogsDraftSaving,
    cnblogsEntryChoices,
    setCnblogsEntryChoices,
    correctingCnblogsJob,
    setCorrectingCnblogsJob,
    correctedCnblogsStatus,
    setCorrectedCnblogsStatus,
    cnblogsStatusReason,
    setCnblogsStatusReason,
    cnblogsCorrectionSaving,
    setCnblogsCorrectionSaving,
    cnblogsCorrectionError,
    setCnblogsCorrectionError,
    juejinDrafts,
    setJuejinDrafts,
    juejinJobs,
    setJuejinJobs,
    juejinDraft,
    setJuejinDraft,
    juejinPublishJob,
    setJuejinPublishJob,
    juejinDraftSource,
    setJuejinDraftSource,
    juejinDraftAccountId,
    setJuejinDraftAccountId,
    juejinDraftGenerationMode,
    setJuejinDraftGenerationMode,
    juejinDraftSaving,
    setJuejinDraftSaving,
    juejinEntryChoices,
    setJuejinEntryChoices,
    correctingJuejinJob,
    setCorrectingJuejinJob,
    correctedJuejinStatus,
    setCorrectedJuejinStatus,
    juejinStatusReason,
    setJuejinStatusReason,
    juejinCorrectionSaving,
    setJuejinCorrectionSaving,
    juejinCorrectionError,
    setJuejinCorrectionError,
    cnblogsStatusRef,
    setCnblogsStatusRef,
    juejinStatusRef,
    setJuejinStatusRef,
    fiftyoneCtoDrafts,
    setFiftyoneCtoDrafts,
    fiftyoneCtoJobs,
    setFiftyoneCtoJobs,
    fiftyoneCtoDraft,
    setFiftyoneCtoDraft,
    fiftyoneCtoPublishJob,
    setFiftyoneCtoPublishJob,
    fiftyoneCtoDraftSource,
    setFiftyoneCtoDraftSource,
    fiftyoneCtoDraftAccountId,
    setFiftyoneCtoDraftAccountId,
    fiftyoneCtoDraftGenerationMode,
    setFiftyoneCtoDraftGenerationMode,
    fiftyoneCtoDraftSaving,
    setFiftyoneCtoDraftSaving,
    fiftyoneCtoEntryChoices,
    setFiftyoneCtoEntryChoices,
    correctingFiftyoneCtoJob,
    setCorrectingFiftyoneCtoJob,
    correctedFiftyoneCtoStatus,
    setCorrectedFiftyoneCtoStatus,
    fiftyoneCtoStatusReason,
    setFiftyoneCtoStatusReason,
    fiftyoneCtoCorrectionSaving,
    setFiftyoneCtoCorrectionSaving,
    fiftyoneCtoCorrectionError,
    setFiftyoneCtoCorrectionError,
    fiftyoneCtoStatusRef,
    setFiftyoneCtoStatusRef,
    loadWechatJobs,
    refreshWechatStatus,
    loadCsdnChannelDrafts,
    loadCnblogsChannelDrafts,
    loadJuejinChannelDrafts,
    deleteCnblogsChannelDraft,
    openCnblogsChannelDraft,
    openExistingCnblogsDraft,
    deleteJuejinChannelDraft,
    openJuejinChannelDraft,
    openExistingJuejinDraft,
    deleteCsdnChannelDraft,
    openCsdnChannelDraft,
    openExistingCsdnDraft,
    channelRowsFor,
    isPublished,
    isFullyPublished,
    generateCsdnChannelDraft,
    saveCsdnChannelDraft,
    generateCnblogsChannelDraft,
    saveCnblogsChannelDraft,
    generateJuejinChannelDraft,
    saveJuejinChannelDraft,
    startCsdnBrowserAssist,
    correctCsdnStatus,
    confirmCnblogsPublish,
    correctCnblogsStatus,
    confirmJuejinPublish,
    correctJuejinStatus,
    publishCsdnDraft,
    requestPublishCsdn,
    publishCnblogsDraft,
    requestPublishCnblogs,
    publishJuejinDraft,
    requestPublishJuejin,
    openCnblogsStatusCorrection,
    saveCnblogsStatusCorrection,
    openJuejinStatusCorrection,
    saveJuejinStatusCorrection,
    openCsdnStatusCorrection,
    saveCsdnStatusCorrection,
    openWechatStatusCorrection,
    saveWechatStatusCorrection,
    refreshCsdnPublishJob,
    refreshCnblogsPublishJob,
    refreshJuejinPublishJob,
    refreshJuejinChannelDraft,
    loadFiftyoneCtoChannelDrafts,
    openFiftyoneCtoChannelDraft,
    openExistingFiftyoneCtoDraft,
    deleteFiftyoneCtoChannelDraft,
    generateFiftyoneCtoChannelDraft,
    saveFiftyoneCtoChannelDraft,
    publishFiftyoneCtoDraft,
    requestPublishFiftyoneCto,
    confirmFiftyoneCtoPublish,
    correctFiftyoneCtoStatus,
    openFiftyoneCtoStatusCorrection,
    saveFiftyoneCtoStatusCorrection,
    refreshFiftyoneCtoPublishJob,
  } = useChannelOperations({
    accounts, setAccounts, loadAccounts, loadProjects, refreshSourcePreview,
    saving, setError, setNotice, setActiveView, wechatJobs, setWechatJobs,
    wb: {
      sourceModalOpen,
      setSourceModalOpen,
      sourcePath,
      setSourcePath,
      sourceType,
      setSourceType,
      sourcePreview,
      setSourcePreview,
      sourceCandidatePreview,
      setSourceCandidatePreview,
      libraryPage,
      setLibraryPage,
      publishPendingPage,
      setPublishPendingPage,
      publishCompletedPage,
      setPublishCompletedPage,
      libraryPageSize,
      setLibraryPageSize,
      publishPendingPageSize,
      setPublishPendingPageSize,
      publishCompletedPageSize,
      setPublishCompletedPageSize,
      sourceArticle,
      setSourceArticle,
      articleWorkspacePanel,
      setArticleWorkspacePanel,
      projectModalOpen,
      setProjectModalOpen,
      projectCreationMode,
      setProjectCreationMode,
      projectTopic,
      setProjectTopic,
      projectTitle,
      setProjectTitle,
      projectAccountId,
      setProjectAccountId,
      projectObjective,
      setProjectObjective,
      projectAudience,
      setProjectAudience,
      projectAngle,
      setProjectAngle,
      projectSourceNotes,
      setProjectSourceNotes,
      projectSpecifiedSources,
      setProjectSpecifiedSources,
      projectResearchDepth,
      setProjectResearchDepth,
      briefProject,
      setBriefProject,
      brief,
      setBrief,
      briefRequestVersionRef,
      setBriefRequestVersionRef,
      titleSuggestionAbortRef,
      setTitleSuggestionAbortRef,
      briefTitle,
      setBriefTitle,
      titleSuggestions,
      setTitleSuggestions,
      historicalSeries,
      setHistoricalSeries,
      titleSuggesting,
      setTitleSuggesting,
      outlineProject,
      setOutlineProject,
      outline,
      setOutline,
      outlineHasDraft,
      outlineGenerating,
      setOutlineGenerating,
      outlineGenerationStatus,
      setOutlineGenerationStatus,
      outlineRefinementInstruction,
      setOutlineRefinementInstruction,
      outlineRefinementMode,
      setOutlineRefinementMode,
      outlineRefinementProposal,
      setOutlineRefinementProposal,
      outlineRefinementBaseMarkdown,
      outlineTitleSuggestions,
      setOutlineTitleSuggestions,
      outlineTitleSuggesting,
      outlineRefining,
      outlinePreviousMarkdown,
      outlineAbortRef,
      setOutlineAbortRef,
      outlineEditorMode,
      setOutlineEditorMode,
      outlineModeScrollOffset,
      setOutlineModeScrollOffset,
      outlineMarkdownSourceRef,
      setOutlineMarkdownSourceRef,
      researchProject,
      setResearchProject,
      research,
      setResearch,
      researchDepth,
      setResearchDepth,
      researchGenerating,
      setResearchGenerating,
      researchFollowUp,
      setResearchFollowUp,
      researchSpecifiedSources,
      setResearchSpecifiedSources,
      specifiedSourceNotes,
      setSpecifiedSourceNotes,
      researchFollowingUp,
      setResearchFollowingUp,
      researchTaskId,
      setResearchTaskId,
      researchPaused,
      researchAbortRef,
      setResearchAbortRef,
      researchStatus,
      researchElapsedSeconds,
      researchProgressStalled,
      setResearchStatus,
      researchError,
      setResearchError,
      manualSourceTitle,
      setManualSourceTitle,
      manualSourceUrl,
      setManualSourceUrl,
      manualSourceExcerpt,
      setManualSourceExcerpt,
      manualSourceClaims,
      setManualSourceClaims,
      pauseResearch,
      resumeResearch,
      retryResearchTask,
      archiveResearchTask,
      draftProject,
      setDraftProject,
      draft,
      setDraft,
      draftGenerating,
      setDraftGenerating,
      draftGenerationStatus,
      draftRunId,
      draftRunEvents,
      setDraftGenerationStatus,
      draftAbortRef,
      setDraftAbortRef,
      stopDraftGeneration,
      continueDraftAfterPractice,
      adjustDraftScope,
      reviewProject,
      setReviewProject,
      review,
      setReview,
      zhuqueReport,
      setZhuqueReport,
      zhuqueRunning,
      setZhuqueRunning,
      addAccount,
      saveProfile,
      openSource,
      scanSource,
      connectSource,
      chooseDirectory,
      openProjectCreator,
      closeBrief,
      openSourceArticle,
    saveSourceArticle,
    setArticleArchived,
    createProject,
      deleteProjectDraft,
      openBrief,
      saveBrief,
      suggestBriefTitles,
      changeBrief,
       openResearch,
       toggleResearchSource,
       updateResearchAdoption,
       splitResearchSource,
       mergeResearchSources,
       updateSpecifiedSource,
       continueResearch,
       refreshResearch,
       cancelResearch,
       addManualResearchSource,
      generateOutline,
      openOutline,
      reviewOutline,
      switchOutlineToMarkdown,
      switchOutlineToVisual,
      saveOutline,
      saveOutlineDraft,
      refineOutline,
      suggestOutlineTitles,
      applyOutlineTitle,
      applyOutlineRefinement,
      discardOutlineRefinement,
      undoOutlineRefinement,
      outlineRegenerated,
      regenerateOutline,
      openTitleEdit,
      closeTitleEdit,
      suggestResearchTitle,
      saveTitleEdit,
      titleEditProject,
      titleEditText,
      setTitleEditText,
      titleEditSuggestions,
      titleEditSuggesting,
      openDraft,
      openDraftDirectly,
      saveDraft,
      openReview,
      openZhuque,
      runZhuque,
      saveReview,
      optimizeDraft,
      activeView,
      setActiveView,
    }
  });

  useEffect(() => {
    const previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = researchProject ? "hidden" : "";
    if (!researchProject) setResearchAuxiliaryPanel(null);
    return () => {
      document.body.style.overflow = previousBodyOverflow;
    };
  }, [researchProject]);

  // ── 账号与连接管理域（拆分自 App.tsx） ──
  const {
    wechatAccount,
    setWechatAccount,
    wechatAppId,
    setWechatAppId,
    wechatAppSecret,
    setWechatAppSecret,
    wechatCallbackToken,
    setWechatCallbackToken,
    wechatCredentialStatus,
    setWechatCredentialStatus,
    wechatTestResult,
    setWechatTestResult,
    wechatTestError,
    setWechatTestError,
    cnblogsCredentialAccount,
    setCnblogsCredentialAccount,
    cnblogsCredentialUsername,
    setCnblogsCredentialUsername,
    cnblogsCredentialApiKey,
    setCnblogsCredentialApiKey,
    cnblogsCredentialBlogUrl,
    setCnblogsCredentialBlogUrl,
    cnblogsCredentialApiKeyConfigured,
    setCnblogsCredentialApiKeyConfigured,
    cnblogsCredentialSaving,
    setCnblogsCredentialSaving,
    cnblogsCredentialError,
    setCnblogsCredentialError,
    juejinCredentialAccount,
    setJuejinCredentialAccount,
    juejinCredentialCookie,
    setJuejinCredentialCookie,
    juejinCredentialAid,
    setJuejinCredentialAid,
    juejinCredentialUuid,
    setJuejinCredentialUuid,
    juejinCredentialCookieConfigured,
    setJuejinCredentialCookieConfigured,
    juejinCredentialAidConfigured,
    setJuejinCredentialAidConfigured,
    juejinCredentialUuidConfigured,
    setJuejinCredentialUuidConfigured,
    juejinCredentialSaving,
    setJuejinCredentialSaving,
    juejinCredentialError,
    setJuejinCredentialError,
    juejinGrabRunning,
    setJuejinGrabRunning,
    juejinGrabStatus,
    setJuejinGrabStatus,
    openProfile,
    changeProfile,
    saveWechatConnection,
    openWechatConnection,
    openCnblogsConnection,
    saveCnblogsCredentials,
    openCnblogsCredentialEntry,
    openJuejinConnection,
    saveJuejinCredentials,
    startJuejinCookieGrab,
    openJuejinCredentialEntry,
    fiftyoneCtoCredentialAccount,
    setFiftyoneCtoCredentialAccount,
    fiftyoneCtoCredentialCookie,
    setFiftyoneCtoCredentialCookie,
    fiftyoneCtoCredentialCookieConfigured,
    setFiftyoneCtoCredentialCookieConfigured,
    fiftyoneCtoCredentialSaving,
    setFiftyoneCtoCredentialSaving,
    fiftyoneCtoCredentialError,
    setFiftyoneCtoCredentialError,
    fiftyoneCtoGrabRunning,
    setFiftyoneCtoGrabRunning,
    fiftyoneCtoGrabStatus,
    setFiftyoneCtoGrabStatus,
    openFiftyoneCtoConnection,
    saveFiftyoneCtoCredentials,
    startFiftyoneCtoCookieGrab,
    openFiftyoneCtoCredentialEntry,
    deleteAccount,
  } = useAccountsConnections({
    accounts, loadAccounts, setError, setSaving, setActiveView,
    platform, setPlatform, displayName, setDisplayName, platformExternalId, setPlatformExternalId,
    editing, setEditing, editingDisplayName, setEditingDisplayName, editingExternalId, setEditingExternalId,
    profile, setProfile
  });

  // 合并「审核并冻结」+「创建发布任务」为一步：自动保存未存修改 → 冻结（内容快照锁定）→ 建任务。
  // 已处于 approved（冻结）态时仅建任务。冻结不可逆，故从草稿态进入前需在 UI 弹确认框。
  async function loadSkillsAndConnections() {
    try {
      const [skillResult, connectionResult, searchSettingsResult, imageReviewSettingsResult] = await Promise.all([
        request<{ items: ManagedSkill[] }>("/skills"),
        request<{ items: ModelConnection[] }>("/model-connections"),
        request<WebSearchSettings>("/web-search/settings"),
        request<ImageReviewSettings>("/image-review/settings")
      ]);
      setSkills(skillResult.items);
      setModelConnections(connectionResult.items);
      setWebSearchSettings(searchSettingsResult);
      setImageReviewSettings(imageReviewSettingsResult);
      setResearchProxyUrl(searchSettingsResult.researchProxyUrl ?? "");
      const coverSkill = skillResult.items.find((skill) => skill.id === "cover-generation");
      const coverProvider = coverSkill?.provider;
      if (coverProvider === "modelscope" || coverProvider === "agnes") setCoverProvider(coverProvider as "modelscope" | "agnes");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法读取技能和模型连接。");
    }
  }

  // ── 技能/模型连接/Tavily/代理设置域（拆分自 App.tsx） ──
  const {
    skills,
    setSkills,
    batchModelByGroup,
    setBatchModelByGroup,
    batchSaving,
    setBatchSaving,
    selectedSkillIds,
    setSelectedSkillIds,
    modelConnections,
    setModelConnections,
    imageReviewSettings,
    setImageReviewSettings,
    imageReviewSaving,
    saveImageReviewSettings,
    webSearchSettings,
    setWebSearchSettings,
    editingSkill,
    setEditingSkill,
    editingSkillFile,
    setEditingSkillFile,
    savedSkillFileContent,
    setSavedSkillFileContent,
    editingConnection,
    setEditingConnection,
    connectionCredential,
    setConnectionCredential,
    connectionCreating,
    setConnectionCreating,
    tavilyModalOpen,
    setTavilyModalOpen,
    tavilyApiKey,
    setTavilyApiKey,
    tavilySaving,
    setTavilySaving,
    tavilyTesting,
    setTavilyTesting,
    tavilyError,
    setTavilyError,
    tavilyTestResult,
    setTavilyTestResult,
    researchProxyUrl,
    setResearchProxyUrl,
    researchProxyInput,
    setResearchProxyInput,
    researchProxySaving,
    setResearchProxySaving,
    researchProxyError,
    setResearchProxyError,
    researchProxyModalOpen,
    setResearchProxyModalOpen,
    openSkillEditor,
    chooseSkillFile,
    closeSkillEditor,
    saveSkill,
    toggleGroupSelection,
    applyBatchModel,
    saveModelConnection,
    openCreateConnection,
    closeConnectionModal,
    deleteModelConnection,
    openTavilySettings,
    testTavilyConnection,
    saveTavilySettings,
    clearTavilySettings,
    openResearchProxySettings,
    saveResearchProxySettings,
    clearResearchProxySettings,
  } = useSkillsSettings({
    loadSkillsAndConnections, setError, setSaving
  });

  const {
    publishProject,
    setPublishProject,
    publishSource,
    setPublishSource,
    publishAccountId,
    setPublishAccountId,
    publishAuthor,
    setPublishAuthor,
    publishDigest,
    setPublishDigest,
    publishNeedOpenComment,
    setPublishNeedOpenComment,
    publishOnlyFansCanComment,
    setPublishOnlyFansCanComment,
    publishDeclareOriginal,
    setPublishDeclareOriginal,
    publishEnableReward,
    setPublishEnableReward,
    publishIsAiGenerated,
    publishCollectionName,
    setPublishCollectionName,
    publishThumbMediaId,
    setPublishThumbMediaId,
    publishCoverSource,
    setPublishCoverSource,
    publishCoverPreview,
    setPublishCoverPreview,
    publishCoverLabel,
    setPublishCoverLabel,
    wechatMaterials,
    setWechatMaterials,
    modelScopePrompt,
    setModelScopePrompt,
    coverGenerating,
    setCoverGenerating,
    coverProvider,
    setCoverProvider,
    publishCropImage,
    setPublishCropImage,
    publishCheckMarkdown,
    setPublishCheckMarkdown,
    publishAiCheckResult,
    setPublishAiCheckResult,
    publishZhuqueReport,
    setPublishZhuqueReport,
    publishAiCheckTool,
    setPublishAiCheckTool,
    publishAiOverrideReason,
    setPublishAiOverrideReason,
    publishAiOverrideReasonDirtyRef,
    setPublishAiOverrideReasonDirtyRef,
    publishAiCheckRunning,
    setPublishAiCheckRunning,
    publishDetector,
    setPublishDetector,
    resetPublishCover,
    openPublishPreparation,
    openSourcePublishPreparation,
    runPublishZhuque,
    runPublishContentAny,
    chooseLocalCover,
    saveCroppedPublishCover,
    loadWechatMaterials,
    chooseWechatMaterial,
    generateCover,
    prepareSourcePublish,
    prepareProjectPublish,
    createWechatDraft,
    returnToPublishSettings,
    openWechatDraftBox,
    startWechatBrowserAssist,
    submitWechatJob,
    retryWechatJob,
    deleteWechatJob,

  } = useWechatPublish({
    accounts, projects, settings, skills, modelConnections,
    loadProjects, loadSkillsAndConnections, setError, setSaving, setActiveView,
    setSourceArticle, setDraftProject, setDraft, setArticleWorkspacePanel,
    openDraft, openSourceArticle, loadWechatJobs, orphanedWechatJob, setOrphanedWechatJob
  });

  const loadRuntimeLogs = async () => {
    setRuntimeLogsLoading(true);
    try {
      const result = await request<RuntimeLogResponse>(`/runtime-logs?limit=300&date=${encodeURIComponent(logDate)}&scope=${runtimeLogFilter}&search=${encodeURIComponent(runtimeLogSearch.trim())}`);
      setRuntimeLogs(result.items);
      setRuntimeLogPath(result.filePath);
      setRuntimeLogMeta({ totalMatched: result.totalMatched, hasMore: result.hasMore, sourceTruncated: result.sourceTruncated, readWindowBytes: result.readWindowBytes });
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法读取运行日志。");
    } finally {
      setRuntimeLogsLoading(false);
    }
  };
  useEffect(() => {
    void loadAccounts();
    void loadProjects();
    void loadWechatJobs();
    void loadCsdnChannelDrafts();
    void loadCnblogsChannelDrafts();
    void loadJuejinChannelDrafts();
    void loadFiftyoneCtoChannelDrafts();
    void (async () => {
      try {
        const source = await request<{ rootPath: string | null }>("/content-source");
        if (source.rootPath) {
          setSourcePath(source.rootPath);
          setSourcePreview(await request<ContentSourcePreview>("/content-source/preview"));
        }
      } catch {
        // The article library is optional during first-run setup.
      }
    })();
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 5000);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (activeView === "publish" || activeView === "dashboard" || activeView === "library") {
      void loadWechatJobs();
      void loadCsdnChannelDrafts();
      void loadCnblogsChannelDrafts();
      void loadJuejinChannelDrafts();
      void loadFiftyoneCtoChannelDrafts();
    }
    if (activeView === "publish" || activeView === "library") void refreshSourcePreview().catch(() => undefined);
  }, [activeView]);
  useEffect(() => { if (activeView === "skills") void loadSkillsAndConnections(); }, [activeView]);
  useEffect(() => {
    if (activeView !== "skills") return;
    void request<{ directory: string; enabled: boolean }>("/app/audit-log")
      .then((result) => setAuditDir(result.directory))
      .catch(() => setAuditDir(""));
  }, [activeView]);
  useEffect(() => { if (activeView === "logs") void loadRuntimeLogs(); }, [activeView, logDate, runtimeLogFilter]);
  // CSDN 任务进行中时轮询最新状态，让右栏发布面板实时反映登录/填充/待确认进度。
  useEffect(() => {
    if (!csdnPublishJob) return;
    const active = ["queued", "needs_login", "filling", "needs_user", "ready_for_final_confirmation", "submitting", "failed_before_submit", "needs_manual_reconciliation"].includes(csdnPublishJob.status);
    if (!active) return;
    const timer = setInterval(() => void refreshCsdnPublishJob(), 3000);
    return () => clearInterval(timer);
  }, [csdnPublishJob?.id, csdnPublishJob?.status]);
  // 博客园任务进行中时轮询最新状态：draft_creating → draft_created → confirming → published。
  useEffect(() => {
    if (!cnblogsPublishJob) return;
    const active = ["queued", "draft_creating", "confirming", "needs_credentials", "needs_manual_reconciliation"].includes(cnblogsPublishJob.status);
    if (!active) return;
    const timer = setInterval(() => void refreshCnblogsPublishJob(), 3000);
    return () => clearInterval(timer);
  }, [cnblogsPublishJob?.id, cnblogsPublishJob?.status]);
  // 掘金任务进行中时轮询最新状态：draft_creating → draft_created → confirming → published。
  useEffect(() => {
    if (!juejinPublishJob) return;
    const active = ["queued", "draft_creating", "confirming", "needs_credentials", "needs_manual_reconciliation"].includes(juejinPublishJob.status);
    if (!active) return;
    const timer = setInterval(() => void refreshJuejinPublishJob(), 3000);
    return () => clearInterval(timer);
  }, [juejinPublishJob?.id, juejinPublishJob?.status]);

  // 编辑态（尚无发布任务）下轮询掘金稿的 AI 推荐结果：后台 AI 推荐约 20~98s 后落库，
  // 落库后由 refreshJuejinChannelDraft 回填 suggested_*，编辑页自动采用，替代初始的
  // 确定性兜底推断。AI 落库或达到轮询上限（约 120s）后停止。
  useEffect(() => {
    if (!juejinDraft || juejinPublishJob) return;
    let attempts = 0;
    const timer = setInterval(async () => {
      attempts += 1;
      const changed = await refreshJuejinChannelDraft();
      if (changed || attempts >= 40) clearInterval(timer);
    }, 3000);
    return () => clearInterval(timer);
  }, [juejinDraft?.id, juejinPublishJob]);

  // 51CTO 任务创建后先持久化为 queued，再由主进程异步完成单阶段发布。
  useEffect(() => {
    if (!fiftyoneCtoPublishJob) return;
    const active = ["queued", "draft_creating", "confirming", "needs_credentials", "needs_manual_reconciliation"].includes(fiftyoneCtoPublishJob.status);
    if (!active) return;
    const timer = setInterval(() => void refreshFiftyoneCtoPublishJob(), 3000);
    return () => clearInterval(timer);
  }, [fiftyoneCtoPublishJob?.id, fiftyoneCtoPublishJob?.status]);

  useEffect(() => {
    if (outlineEditorMode !== "markdown") return;
    requestAnimationFrame(() => {
      const textarea = outlineMarkdownSourceRef.current;
      const canvas = textarea?.closest<HTMLElement>(".editor-canvas");
      if (canvas) canvas.scrollTop = 0;
    });
  }, [outlineEditorMode]);

  if (reviewProject) {
    return <QualityWorkspace
      title={reviewProject.topic}
      review={review}
      zhuqueReport={zhuqueReport}
      error={error}
      saving={saving}
      detecting={zhuqueRunning}
      onChange={(next) => setReview(next)}
      onBack={() => { setReviewProject(undefined); setReview(undefined); setZhuqueReport(undefined); setError(""); }}
      onAutoDetect={() => void runZhuque()}
      onOpenZhuque={() => void openZhuque()}
      onOptimize={() => void optimizeDraft()}
      onContinueEditing={() => void saveReview("needs_revision")}
      onReady={() => void saveReview("approved")}
    />;
  }

  if (csdnDraft) {
    const csdnAccount = accounts.find((account) => account.id === csdnDraft.accountId);
    return <CsdnDraftWorkspace
      draft={csdnDraft}
      accountDisplay={csdnAccount ? `${csdnAccount.displayName}` : "CSDN 账号"}
      saving={csdnDraftSaving}
      job={csdnPublishJob}
      error={error}
      onClearError={() => setError("")}
      onChange={(patch) => setCsdnDraft((current) => current ? { ...current, ...patch, generationReview: current.generationReview ? { ...current.generationReview, stale: true } : undefined } : current)}
      onSave={() => void saveCsdnChannelDraft()}
      onPublish={() => requestPublishCsdn()}
      onStartBrowserAssist={(jobId, confirmAfterManual) => void startCsdnBrowserAssist(jobId, confirmAfterManual)}
      onDelete={() => void deleteCsdnChannelDraft(csdnDraft.id)}
      onBack={() => { setCsdnDraftSource(undefined); setCsdnDraft(undefined); setCsdnPublishJob(undefined); }}
    />;
  }

  if (cnblogsDraft) {
    const cnblogsAccount = accounts.find((account) => account.id === cnblogsDraft.accountId);
    return <CnblogsDraftWorkspace
      draft={cnblogsDraft}
      accountDisplay={cnblogsAccount ? `${cnblogsAccount.displayName}` : "博客园账号"}
      saving={cnblogsDraftSaving}
      job={cnblogsPublishJob}
      error={error}
      onClearError={() => setError("")}
      onChange={(patch) => setCnblogsDraft((current) => current ? { ...current, ...patch, generationReview: current.generationReview ? { ...current.generationReview, stale: true } : undefined } : current)}
      onSave={() => void saveCnblogsChannelDraft()}
      onPublish={(options) => requestPublishCnblogs(options)}
      onConfirmPublish={(jobId) => void confirmCnblogsPublish(jobId)}
      onCorrectStatus={(jobId, status, reason) => void correctCnblogsStatus(jobId, status, reason)}
      onGoToCredentials={() => {
        const accountId = cnblogsDraft.accountId;
        setCnblogsDraft(undefined);
        setCnblogsPublishJob(undefined);
        setCnblogsDraftSource(undefined);
        setCnblogsEntryChoices(null);
        void openCnblogsCredentialEntry(accountId);
      }}
      onDelete={() => cnblogsDraft && void deleteCnblogsChannelDraft(cnblogsDraft.id)}
      onBack={() => { setCnblogsDraft(undefined); setCnblogsPublishJob(undefined); setCnblogsDraftSource(undefined); setCnblogsEntryChoices(null); }}
      savedCategories={cnblogsAccount?.cnblogsCategories}
      savedTags={cnblogsAccount?.cnblogsTags}
    />;
  }

  if (juejinDraft) {
    const juejinAccount = accounts.find((account) => account.id === juejinDraft.accountId);
    return <JuejinDraftWorkspace
      draft={juejinDraft}
      accountDisplay={juejinAccount ? `${juejinAccount.displayName}` : "掘金账号"}
      saving={juejinDraftSaving}
      job={juejinPublishJob}
      error={error}
      onClearError={() => setError("")}
      onChange={(patch) => setJuejinDraft((current) => current ? { ...current, ...patch, generationReview: current.generationReview ? { ...current.generationReview, stale: true } : undefined } : current)}
      onSave={() => void saveJuejinChannelDraft()}
      onPublish={(options) => requestPublishJuejin(options)}
      onConfirmPublish={(jobId) => void confirmJuejinPublish(jobId)}
      onCorrectStatus={(jobId, status, reason) => void correctJuejinStatus(jobId, status, reason)}
      onGoToCredentials={() => {
        const accountId = juejinDraft.accountId;
        setJuejinDraft(undefined);
        setJuejinPublishJob(undefined);
        setJuejinDraftSource(undefined);
        setJuejinEntryChoices(null);
        void openJuejinCredentialEntry(accountId);
      }}
      onDelete={() => juejinDraft && void deleteJuejinChannelDraft(juejinDraft.id)}
      onBack={() => { setJuejinDraft(undefined); setJuejinPublishJob(undefined); setJuejinDraftSource(undefined); setJuejinEntryChoices(null); }}
    />;
  }

  if (fiftyoneCtoDraft) {
    const fiftyoneCtoAccount = accounts.find((account) => account.id === fiftyoneCtoDraft.accountId);
    return <FiftyoneCtoDraftWorkspace
      draft={fiftyoneCtoDraft}
      accountDisplay={fiftyoneCtoAccount ? `${fiftyoneCtoAccount.displayName}` : "51CTO 账号"}
      saving={fiftyoneCtoDraftSaving}
      job={fiftyoneCtoPublishJob}
      error={error}
      onClearError={() => setError("")}
      onChange={(patch) => setFiftyoneCtoDraft((current) => current ? { ...current, ...patch, generationReview: current.generationReview ? { ...current.generationReview, stale: true } : undefined } : current)}
      onSave={() => void saveFiftyoneCtoChannelDraft()}
      onPublish={(options, republishFromJobId) => requestPublishFiftyoneCto(options, republishFromJobId)}
      onConfirmPublish={(jobId) => void confirmFiftyoneCtoPublish(jobId)}
      onCorrectStatus={(jobId, status, reason) => void correctFiftyoneCtoStatus(jobId, status, reason)}
      onGoToCredentials={() => {
        const accountId = fiftyoneCtoDraft.accountId;
        setFiftyoneCtoDraft(undefined);
        setFiftyoneCtoPublishJob(undefined);
        setFiftyoneCtoDraftSource(undefined);
        setFiftyoneCtoEntryChoices(null);
        void openFiftyoneCtoCredentialEntry(accountId);
      }}
      onDelete={() => fiftyoneCtoDraft && void deleteFiftyoneCtoChannelDraft(fiftyoneCtoDraft.id)}
      onBack={() => { setFiftyoneCtoDraft(undefined); setFiftyoneCtoPublishJob(undefined); setFiftyoneCtoDraftSource(undefined); setFiftyoneCtoEntryChoices(null); }}
      fiftyoneCtoPidOptions={fiftyoneCtoAccount?.fiftyoneCtoPidOptions}
      fiftyoneCtoCateOptions={fiftyoneCtoAccount?.fiftyoneCtoCateOptions}
      fiftyoneCtoCateOptionsByPid={fiftyoneCtoAccount?.fiftyoneCtoCateOptionsByPid}
      onLoadCategories={async (accountId) => {
        if (!window.contentFerry) throw new Error("本地桥接未就绪，请重启文渡后重试。");
        const result = await window.contentFerry.readFiftyoneCtoCategories(accountId);
        void loadAccounts();
        return result;
      }}
    />;
  }

  // 非微信平台（CSDN / 博客园 / 掘金 / 51CTO）的发布在渠道稿中进行：文章设置里
  // 选了这些平台后，交接给对应渠道稿，避免在这里维护第二份平台专属参数。
  //
  // 交接前必须先退出当前工作台：下面 `if (sourceArticle)` / `if (draftProject)` 都是
  // early return，而渠道稿的「生成 / 选择已存在稿」弹窗渲染在它们之后。不先清掉这些
  // 状态，调用 openXxxChannelDraft 只会设置渠道稿状态，界面仍停在文章设置页——用户要
  // 手动点「返回归档库」才看得到弹窗。
  const enterChannelDraftFor = (relativePath: string) => (platform: AccountPlatform) => {
    setSourceArticle(undefined);
    draftAbortRef.current?.abort();
    setDraftProject(undefined);
    setDraft(undefined);
    setDraftGenerationStatus("");
    switch (platform) {
      case "csdn": void openCsdnChannelDraft(relativePath); break;
      case "cnblogs": void openCnblogsChannelDraft(relativePath); break;
      case "juejin": void openJuejinChannelDraft(relativePath); break;
      case "51cto": void openFiftyoneCtoChannelDraft(relativePath); break;
      default: break;
    }
  };

  if (sourceArticle) {
    return <ArticleWorkspace
      title={sourceArticle.title ?? sourceArticle.relativePath}
      subtitle={`VitePress 文章 · ${sourceArticle.relativePath}`}
      markdown={sourceArticle.markdown}
      assetContextId={sourceAssetContextId(sourceArticle.relativePath)}
      sourceArticlePath={sourceArticle.relativePath}
      projectId={projects.find((project) => project.sourceRelativePath === sourceArticle.relativePath)?.id}
      accounts={accounts}
      initialRightPanel={articleWorkspacePanel}
      backLabel={activeView === "library" ? "返回归档库" : activeView === "publish" ? "返回发布记录" : "返回工作台"}
      saving={saving}
      onChange={(markdown) => setSourceArticle((current) => current ? { ...current, markdown } : current)}
      onBack={() => setSourceArticle(undefined)}
      onSave={saveSourceArticle}
      onPublish={() => void prepareSourcePublish(sourceArticle)}
      onEnterChannel={async (platform) => {
        const result = await saveSourceArticle();
        if (!result.success) return;
        enterChannelDraftFor(sourceArticle.relativePath)(platform);
      }}
    />;
  }

  if (draftProject) {
    if (!draft) return <WorkspaceLoading title={draftProject.topic} onBack={() => setDraftProject(undefined)} message={saving ? "AI 正在按照已确认提纲起草正文…" : "正在打开正文…"} />;
    return <ArticleWorkspace
      title={markdownTitle(draft.markdown) || draftProject.topic}
      subtitle="文渡创作项目 · 正文草稿"
      markdown={draft.markdown}
      assetContextId={draftProject.id}
      sourceArticlePath={draftProject.sourceRelativePath ?? draft.sourceRelativePath ?? undefined}
      projectId={draftProject.id}
      accounts={accounts}
      initialRightPanel={articleWorkspacePanel}
      backLabel="返回工作台"
      saving={saving}
      generating={draftGenerating}
      generationStatus={draftGenerationStatus}
      draftRunId={draftRunId}
      draftRunEvents={draftRunEvents}
      generationReview={draft.generationReview}
      draftStyleSelectionNote={draft.styleSelectionNote}
      draftImageCuration={draft.imageCuration}
      recoveredCandidate={draft.recoveredCandidate}
      recoveryOutlineChanged={draft.recoveryOutlineChanged}
      recoveryArticleChanged={draft.recoveryArticleChanged}
      onStopGeneration={() => void stopDraftGeneration()}
      onContinueDraftAfterPractice={continueDraftAfterPractice}
      onResumeRecoveredCandidate={continueDraftAfterPractice}
      onAdjustDraftScope={adjustDraftScope}
      onChange={(markdown) => setDraft((current) => current ? { ...current, markdown, generationReview: current.generationReview ? { ...current.generationReview, stale: true } : undefined } : current)}
      onBack={() => { draftAbortRef.current?.abort(); setDraftProject(undefined); setDraft(undefined); setDraftGenerationStatus(""); }}
      onSave={saveDraft}
      onPublish={() => void prepareProjectPublish(draftProject, draft)}
      onEnterChannel={(platform) => {
        const relativePath = draftProject.sourceRelativePath ?? draft.sourceRelativePath;
        if (!relativePath) {
          setError("这篇文章还没有写入文章库，暂时无法生成渠道稿。请先保存一次正文再重试。");
          return;
        }
        enterChannelDraftFor(relativePath)(platform);
      }}
    />;
  }

  const selectedPublishAccount = accounts.find((account) => account.id === publishAccountId);
  const publishAccountReady = selectedPublishAccount?.platform === "wechat_official";
  const pageTitle = getPageTitle(activeView, projects.length);
  const filteredRuntimeLogs = runtimeLogs;
  // 待处理 = 未归档：终态（已发布/已取消）和「已人工核实为失败」的任务不再出现。
  const pendingWechatJobs = wechatJobs.filter((job) => !isSettledPublishStatus(job));
  const completedWechatJobs = wechatJobs.filter(isSettledPublishStatus);
  const activeCsdnJobs = csdnJobs.filter((job) => !isSettledPublishStatus(job));
  const completedCsdnJobs = csdnJobs.filter(isSettledPublishStatus);
  const activeCnblogsJobs = cnblogsJobs.filter((job) => !isSettledPublishStatus(job));
  const completedCnblogsJobs = cnblogsJobs.filter(isSettledPublishStatus);
  const activeJuejinJobs = juejinJobs.filter((job) => !isSettledPublishStatus(job));
  const completedJuejinJobs = juejinJobs.filter(isSettledPublishStatus);
  const activeFiftyoneCtoJobs = fiftyoneCtoJobs.filter((job) => !isSettledPublishStatus(job));
  const completedFiftyoneCtoJobs = fiftyoneCtoJobs.filter(isSettledPublishStatus);
  // 待处理（置顶）：微信进行中 + CSDN 进行中 + 博客园进行中 + 掘金进行中，按时间倒序。
  const pendingEntries: PublishEntry[] = [
    ...pendingWechatJobs.map((job) => ({ kind: "wechat" as const, job })),
    ...activeCsdnJobs.map((job) => ({ kind: "csdn" as const, job })),
    ...activeCnblogsJobs.map((job) => ({ kind: "cnblogs" as const, job })),
    ...activeJuejinJobs.map((job) => ({ kind: "juejin" as const, job })),
    ...activeFiftyoneCtoJobs.map((job) => ({ kind: "51cto" as const, job })),
  ].sort(byUpdatedAtDesc);
  // 发布记录（置底）：微信 + CSDN + 博客园 + 掘金 已完成，按时间倒序，四类任务交错排列。
  const completedEntries: PublishEntry[] = [
    ...completedWechatJobs.map((job) => ({ kind: "wechat" as const, job })),
    ...completedCsdnJobs.map((job) => ({ kind: "csdn" as const, job })),
    ...completedCnblogsJobs.map((job) => ({ kind: "cnblogs" as const, job })),
    ...completedJuejinJobs.map((job) => ({ kind: "juejin" as const, job })),
    ...completedFiftyoneCtoJobs.map((job) => ({ kind: "51cto" as const, job })),
  ].sort(byUpdatedAtDesc);
  // 从归档库进入的创作档案一律只读。批量归档不要求全平台发布完成，部分归档文章
  // 并没有微信已发布记录，仅靠 bestWechatJob 判定会让这些文章仍然可编辑。
  const archiveReadOnly = activeView === "library";
  const researchReadOnly = archiveReadOnly || (researchProject ? bestWechatJob(wechatJobs, (item) => item.projectId === researchProject.id || item.sourceRelativePath === researchProject.sourceRelativePath || item.title === researchProject.topic)?.status === "published" : false);
  const researchFailureKind = researchError ? classifyResearchFailure(researchError) : undefined;
  const returnToBriefFromResearch = () => {
    const project = researchProject;
    setResearchProject(undefined);
    setResearch(undefined);
    setResearchError("");
    if (project) void openBrief(project);
  };
  const outlineReadOnly = archiveReadOnly || (outlineProject ? bestWechatJob(wechatJobs, (item) => item.projectId === outlineProject.id || item.sourceRelativePath === outlineProject.sourceRelativePath || item.title === outlineProject.topic)?.status === "published" : false);
  const outlineReviewBlocked = Boolean(outline?.generationReview && outline.generationReview.status !== "passed");
  const briefReadOnly = archiveReadOnly || (briefProject ? bestWechatJob(wechatJobs, (item) => item.projectId === briefProject.id || item.sourceRelativePath === briefProject.sourceRelativePath || item.title === briefProject.topic)?.status === "published" : false);

  // 分页通用配置：每页条数选项；切换条数时页码重置到第 1 页。
  const PAGE_SIZE_OPTIONS = [5, 10, 20, 50];
  // 归档库 = 已归档集合（front matter archived: true）。
  const archivedLibraryItems = sourcePreview
    ? sourcePreview.items.filter((item) => item.archived).sort((left, right) => {
        const rightTime = right.createdAt ? Date.parse(right.createdAt) : 0;
        const leftTime = left.createdAt ? Date.parse(left.createdAt) : 0;
        return rightTime - leftTime;
      })
    : [];
  // 工作台 = 未归档集合：本应用 project + 外部直写 VitePress 文章；均按创建时间倒序。
  const dashboardItems = [
    ...projects
      .filter((project) => !sourcePreview?.items.find((item) => item.relativePath === project.sourceRelativePath)?.archived)
      .map((project) => ({ kind: "project" as const, id: project.id, title: project.topic, createdAt: project.createdAt, relativePath: project.sourceRelativePath, project })),
    ...(sourcePreview?.items ?? [])
      .filter((item) => !item.archived && !projects.some((project) => project.sourceRelativePath === item.relativePath))
      .map((item) => ({ kind: "external" as const, id: item.relativePath, title: item.title ?? "未命名文章", createdAt: item.createdAt ?? new Date().toISOString(), relativePath: item.relativePath }))
  ].sort((left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime());
  // 工作台分页：默认每页 5 条；条目数变化时自动收敛页码。
  const dashboardTotalPages = dashboardItems.length > 0 ? Math.max(1, Math.ceil(dashboardItems.length / dashboardPageSize)) : 1;
  const dashboardSafePage = Math.min(dashboardPage, dashboardTotalPages);
  const dashboardPageItems = dashboardItems.slice((dashboardSafePage - 1) * dashboardPageSize, dashboardSafePage * dashboardPageSize);
  // 归档库分页：默认每页 5 条；扫描结果变化时自动收敛页码。
  const libraryTotalPages = archivedLibraryItems.length > 0 ? Math.max(1, Math.ceil(archivedLibraryItems.length / libraryPageSize)) : 1;
  const librarySafePage = Math.min(libraryPage, libraryTotalPages);
  const libraryPageItems = archivedLibraryItems.slice((librarySafePage - 1) * libraryPageSize, librarySafePage * libraryPageSize);

  // 发布中心分页：待处理与发布记录各一页，默认每页 5 条，页码超出时自动收敛。
  const pendingTotalPages = Math.max(1, Math.ceil(pendingEntries.length / publishPendingPageSize));
  const pendingSafePage = Math.min(publishPendingPage, pendingTotalPages);
  const pendingPageItems = pendingEntries.slice((pendingSafePage - 1) * publishPendingPageSize, pendingSafePage * publishPendingPageSize);
  const completedTotalPages = Math.max(1, Math.ceil(completedEntries.length / publishCompletedPageSize));
  const completedSafePage = Math.min(publishCompletedPage, completedTotalPages);
  const completedPageItems = completedEntries.slice((completedSafePage - 1) * publishCompletedPageSize, completedSafePage * publishCompletedPageSize);

  return <div className={`app-shell${sidebarCollapsed ? " sidebar-collapsed" : ""}`}>
    <aside className={`app-sidebar${sidebarCollapsed ? " collapsed" : ""}`}>
      <div className="app-brand"><img src={wenduLogo} alt="" /><strong>文渡<small>ContentFerry</small></strong><button type="button" className="sidebar-collapse-toggle" onClick={() => setSidebarCollapsed((value) => !value)} aria-label={sidebarCollapsed ? "展开侧边栏" : "收缩侧边栏"} title={sidebarCollapsed ? "展开侧边栏" : "收缩侧边栏"}>{sidebarCollapsed ? "›" : "‹"}</button></div>
      <nav>
        <button className={activeView === "dashboard" ? "active" : ""} onClick={() => setActiveView("dashboard")} title="工作台"><span className="sidebar-nav-icon" aria-hidden="true">工</span><span className="sidebar-nav-label">工作台</span></button>
        <button className={activeView === "library" ? "active" : ""} onClick={() => setActiveView("library")} title="归档库"><span className="sidebar-nav-icon" aria-hidden="true">档</span><span className="sidebar-nav-label">归档库</span></button>
        <button className={activeView === "publish" ? "active" : ""} onClick={() => setActiveView("publish")} title="发布记录"><span className="sidebar-nav-icon" aria-hidden="true">发</span><span className="sidebar-nav-label">发布记录</span></button>
        <button className={activeView === "skills" ? "active" : ""} onClick={() => setActiveView("skills")} title="技能与模型"><span className="sidebar-nav-icon" aria-hidden="true">技</span><span className="sidebar-nav-label">技能与模型</span></button>
        <button className={activeView === "accounts" ? "active" : ""} onClick={() => setActiveView("accounts")} title="账号"><span className="sidebar-nav-icon" aria-hidden="true">账</span><span className="sidebar-nav-label">账号</span></button>
        <button className={activeView === "logs" ? "active" : ""} onClick={() => setActiveView("logs")} title="运行日志"><span className="sidebar-nav-icon" aria-hidden="true">志</span><span className="sidebar-nav-label">运行日志</span></button>
        <button className={activeView === "help" ? "active" : ""} onClick={() => setActiveView("help")} title="使用帮助"><span className="sidebar-nav-icon" aria-hidden="true">帮</span><span className="sidebar-nav-label">使用帮助</span></button>
      </nav>
    </aside>
    <main className="app-main">
    {researchProject && (researchGenerating || researchFollowingUp) && researchTaskId && !researchPaused && <div role="status" style={{ position: "fixed", right: 24, bottom: 24, zIndex: 10000, display: "flex", alignItems: "center", gap: 12, padding: "12px 16px", border: "1px solid #cbd5e1", borderRadius: 10, background: "#fff", boxShadow: "0 8px 30px rgba(15, 23, 42, .16)" }}><span>补研正在进行。</span><button type="button" className="secondary-button" onClick={() => void pauseResearch()}>暂停补研</button><button type="button" className="danger-button" onClick={() => void cancelResearch()}>停止</button></div>}
    {researchPaused && researchProject && <div role="status" style={{ position: "fixed", right: 24, bottom: 24, zIndex: 10000, display: "flex", alignItems: "center", gap: 12, padding: "12px 16px", border: "1px solid #cbd5e1", borderRadius: 10, background: "#fff", boxShadow: "0 8px 30px rgba(15, 23, 42, .16)" }}><span>补研已暂停，资料卡已保留。</span><button type="button" className="secondary-button" onClick={() => void resumeResearch()}>继续补研</button></div>}
    <div className="page-heading">
      <h1>{pageTitle}</h1>
      {activeView === "publish" ? (
        <div className="refresh-actions">
          <span>{wechatJobsRefreshedAt && `已更新 ${wechatJobsRefreshedAt.toLocaleTimeString()}`}</span>
          <button className="text-button" onClick={() => void refreshWechatStatus()} disabled={wechatJobsRefreshing}>{wechatJobsRefreshing ? "正在刷新…" : "刷新状态"}</button>
        </div>
      ) : activeView === "dashboard" ? (
        <div className="dashboard-heading-actions">
          <button className="secondary-button" onClick={async () => {
            if (sourcePreviewRefreshing) return;
            setSourcePreviewRefreshing(true);
            try {
              const preview = await refreshSourcePreview();
              const count = preview?.items.length ?? 0;
              setNotice(`已重新加载文章，共 ${count} 篇。`);
            } catch {
              setNotice("重新加载失败，请检查文章库路径是否可用。");
            } finally {
              setSourcePreviewRefreshing(false);
            }
          }} disabled={sourcePreviewRefreshing}>{sourcePreviewRefreshing ? "重新加载中…" : "重新加载文章"}</button>
          <button onClick={openProjectCreator}>＋ 新建文章</button>
        </div>
      ) : null}
    </div>
    {error && <p className="error">{error}</p>}
    {error && <Modal title="操作未完成" eyebrow="需要你的注意" onClose={() => setError("")} disabled={false} priority><p className="error error-dialog-message">{error}</p><div className="modal-actions"><button type="button" onClick={() => setError("")}>知道了</button></div></Modal>}
    {notice && <div className="toast-notice" role="status">{notice}</div>}

    {activeView === "help" && <HelpCenter onNavigate={setActiveView} />}

    {activeView === "skills" && <SkillsView
            skills={skills}
      batchModelByGroup={batchModelByGroup}
      setBatchModelByGroup={setBatchModelByGroup}
      batchSaving={batchSaving}
      selectedSkillIds={selectedSkillIds}
      setSelectedSkillIds={setSelectedSkillIds}
      modelConnections={modelConnections}
      imageReviewSettings={imageReviewSettings}
      imageReviewSaving={imageReviewSaving}
      saveImageReviewSettings={saveImageReviewSettings}
      settings={settings}
      setSettings={setSettings}
      webSearchSettings={webSearchSettings}
      researchProxyUrl={researchProxyUrl}
      auditDir={auditDir}
      toggleGroupSelection={toggleGroupSelection}
      applyBatchModel={applyBatchModel}
      openSkillEditor={openSkillEditor}
      loadSkillsAndConnections={loadSkillsAndConnections}
      openTavilySettings={openTavilySettings}
      openResearchProxySettings={openResearchProxySettings}
      setEditingConnection={setEditingConnection}
      setConnectionCredential={setConnectionCredential}
      openCreateConnection={openCreateConnection}
      deleteModelConnection={deleteModelConnection}
      setError={setError}
    />}

    {activeView === "accounts" && <AccountsView
            accounts={accounts}
      loading={loading}
      saving={saving}
      platform={platform}
      setPlatform={setPlatform}
      displayName={displayName}
      setDisplayName={setDisplayName}
      platformExternalId={platformExternalId}
      setPlatformExternalId={setPlatformExternalId}
      loadAccounts={loadAccounts}
      deleteAccount={deleteAccount}
      openWechatConnection={openWechatConnection}
      openCnblogsConnection={openCnblogsConnection}
      openJuejinConnection={openJuejinConnection}
      openFiftyoneCtoConnection={openFiftyoneCtoConnection}
      openProfile={openProfile}
      openStyleSamples={setStyleSamplesAccount}
      addAccount={addAccount}
    />}

    {activeView === "library" && <LibraryView
            sourcePreview={sourcePreview}
      libraryPageItems={libraryPageItems}
      libraryPageSize={libraryPageSize}
      setLibraryPageSize={setLibraryPageSize}
      libraryTotalPages={libraryTotalPages}
      librarySafePage={librarySafePage}
      setLibraryPage={setLibraryPage}
      PAGE_SIZE_OPTIONS={PAGE_SIZE_OPTIONS}
      archivedCount={archivedLibraryItems.length}
      openSource={openSource}
      openSourceArticle={openSourceArticle}
      channelRowsFor={channelRowsFor}
      openBrief={openBrief}
      openResearch={openResearch}
      openOutline={openOutline}
    />}

    {activeView === "publish" && <PublishView
            wechatJobs={wechatJobs}
      csdnJobs={csdnJobs}
      cnblogsJobs={cnblogsJobs}
      juejinJobs={juejinJobs}
      fiftyoneCtoJobs={fiftyoneCtoJobs}
      accounts={accounts}
      pendingPageItems={pendingPageItems}
      pendingTotalItems={pendingEntries.length}
      pendingTotalPages={pendingTotalPages}
      pendingSafePage={pendingSafePage}
      setPublishPendingPage={setPublishPendingPage}
      publishPendingPageSize={publishPendingPageSize}
      setPublishPendingPageSize={setPublishPendingPageSize}
      completedPageItems={completedPageItems}
      completedTotalItems={completedEntries.length}
      completedTotalPages={completedTotalPages}
      completedSafePage={completedSafePage}
      setPublishCompletedPage={setPublishCompletedPage}
      publishCompletedPageSize={publishCompletedPageSize}
      setPublishCompletedPageSize={setPublishCompletedPageSize}
      PAGE_SIZE_OPTIONS={PAGE_SIZE_OPTIONS}
      saving={saving}
      wechatJobsRefreshedAt={wechatJobsRefreshedAt}
      wechatJobsRefreshing={wechatJobsRefreshing}
      csdnDraftSaving={csdnDraftSaving}
      cnblogsDraftSaving={cnblogsDraftSaving}
      juejinDraftSaving={juejinDraftSaving}
      fiftyoneCtoDraftSaving={fiftyoneCtoDraftSaving}
      csdnDrafts={csdnDrafts}
      cnblogsDrafts={cnblogsDrafts}
      juejinDrafts={juejinDrafts}
      fiftyoneCtoDrafts={fiftyoneCtoDrafts}
      setActiveView={setActiveView}
      refreshWechatStatus={refreshWechatStatus}
      startWechatBrowserAssist={startWechatBrowserAssist}
      openWechatDraftBox={openWechatDraftBox}
      submitWechatJob={submitWechatJob}
      openWechatStatusCorrection={openWechatStatusCorrection}
      retryWechatJob={retryWechatJob}
      startCsdnBrowserAssist={startCsdnBrowserAssist}
      openCsdnStatusCorrection={openCsdnStatusCorrection}
      csdnJobCanCorrect={csdnJobCanCorrect}
      confirmCnblogsPublish={confirmCnblogsPublish}
      openCnblogsStatusCorrection={openCnblogsStatusCorrection}
      openCnblogsCredentialEntry={openCnblogsCredentialEntry}
      openExistingCnblogsDraft={openExistingCnblogsDraft}
      confirmJuejinPublish={confirmJuejinPublish}
      openJuejinStatusCorrection={openJuejinStatusCorrection}
      openJuejinCredentialEntry={openJuejinCredentialEntry}
      openExistingJuejinDraft={openExistingJuejinDraft}
      confirmFiftyoneCtoPublish={confirmFiftyoneCtoPublish}
      openFiftyoneCtoStatusCorrection={openFiftyoneCtoStatusCorrection}
      openFiftyoneCtoCredentialEntry={openFiftyoneCtoCredentialEntry}
      openExistingFiftyoneCtoDraft={openExistingFiftyoneCtoDraft}
    />}

    {activeView === "dashboard" && <DashboardView
            items={dashboardPageItems}
      totalItems={dashboardItems.length}
      accounts={accounts}
      wechatJobs={wechatJobs}
      saving={saving}
      openProjectCreator={openProjectCreator}
      openBrief={openBrief}
      openResearch={openResearch}
      openOutline={openOutline}
      openDraft={openDraft}
      openDraftDirectly={openDraftDirectly}
      openPublishPreparation={openPublishPreparation}
      deleteProjectDraft={deleteProjectDraft}
      openSourceArticle={openSourceArticle}
      channelRowsFor={channelRowsFor}
      onBatchArchive={async (relativePaths) => {
        for (const path of relativePaths) {
          await setArticleArchived(path, true);
        }
        setNotice(`${relativePaths.length} 篇文章已归档。`);
      }}
      page={dashboardSafePage}
      totalPages={dashboardTotalPages}
      pageSize={dashboardPageSize}
      setPage={setDashboardPage}
      setPageSize={setDashboardPageSize}
      PAGE_SIZE_OPTIONS={PAGE_SIZE_OPTIONS}
    />}

    {activeView === "logs" && <LogsView
            runtimeLogs={runtimeLogs}
      filteredRuntimeLogs={filteredRuntimeLogs}
      runtimeLogMeta={runtimeLogMeta}
      runtimeLogsLoading={runtimeLogsLoading}
      logDate={logDate}
      setLogDate={setLogDate}
      runtimeLogFilter={runtimeLogFilter}
      setRuntimeLogFilter={setRuntimeLogFilter}
      runtimeLogSearch={runtimeLogSearch}
      setRuntimeLogSearch={setRuntimeLogSearch}
      runtimeLogPath={runtimeLogPath}
      loadRuntimeLogs={loadRuntimeLogs}
    />}

    {editingSkill && <Modal onClose={closeSkillEditor} disabled={saving} closeOnBackdrop={false} title={editingSkill.name} eyebrow="技能管理" wide>
      <form onSubmit={saveSkill} className="profile-form">
        <p className="hint">{editingSkill.description}</p>
        <div className="skill-settings-row">
          <label className="toggle-label"><input type="checkbox" checked={editingSkill.enabled} onChange={(event) => setEditingSkill((current) => current ? { ...current, enabled: event.target.checked } : current)} />启用此技能</label>
          {["zhuque-detection", "contentany-detection"].includes(editingSkill.id) ? <p className="hint">此技能使用可见浏览器自动化，不需要大模型连接；浏览器登录状态会在本机保留。</p> : <label>模型连接<select value={editingSkill.providerInherited ? "__inherit__" : editingSkill.provider ?? ""} onChange={(event) => setEditingSkill((current) => current ? event.target.value === "__inherit__" ? { ...current, providerInherited: true } : { ...current, provider: (event.target.value || null) as ModelProviderId | null, providerInherited: false } : current)}>{editingSkill.id === "content-review" && <option value="__inherit__">跟随微信公众号文章撰写模型</option>}{modelConnections.filter((connection) => editingSkill.category === "图片" ? connection.provider === "modelscope" || connection.provider === "agnes" : connection.provider === "openai_codex" || connection.custom).map((connection) => <option key={connection.provider} value={connection.provider}>{connection.displayName}</option>)}</select></label>}
        </div>
        {editingSkill.id === "content-review" && <p className="hint">{skillUsesSameConnectionAsWriter(editingSkill, skills.find((skill) => skill.id === "wechat-writing") ?? { provider: null })
          ? "当前评审与撰写使用同一模型连接。评审是单独调用，但模型仍可能有同源判断偏差；需要更独立的复核时，可在上方为评审选择另一模型连接。"
          : "当前评审与撰写使用不同的模型连接，可减少同源判断偏差；评审仍可按需检索公开网页，检索结果不会自动写入正文。"}</p>}
        <div className="skill-file-workspace">
          <aside><strong>技能文件</strong>{editingSkill.files.map((file) => <button type="button" className={editingSkillFile?.relativePath === file.relativePath ? "active" : ""} onClick={() => void chooseSkillFile(file.relativePath)} key={file.relativePath}><span>{file.relativePath}</span><small>{Math.max(1, Math.ceil(file.size / 1024))} KB</small></button>)}</aside>
          <label><span>{editingSkillFile?.relativePath ?? "正在读取…"}{editingSkillFile && editingSkillFile.content !== savedSkillFileContent ? " · 未保存" : ""}</span><textarea className="skill-markdown-editor" value={editingSkillFile?.content ?? ""} onChange={(event) => setEditingSkillFile((current) => current ? { ...current, content: event.target.value, size: new Blob([event.target.value]).size } : current)} spellCheck={false} disabled={!editingSkillFile} /></label>
        </div>
        <small className="hint">技能目录：{editingSkill.filePath.replace(/[\\/]SKILL\.md$/i, "")}</small>
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={closeSkillEditor}>取消</button><button disabled={saving || !editingSkillFile}>{saving ? "正在保存…" : `保存 ${editingSkillFile?.relativePath ?? "技能文件"}`}</button></div>
      </form>
    </Modal>}
    {(editingConnection || connectionCreating) && <Modal onClose={closeConnectionModal} disabled={saving} closeOnBackdrop={false} title={connectionCreating ? "添加模型连接" : `配置 ${editingConnection?.displayName}`} eyebrow="模型连接">
      <form onSubmit={saveModelConnection} className="profile-form">
        {connectionCreating && <p className="hint">添加一个 OpenAI 兼容文本接口连接（连接名称 + 服务地址 + API Key），可用于自建 vLLM、网关或任意兼容 Responses API 的服务。</p>}
        {connectionCreating && <p className="hint compact-hint">点击窗口外的灰色区域不会关闭此窗口，请使用「取消」或「保存连接」。未保存时关闭会提示确认，避免误触丢失已填内容。</p>}
        <label>显示名称<input value={editingConnection?.displayName ?? ""} onChange={(event) => setEditingConnection((current) => current ? { ...current, displayName: event.target.value } : current)} /></label>
        <label>模型名称<input value={editingConnection?.modelId ?? ""} onChange={(event) => setEditingConnection((current) => current ? { ...current, modelId: event.target.value } : current)} placeholder="留空时使用服务默认模型" /></label>
        {(connectionCreating || editingConnection?.custom || editingConnection?.provider !== "openai_codex") && <label>API Key<input type="password" value={connectionCredential} onChange={(event) => setConnectionCredential(event.target.value)} autoComplete="new-password" placeholder={editingConnection?.credentialConfigured ? "已配置；留空不修改" : "请输入访问凭证"} /></label>}
        {(connectionCreating || editingConnection?.custom) && <label>服务地址<input value={editingConnection?.baseUrl ?? ""} onChange={(event) => setEditingConnection((current) => current ? { ...current, baseUrl: event.target.value } : current)} placeholder="例如：https://api.openai.com/v1" /></label>}
        {(connectionCreating || editingConnection?.custom || editingConnection?.provider !== "openai_codex") && <label>代理地址（可选）<input value={editingConnection?.proxyUrl ?? ""} onChange={(event) => setEditingConnection((current) => current ? { ...current, proxyUrl: event.target.value } : current)} placeholder="例如：http://127.0.0.1:7890" /><small>留空表示直连。需要代理才能访问的模型（如 Nous / OpenRouter / OpenAI）请填写；格式 http://127.0.0.1:7890。代理不可用时请求会明确报错，不会静默切换。</small></label>}
        {!connectionCreating && !editingConnection?.custom && editingConnection?.provider === "openai_codex" && <p className="hint">OpenAI Codex 使用本机 ChatGPT/Codex 登录状态，不需要 API Key。安装包会携带 SDK 所需运行组件，不要求安装 Hermes Agent。</p>}
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => closeConnectionModal()}>取消</button><button disabled={saving}>{saving ? "正在保存…" : "保存连接"}</button></div>
      </form>
    </Modal>}
    {tavilyModalOpen && <Modal onClose={() => setTavilyModalOpen(false)} disabled={tavilySaving || tavilyTesting} closeOnBackdrop={false} title="配置 Tavily" eyebrow="联网检索服务">
      <form onSubmit={saveTavilySettings} className="profile-form">
        <p className="hint">Tavily 用于提升阿文联网补研的稳定性。API Key 会加密保存在本机，不会显示、写入日志或发送给模型服务。</p>
        <label>Tavily API Key<input type="password" value={tavilyApiKey} onChange={(event) => setTavilyApiKey(event.target.value)} autoComplete="new-password" placeholder={webSearchSettings.tavilyConfigured ? "已配置；填写新 Key 可替换" : "请输入 Tavily API Key"} /></label>
        {tavilyTestResult && <p className="success-message" role="status">{tavilyTestResult}</p>}
        {tavilyError && <p className="error" role="alert">连接测试失败：{tavilyError}</p>}
        <div className="modal-actions">
          {webSearchSettings.tavilyCredentialSource === "local" && <button type="button" className="danger-button" onClick={() => void clearTavilySettings()} disabled={tavilySaving || tavilyTesting}>移除本机 Key</button>}
          <button type="button" className="secondary-button" onClick={() => void testTavilyConnection()} disabled={tavilySaving || tavilyTesting}>{tavilyTesting ? "正在测试…" : "测试连接"}</button>
          <button type="button" className="secondary-button" onClick={() => setTavilyModalOpen(false)} disabled={tavilySaving || tavilyTesting}>取消</button>
          <button disabled={tavilySaving || tavilyTesting}>{tavilySaving ? "正在保存…" : "保存"}</button>
        </div>
      </form>
    </Modal>}
    {researchProxyModalOpen && <Modal onClose={() => setResearchProxyModalOpen(false)} disabled={researchProxySaving} closeOnBackdrop={false} title="配置检索代理" eyebrow="联网检索服务">
      <form onSubmit={saveResearchProxySettings} className="profile-form">
        <p className="hint">全局检索代理仅作用于联网补研流量（Tavily / Bing / DuckDuckGo 以及可见浏览器检索），与“模型连接级代理”相互独立。留空表示直连。</p>
        <label>检索代理地址<input value={researchProxyInput} onChange={(event) => setResearchProxyInput(event.target.value)} placeholder="例如：http://127.0.0.1:7890 或 socks5://127.0.0.1:1080" /><small>支持 http://、https:// 或 socks5:// 开头的完整地址。地址无效时检索会自动回退为直连，不会卡死。</small></label>
        {researchProxyError && <p className="error" role="alert">保存失败：{researchProxyError}</p>}
        <div className="modal-actions">
          {researchProxyUrl && <button type="button" className="danger-button" onClick={() => void clearResearchProxySettings()} disabled={researchProxySaving}>移除代理</button>}
          <button type="button" className="secondary-button" onClick={() => setResearchProxyModalOpen(false)} disabled={researchProxySaving}>取消</button>
          <button disabled={researchProxySaving}>{researchProxySaving ? "正在保存…" : "保存"}</button>
        </div>
      </form>
    </Modal>}

    {styleSamplesAccount && <AccountStyleSamplesModal account={styleSamplesAccount} onClose={() => setStyleSamplesAccount(undefined)} />}
    {editing && <Modal onClose={() => setEditing(undefined)} disabled={saving} closeOnBackdrop={false} title={`编辑定位：${editing.displayName}`} eyebrow="账号创作上下文"><p className="hint">这些内容会在后续创作时自动作为默认上下文；不确定的项目可以先留空。</p><form onSubmit={saveProfile} className="profile-form"><label>账号名称<input value={editingDisplayName} maxLength={100} onChange={(event) => setEditingDisplayName(event.target.value)} /></label>{editing.platform === "cnblogs" && <label>博客地址/博客名<input value={editingExternalId} onChange={(event) => setEditingExternalId(event.target.value)} placeholder="例如：https://www.cnblogs.com/weiluliaokeji 或 weiluliaokeji" maxLength={200} /><small>用于定位博客园博客；发布任务重试时会自动校验。留空会清空已保存的博客名。</small></label>}<ProfileFields profile={profile} onChange={changeProfile} /><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setEditing(undefined)} disabled={saving}>取消</button><button disabled={saving}>{saving ? "正在保存…" : "保存定位"}</button></div></form></Modal>}
    {wechatAccount && <Modal onClose={() => setWechatAccount(undefined)} disabled={saving} closeOnBackdrop={false} title={`连接微信：${wechatAccount.displayName}`} eyebrow="微信公众号开发者接口">
      {!wechatCredentialStatus ? <p>正在读取已有配置…</p> : <><p className="hint">AppID 可以回显。出于安全原因，AppSecret 和消息校验 Token 不会把明文返回页面；显示“已配置”时留空即可保留，填写新值才会覆盖。</p>
      <form onSubmit={saveWechatConnection} className="profile-form">
        <label>AppID<input autoFocus value={wechatAppId} onChange={(event) => setWechatAppId(event.target.value)} autoComplete="off" /></label>
        <label>AppSecret<input type="password" value={wechatAppSecret} onChange={(event) => setWechatAppSecret(event.target.value)} autoComplete="new-password" placeholder={wechatCredentialStatus.appSecretConfigured ? "已配置；留空不修改" : "首次连接必须填写"} /></label>
        <label>消息校验 Token<input type="password" value={wechatCallbackToken} onChange={(event) => setWechatCallbackToken(event.target.value)} autoComplete="new-password" placeholder={wechatCredentialStatus.callbackTokenConfigured ? "已配置；留空不修改" : "首次连接必须填写"} /><small>填写公众号后台“服务器配置”中的 Token，不是 EncodingAESKey。</small></label>
        <div className="connection-explanation"><strong>本地回调监听地址</strong><code>{wechatCredentialStatus.localCallbackUrl}</code><small>此地址由文渡共享运行时提供，端口可能随本机运行时配置变化。公众号不能直接访问 127.0.0.1；你的公网 HTTPS 回调服务需要把请求转发到这里，公网通常使用 443 端口。</small></div>
        <p className="hint">“保存并测试连接”会向微信申请一次 access_token，用来验证 AppID、AppSecret、网络和 IP 白名单；不会创建草稿、发布文章或验证公网回调。</p>
        {wechatTestResult === "success" && <p className="success-message">连接测试成功：AppID、AppSecret、网络和当前 IP 白名单均可用。配置已保存。</p>}
        {wechatTestError && <p className="error">连接测试失败：{wechatTestError}。窗口会保留，请修改后重试。</p>}
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setWechatAccount(undefined)}>{wechatTestResult === "success" ? "完成" : "取消"}</button><button disabled={saving}>{saving ? "正在验证连接…" : wechatTestResult === "success" ? "重新测试" : "保存并测试连接"}</button></div>
      </form></>}
    </Modal>}
    {cnblogsCredentialAccount && <Modal onClose={() => setCnblogsCredentialAccount(undefined)} disabled={cnblogsCredentialSaving} closeOnBackdrop={false} title={`配置博客园凭据：${cnblogsCredentialAccount.displayName}`} eyebrow="博客园 MetaWeblog API">
      <form onSubmit={saveCnblogsCredentials} className="profile-form">
        <p className="hint">博客园随笔发布使用 MetaWeblog API。用户名是博客园登录用户名，打开弹窗时会回显已保存的值；API Key 在博客园后台“设置 → MetaWeblog 访问令牌”中生成，出于安全原因不回显明文，已配置时留空即可保留原值。</p>
        <label>用户名<input autoFocus value={cnblogsCredentialUsername} onChange={(event) => { setCnblogsCredentialUsername(event.target.value); setCnblogsCredentialError(""); }} autoComplete="off" placeholder="博客园登录用户名" /></label>
        <label>API Key<input type="password" value={cnblogsCredentialApiKey} onChange={(event) => { setCnblogsCredentialApiKey(event.target.value); setCnblogsCredentialError(""); }} autoComplete="new-password" placeholder={cnblogsCredentialApiKeyConfigured ? "已配置；留空不修改" : "MetaWeblog 访问令牌"} /></label>
        <label>博客地址/博客名<input value={cnblogsCredentialBlogUrl} onChange={(event) => { setCnblogsCredentialBlogUrl(event.target.value); setCnblogsCredentialError(""); }} autoComplete="off" placeholder="https://www.cnblogs.com/weiluliaokeji 或 weiluliaokeji" /><small>发布校验需要博客名；可填博客地址或博客用户名。留空保存会清空已保存的博客名。</small></label>
        {cnblogsCredentialError && <p className="error">{cnblogsCredentialError}</p>}
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setCnblogsCredentialAccount(undefined)} disabled={cnblogsCredentialSaving}>取消</button><button disabled={cnblogsCredentialSaving}>{cnblogsCredentialSaving ? "正在保存…" : "保存凭据"}</button></div>
      </form>
    </Modal>}
    {juejinCredentialAccount && <Modal onClose={() => setJuejinCredentialAccount(undefined)} disabled={juejinCredentialSaving} closeOnBackdrop={false} title={`配置掘金凭据：${juejinCredentialAccount.displayName}`} eyebrow="掘金 Cookie + aid + uuid">
      <form onSubmit={saveJuejinCredentials} className="profile-form">
        <p className="hint">掘金发布使用登录后的 Cookie 会话。Cookie 为登录掘金网页版后浏览器开发者工具中请求的完整 Cookie 值；aid 与 uuid 可留空，留空时使用掘金默认值（aid=2608）。出于安全原因均不回显明文，已配置时留空即可保留原值。</p>
        <label>Cookie<input autoFocus value={juejinCredentialCookie} onChange={(event) => { setJuejinCredentialCookie(event.target.value); setJuejinCredentialError(""); }} autoComplete="off" placeholder="登录掘金后复制请求 Cookie（含 sessionid）" /></label>
        <label>aid<input value={juejinCredentialAid} onChange={(event) => { setJuejinCredentialAid(event.target.value); setJuejinCredentialError(""); }} autoComplete="off" placeholder={juejinCredentialAidConfigured ? "已配置；留空不修改" : "默认 2608"} /></label>
        <label>uuid<input value={juejinCredentialUuid} onChange={(event) => { setJuejinCredentialUuid(event.target.value); setJuejinCredentialError(""); }} autoComplete="off" placeholder={juejinCredentialUuidConfigured ? "已配置；留空不修改" : "掘金生成的访客标识，可留空"} /></label>
        {juejinCredentialError && <p className="error">{juejinCredentialError}</p>}
        {juejinGrabStatus && <p className="hint">{juejinGrabStatus}</p>}
        <div className="modal-actions">
          <button type="button" className="secondary-button" onClick={() => void startJuejinCookieGrab()} disabled={juejinGrabRunning || juejinCredentialSaving} title="弹出掘金登录窗口，登录成功后自动抓取 Cookie/aid/uuid 并回填保存">{juejinGrabRunning ? "等待登录…" : "自动获取 Cookie"}</button>
          <button type="button" className="secondary-button" onClick={() => setJuejinCredentialAccount(undefined)} disabled={juejinGrabRunning || juejinCredentialSaving}>取消</button>
          <button disabled={juejinCredentialSaving || juejinGrabRunning}>{juejinCredentialSaving ? "正在保存…" : "保存凭据"}</button></div>
      </form>
    </Modal>}
    {fiftyoneCtoCredentialAccount && <Modal onClose={() => setFiftyoneCtoCredentialAccount(undefined)} disabled={fiftyoneCtoCredentialSaving} closeOnBackdrop={false} title={`配置 51CTO 凭据：${fiftyoneCtoCredentialAccount.displayName}`} eyebrow="51CTO 博客 Cookie">
      <form onSubmit={saveFiftyoneCtoCredentials} className="profile-form">
        <p className="hint">51CTO 博客发布使用登录后的 Cookie 会话。Cookie 为登录 51CTO 博客后，在博客管理页（blog.51cto.com）发起请求时浏览器开发者工具里看到的完整 Cookie 值。出于安全原因不回显明文，已配置时留空即可保留原值。</p>
        <label>Cookie<input autoFocus value={fiftyoneCtoCredentialCookie} onChange={(event) => { setFiftyoneCtoCredentialCookie(event.target.value); setFiftyoneCtoCredentialError(""); }} autoComplete="off" placeholder="登录 51CTO 博客后复制请求 Cookie" /></label>
        {fiftyoneCtoCredentialError && <p className="error">{fiftyoneCtoCredentialError}</p>}
        {fiftyoneCtoGrabStatus && <p className="hint">{fiftyoneCtoGrabStatus}</p>}
        <div className="modal-actions">
          <button type="button" className="secondary-button" onClick={() => void startFiftyoneCtoCookieGrab()} disabled={fiftyoneCtoGrabRunning || fiftyoneCtoCredentialSaving} title="弹出 51CTO 登录窗口，登录成功后自动抓取 Cookie 并回填保存">{fiftyoneCtoGrabRunning ? "等待登录…" : "自动获取 Cookie"}</button>
          <button type="button" className="secondary-button" onClick={() => setFiftyoneCtoCredentialAccount(undefined)} disabled={fiftyoneCtoGrabRunning || fiftyoneCtoCredentialSaving}>取消</button>
          <button disabled={fiftyoneCtoCredentialSaving || fiftyoneCtoGrabRunning}>{fiftyoneCtoCredentialSaving ? "正在保存…" : "保存凭据"}</button></div>
      </form>
    </Modal>}
    {csdnEntryChoices && <Modal onClose={() => { setCsdnEntryChoices(null); setCsdnDraftSource(undefined); }} disabled={csdnDraftSaving} title="已有 CSDN 渠道稿" wide>
      <section className="csdn-entry-choices">
        <p className="hint">这篇文章已经生成过 CSDN 渠道稿，直接选择进入即可继续编辑；也可以新建一份独立渠道稿。</p>
        <ul className="csdn-entry-list">{csdnEntryChoices.map((choice) => <li key={choice.draft.id}><span><strong>{choice.draft.title || "未命名渠道稿"}</strong><small>{choice.accountName} · {choice.draft.status === "approved" ? "已冻结" : "草稿"} · 更新于 {new Date(choice.draft.updatedAt).toLocaleString()}</small></span><button className="secondary-button" onClick={() => openExistingCsdnDraft(choice)} disabled={csdnDraftSaving}>进入编辑</button></li>)}</ul>
        <button className="text-button" onClick={() => setCsdnEntryChoices(null)} disabled={csdnDraftSaving}>＋ 新建渠道稿</button>
      </section>
    </Modal>}
    {csdnDraftSource && !csdnEntryChoices && <Modal onClose={() => { if (!csdnDraftSaving) { setCsdnDraftSource(undefined); setCsdnDraft(undefined); setCsdnPublishJob(undefined); setCsdnEntryChoices(null); } }} disabled={csdnDraftSaving} title={`CSDN 渠道稿：${csdnDraftSource.title ?? csdnDraftSource.relativePath}`} wide>
      { <section className="csdn-channel-start"><label className="csdn-account-field">目标 CSDN 账号<select value={csdnDraftAccountId} onChange={(event) => setCsdnDraftAccountId(event.target.value)} disabled={csdnDraftSaving}>{accounts.filter((account) => account.platform === "csdn").map((account) => <option key={account.id} value={account.id}>{account.displayName}</option>)}</select></label><fieldset className="csdn-generation-mode" disabled={csdnDraftSaving}><legend>生成方式</legend><label className={csdnDraftGenerationMode === "rewrite" ? "csdn-mode-option selected" : "csdn-mode-option"}><input type="radio" name="csdn-generation-mode" checked={csdnDraftGenerationMode === "rewrite"} onChange={() => setCsdnDraftGenerationMode("rewrite")} /><span className="csdn-mode-title">阿文改写为 CSDN 调性</span><small>调用“平台稿改写”技能，生成一份独立渠道稿。</small></label><label className={csdnDraftGenerationMode === "source" ? "csdn-mode-option selected" : "csdn-mode-option"}><input type="radio" name="csdn-generation-mode" checked={csdnDraftGenerationMode === "source"} onChange={() => setCsdnDraftGenerationMode("source")} /><span className="csdn-mode-title">直接使用主稿</span><small>不调用 AI，复制主稿正文作为渠道稿；仍会拦截公众号链接和其他禁止引流内容。</small></label></fieldset><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setCsdnDraftSource(undefined)} disabled={csdnDraftSaving}>取消</button><button type="button" onClick={() => void generateCsdnChannelDraft()} disabled={!csdnDraftAccountId || csdnDraftSaving}>{csdnDraftSaving ? (csdnDraftGenerationMode === "rewrite" ? "阿文正在改写…" : "正在复制主稿…") : csdnDraftGenerationMode === "rewrite" ? "生成 CSDN 渠道稿" : "使用主稿创建渠道稿"}</button></div></section>}
    </Modal>}
    {cnblogsDraftSource && cnblogsEntryChoices && <Modal onClose={() => setCnblogsEntryChoices(null)} disabled={cnblogsDraftSaving} title={`博客园渠道稿：${cnblogsDraftSource.title ?? cnblogsDraftSource.relativePath}`}>
      <section className="csdn-channel-start">
        <p className="hint">这篇文章已经生成过博客园渠道稿，直接选择进入即可继续编辑；也可以新建一份独立渠道稿。</p>
        <ul className="csdn-entry-list">{cnblogsEntryChoices.map((choice) => <li key={choice.draft.id}><span><strong>{choice.draft.title || "未命名渠道稿"}</strong><small>{choice.accountName} · {choice.draft.status === "approved" ? "已冻结" : "草稿"} · 更新于 {new Date(choice.draft.updatedAt).toLocaleString()}</small></span><button className="secondary-button" onClick={() => openExistingCnblogsDraft(choice)} disabled={cnblogsDraftSaving}>进入编辑</button></li>)}</ul>
        <button className="text-button" onClick={() => setCnblogsEntryChoices(null)} disabled={cnblogsDraftSaving}>＋ 新建渠道稿</button>
      </section>
    </Modal>}
    {cnblogsDraftSource && !cnblogsEntryChoices && <Modal onClose={() => { if (!cnblogsDraftSaving) { setCnblogsDraftSource(undefined); setCnblogsDraft(undefined); setCnblogsPublishJob(undefined); setCnblogsEntryChoices(null); } }} disabled={cnblogsDraftSaving} title={`博客园渠道稿：${cnblogsDraftSource.title ?? cnblogsDraftSource.relativePath}`} wide>
      { <section className="csdn-channel-start"><label className="csdn-account-field">目标博客园账号<select value={cnblogsDraftAccountId} onChange={(event) => setCnblogsDraftAccountId(event.target.value)} disabled={cnblogsDraftSaving}>{accounts.filter((account) => account.platform === "cnblogs").map((account) => <option key={account.id} value={account.id}>{account.displayName}</option>)}</select></label><fieldset className="csdn-generation-mode" disabled={cnblogsDraftSaving}><legend>生成方式</legend><label className={cnblogsDraftGenerationMode === "rewrite" ? "csdn-mode-option selected" : "csdn-mode-option"}><input type="radio" name="cnblogs-generation-mode" checked={cnblogsDraftGenerationMode === "rewrite"} onChange={() => setCnblogsDraftGenerationMode("rewrite")} /><span className="csdn-mode-title">阿文改写为博客园调性</span><small>调用“平台稿改写”技能，生成一份独立渠道稿。</small></label><label className={cnblogsDraftGenerationMode === "source" ? "csdn-mode-option selected" : "csdn-mode-option"}><input type="radio" name="cnblogs-generation-mode" checked={cnblogsDraftGenerationMode === "source"} onChange={() => setCnblogsDraftGenerationMode("source")} /><span className="csdn-mode-title">直接使用主稿</span><small>不调用 AI，复制主稿正文作为渠道稿；仍会拦截公众号链接和其他禁止引流内容。</small></label></fieldset><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setCnblogsDraftSource(undefined)} disabled={cnblogsDraftSaving}>取消</button><button type="button" onClick={() => void generateCnblogsChannelDraft()} disabled={!cnblogsDraftAccountId || cnblogsDraftSaving}>{cnblogsDraftSaving ? (cnblogsDraftGenerationMode === "rewrite" ? "阿文正在改写…" : "正在复制主稿…") : cnblogsDraftGenerationMode === "rewrite" ? "生成博客园渠道稿" : "使用主稿创建渠道稿"}</button></div></section>}
    </Modal>}
    {juejinDraftSource && juejinEntryChoices && <Modal onClose={() => setJuejinEntryChoices(null)} disabled={juejinDraftSaving} title={`掘金渠道稿：${juejinDraftSource.title ?? juejinDraftSource.relativePath}`}>
      <section className="csdn-channel-start">
        <p className="hint">这篇文章已经生成过掘金渠道稿，直接选择进入即可继续编辑；也可以新建一份独立渠道稿。</p>
        <ul className="csdn-entry-list">{juejinEntryChoices.map((choice) => <li key={choice.draft.id}><span><strong>{choice.draft.title || "未命名渠道稿"}</strong><small>{choice.accountName} · {choice.draft.status === "approved" ? "已冻结" : "草稿"} · 更新于 {new Date(choice.draft.updatedAt).toLocaleString()}</small></span><button className="secondary-button" onClick={() => openExistingJuejinDraft(choice)} disabled={juejinDraftSaving}>进入编辑</button></li>)}</ul>
        <button className="text-button" onClick={() => setJuejinEntryChoices(null)} disabled={juejinDraftSaving}>＋ 新建渠道稿</button>
      </section>
    </Modal>}
    {juejinDraftSource && !juejinEntryChoices && <Modal onClose={() => { if (!juejinDraftSaving) { setJuejinDraftSource(undefined); setJuejinDraft(undefined); setJuejinPublishJob(undefined); setJuejinEntryChoices(null); } }} disabled={juejinDraftSaving} title={`掘金渠道稿：${juejinDraftSource.title ?? juejinDraftSource.relativePath}`} wide>
      { <section className="csdn-channel-start"><label className="csdn-account-field">目标掘金账号<select value={juejinDraftAccountId} onChange={(event) => setJuejinDraftAccountId(event.target.value)} disabled={juejinDraftSaving}>{accounts.filter((account) => account.platform === "juejin").map((account) => <option key={account.id} value={account.id}>{account.displayName}</option>)}</select></label><fieldset className="csdn-generation-mode" disabled={juejinDraftSaving}><legend>生成方式</legend><label className={juejinDraftGenerationMode === "rewrite" ? "csdn-mode-option selected" : "csdn-mode-option"}><input type="radio" name="juejin-generation-mode" checked={juejinDraftGenerationMode === "rewrite"} onChange={() => setJuejinDraftGenerationMode("rewrite")} /><span className="csdn-mode-title">阿文改写为掘金调性</span><small>调用“平台稿改写”技能，生成一份独立渠道稿。</small></label><label className={juejinDraftGenerationMode === "source" ? "csdn-mode-option selected" : "csdn-mode-option"}><input type="radio" name="juejin-generation-mode" checked={juejinDraftGenerationMode === "source"} onChange={() => setJuejinDraftGenerationMode("source")} /><span className="csdn-mode-title">直接使用主稿</span><small>不调用 AI，复制主稿正文作为渠道稿；仍会拦截公众号链接和其他禁止引流内容。</small></label></fieldset><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setJuejinDraftSource(undefined)} disabled={juejinDraftSaving}>取消</button><button type="button" onClick={() => void generateJuejinChannelDraft()} disabled={!juejinDraftAccountId || juejinDraftSaving}>{juejinDraftSaving ? (juejinDraftGenerationMode === "rewrite" ? "阿文正在改写…" : "正在复制主稿…") : juejinDraftGenerationMode === "rewrite" ? "生成掘金渠道稿" : "使用主稿创建渠道稿"}</button></div></section>}
    </Modal>}
    {fiftyoneCtoDraftSource && fiftyoneCtoEntryChoices && <Modal onClose={() => setFiftyoneCtoEntryChoices(null)} disabled={fiftyoneCtoDraftSaving} title={`51CTO 渠道稿：${fiftyoneCtoDraftSource.title ?? fiftyoneCtoDraftSource.relativePath}`}>
      <section className="csdn-channel-start">
        <p className="hint">这篇文章已经生成过 51CTO 渠道稿，直接选择进入即可继续编辑；也可以新建一份独立渠道稿。</p>
        <ul className="csdn-entry-list">{fiftyoneCtoEntryChoices.map((choice) => <li key={choice.draft.id}><span><strong>{choice.draft.title || "未命名渠道稿"}</strong><small>{choice.accountName} · {choice.draft.status === "approved" ? "已冻结" : "草稿"} · 更新于 {new Date(choice.draft.updatedAt).toLocaleString()}</small></span><button className="secondary-button" onClick={() => openExistingFiftyoneCtoDraft(choice)} disabled={fiftyoneCtoDraftSaving}>进入编辑</button></li>)}</ul>
        <button className="text-button" onClick={() => setFiftyoneCtoEntryChoices(null)} disabled={fiftyoneCtoDraftSaving}>＋ 新建渠道稿</button>
      </section>
    </Modal>}
    {fiftyoneCtoDraftSource && !fiftyoneCtoEntryChoices && <Modal onClose={() => { if (!fiftyoneCtoDraftSaving) { setFiftyoneCtoDraftSource(undefined); setFiftyoneCtoDraft(undefined); setFiftyoneCtoPublishJob(undefined); setFiftyoneCtoEntryChoices(null); } }} disabled={fiftyoneCtoDraftSaving} title={`51CTO 渠道稿：${fiftyoneCtoDraftSource.title ?? fiftyoneCtoDraftSource.relativePath}`} wide>
      { <section className="csdn-channel-start"><label className="csdn-account-field">目标 51CTO 账号<select value={fiftyoneCtoDraftAccountId} onChange={(event) => setFiftyoneCtoDraftAccountId(event.target.value)} disabled={fiftyoneCtoDraftSaving}>{accounts.filter((account) => account.platform === "51cto").map((account) => <option key={account.id} value={account.id}>{account.displayName}</option>)}</select></label><fieldset className="csdn-generation-mode" disabled={fiftyoneCtoDraftSaving}><legend>生成方式</legend><label className={fiftyoneCtoDraftGenerationMode === "rewrite" ? "csdn-mode-option selected" : "csdn-mode-option"}><input type="radio" name="fiftyonecto-generation-mode" checked={fiftyoneCtoDraftGenerationMode === "rewrite"} onChange={() => setFiftyoneCtoDraftGenerationMode("rewrite")} /><span className="csdn-mode-title">阿文改写为 51CTO 调性</span><small>调用“平台稿改写”技能，生成一份独立渠道稿。</small></label><label className={fiftyoneCtoDraftGenerationMode === "source" ? "csdn-mode-option selected" : "csdn-mode-option"}><input type="radio" name="fiftyonecto-generation-mode" checked={fiftyoneCtoDraftGenerationMode === "source"} onChange={() => setFiftyoneCtoDraftGenerationMode("source")} /><span className="csdn-mode-title">直接使用主稿</span><small>不调用 AI，复制主稿正文作为渠道稿；仍会拦截公众号链接和其他禁止引流内容。</small></label></fieldset><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setFiftyoneCtoDraftSource(undefined)} disabled={fiftyoneCtoDraftSaving}>取消</button><button type="button" onClick={() => void generateFiftyoneCtoChannelDraft()} disabled={!fiftyoneCtoDraftAccountId || fiftyoneCtoDraftSaving}>{fiftyoneCtoDraftSaving ? (fiftyoneCtoDraftGenerationMode === "rewrite" ? "阿文正在改写…" : "正在复制主稿…") : fiftyoneCtoDraftGenerationMode === "rewrite" ? "生成 51CTO 渠道稿" : "使用主稿创建渠道稿"}</button></div></section>}
    </Modal>}
    {(publishProject || publishSource) && <Modal onClose={() => { setPublishProject(undefined); setPublishSource(undefined); }} disabled={saving || coverGenerating} closeOnBackdrop={false} title={`同步微信草稿：${publishProject?.topic ?? publishSource?.title ?? publishSource?.relativePath}`} eyebrow="第一步只创建草稿" wide>
      <p className="hint">这里仅确认文章设置并同步草稿，不再重复编辑账号、作者、摘要和封面。同步成功后请到公众号草稿箱进行手机预览。</p>
      <form onSubmit={createWechatDraft} className="profile-form">
        <div className="publish-readiness">
          <p className={publishAccountReady ? "ready" : "missing"}><strong>微信公众号</strong><span>{publishAccountReady ? selectedPublishAccount?.displayName : selectedPublishAccount ? `${selectedPublishAccount.displayName} 不是微信公众号` : "尚未选择微信公众号"}</span></p>
          <p className={publishCoverSource || publishThumbMediaId ? "ready" : "missing"}><strong>文章封面</strong><span>{publishCoverSource || publishThumbMediaId ? "已设置" : "尚未设置"}</span></p>
          <p className={publishAiCheckResult && !isHighAiDetectionResult(publishAiCheckResult, publishZhuqueReport) || publishAiOverrideReason.trim().length >= 5 ? "ready" : "missing"}><strong>AIGC 特征检测</strong><span>{publishAiCheckResult ? isHighAiDetectionResult(publishAiCheckResult, publishZhuqueReport) ? "AI 特征偏高，需要填写例外理由" : `${publishAiCheckTool === "contentany" ? "ContentAny" : "腾讯朱雀"} 已完成检测` : publishAiOverrideReason.trim().length >= 5 ? "已填写例外发布理由" : "尚未检测"}</span></p>
          <p className="ready"><strong>作者</strong><span>{publishAuthor || "未填写（允许）"}</span></p>
          <p className="ready"><strong>摘要</strong><span>{publishDigest ? `${publishDigest.length}/120 字` : "未填写（允许）"}</span></p>
          <p className="ready"><strong>微信留言</strong><span>{publishNeedOpenComment ? publishOnlyFansCanComment ? "已开启 · 仅关注者可留言" : "已开启 · 所有人可留言" : "已关闭"}</span></p>
          <p className="ready"><strong>微信后台选项</strong><span>{[publishIsAiGenerated ? "创作来源：内容由AI生成" : "", publishDeclareOriginal ? "申请原创" : "", publishEnableReward ? "开启赞赏" : "", publishCollectionName ? `加入合集：${publishCollectionName}` : ""].filter(Boolean).join(" · ") || "未设置（创建草稿后仍可在微信后台调整）"}</span></p>
        </div>
        <section className="publish-ai-check">
          <div className="detector-switch"><label>检测工具<select value={publishDetector} onChange={(event) => setPublishDetector(event.target.value as "zhuque" | "contentany")}><option value="zhuque">腾讯朱雀</option><option value="contentany">ContentAny</option></select></label><button type="button" className="secondary-button" onClick={() => void (publishDetector === "zhuque" ? runPublishZhuque() : runPublishContentAny())} disabled={publishAiCheckRunning || saving}>{publishAiCheckRunning ? "正在自动检测…" : publishDetector === "zhuque" ? "开始腾讯朱雀检测" : "开始 ContentAny 检测"}</button></div>
          <div><strong>发布前 AIGC 特征检测</strong><small>腾讯朱雀或 ContentAny 任一项完成即可。文渡会自动填入正文、触发检测并读取结果；仅在登录、验证码或页面变化时人工接管。</small></div>
          {publishZhuqueReport ? <ZhuqueReportView report={publishZhuqueReport} /> : publishAiCheckResult && <pre>{publishAiCheckResult}</pre>}
          {publishAiCheckResult && publishAiCheckTool === "zhuque" && <button type="button" className="text-button zhuque-original-button" onClick={() => void openZhuque()}>查看朱雀原始结果窗口</button>}
          {(!publishAiCheckResult || isHighAiDetectionResult(publishAiCheckResult, publishZhuqueReport)) && <label>例外发布理由<textarea value={publishAiOverrideReason} maxLength={1000} onChange={(event) => { publishAiOverrideReasonDirtyRef.current = true; setPublishAiOverrideReason(event.target.value); }} placeholder={publishAiCheckResult ? "检测结果 AI 特征偏高，但仍决定发布的原因" : "仅在任一检测暂时无法完成时填写"} /><small>{publishAiOverrideReason.length}/1000，至少填写 5 个字</small></label>}
        </section>
        {(!publishAccountReady || (!publishCoverSource && !publishThumbMediaId)) && <p className="error">发布信息不完整。请返回文章编辑页，在右侧“发布设置”中补充标红项目并保存。</p>}
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => void returnToPublishSettings()}>返回发布设置</button><button disabled={saving || publishAiCheckRunning || !publishAccountReady || (!publishCoverSource && !publishThumbMediaId) || (!publishAiCheckResult && publishAiOverrideReason.trim().length < 5) || (isHighAiDetectionResult(publishAiCheckResult, publishZhuqueReport) && publishAiOverrideReason.trim().length < 5)}>{saving ? "正在上传素材并创建草稿…" : "确认并创建微信草稿"}</button></div>
      </form>
    </Modal>}
    {correctingWechatJob && <Modal onClose={() => setCorrectingWechatJob(undefined)} disabled={wechatCorrectionSaving} closeOnBackdrop={false} title="人工校正微信状态" eyebrow="回执异常兜底">
      <form onSubmit={saveWechatStatusCorrection} className="profile-form status-correction-modal">
        <p className="hint">请先在公众号后台核对任务对应的草稿或发表记录。恢复草稿只会把已有草稿关联回任务，不会创建或发布草稿；公开发布仍需另行确认。</p>
        <div className="status-correction-warning"><strong>请先在公众号后台核实</strong><span>特别是群发任务，错误标记可能导致后续误判和重复发送。</span></div>
        <label>核实结果<select value={correctedWechatStatus} disabled={wechatCorrectionSaving} onChange={(event) => { const status = event.target.value as "draft_ready" | "published" | "failed" | "cancelled"; setCorrectedWechatStatus(status); if (status === "draft_ready") setWechatStatusReason(""); }}>
          {(correctingWechatJob.status !== "draft_creating" && !(correctingWechatJob.status === "needs_manual_reconciliation" && !correctingWechatJob.draftMediaId)) && <option value="published">已发布</option>}
          {(correctingWechatJob.status === "draft_creating" || (correctingWechatJob.status === "needs_manual_reconciliation" && !correctingWechatJob.draftMediaId)) && <option value="draft_ready">草稿已存在，恢复到此任务</option>}
          <option value="failed">{correctingWechatJob.draftMediaId ? "确认发布失败" : "确认微信未创建草稿"}</option><option value="cancelled">确认已取消</option>
        </select></label>
        {correctedWechatStatus === "draft_ready" && <label>微信草稿 media_id<input autoFocus value={correctedWechatDraftMediaId} disabled={wechatCorrectionSaving} onChange={(event) => { setCorrectedWechatDraftMediaId(event.target.value); setWechatCorrectionError(""); }} maxLength={256} placeholder="从已核实的微信草稿记录中填写" /><small>只绑定已有草稿；请确认标题和公众号账号匹配。</small></label>}
        <label>核实依据{correctedWechatStatus === "draft_ready" ? "（必填）" : "（可选）"}<textarea autoFocus={correctedWechatStatus !== "draft_ready"} value={wechatStatusReason} disabled={wechatCorrectionSaving} onChange={(event) => { setWechatStatusReason(event.target.value); setWechatCorrectionError(""); }} maxLength={500} placeholder={correctedWechatStatus === "draft_ready" ? "填写公众号账号、草稿标题及核对位置" : "例如：在公众号后台“发表记录”确认已发布，文章链接为……"} /><small>{wechatStatusReason.length}/500{correctedWechatStatus === "draft_ready" ? "，必填" : "，可留空"}</small></label>
        {wechatCorrectionError && <p className="error">{wechatCorrectionError}</p>}
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setCorrectingWechatJob(undefined)} disabled={wechatCorrectionSaving}>取消</button><button disabled={wechatCorrectionSaving}>{wechatCorrectionSaving ? "正在保存…" : "确认校正"}</button></div>
      </form>
    </Modal>}
    {correctingCsdnJob && <Modal onClose={() => setCorrectingCsdnJob(undefined)} disabled={csdnCorrectionSaving} closeOnBackdrop={false} title="人工校正 CSDN 状态" eyebrow="回执异常兜底">
      <form onSubmit={saveCsdnStatusCorrection} className="profile-form status-correction-modal">
        <p className="hint">如果你是在 CSDN 后台直接发布或取消了发布，核实结果后即可立即校正，无需等待。此操作不会再次调用发布接口。</p>
        <div className="status-correction-warning"><strong>请先在 CSDN 后台核实</strong><span>错误标记可能导致后续误判和重复发布。</span></div>
        <label>最终状态<select value={correctedCsdnStatus} disabled={csdnCorrectionSaving} onChange={(event) => setCorrectedCsdnStatus(event.target.value as "published" | "failed" | "cancelled")}><option value="published">已发布</option><option value="failed">发布失败</option><option value="cancelled">取消发布</option></select></label>
        <label>核实依据（可选）<textarea autoFocus value={csdnStatusReason} disabled={csdnCorrectionSaving} onChange={(event) => { setCsdnStatusReason(event.target.value); setCsdnCorrectionError(""); }} maxLength={500} placeholder="例如：在 CSDN 后台“内容管理”确认已发布，文章链接为……" /><small>{csdnStatusReason.length}/500，可留空</small></label>
        {csdnCorrectionError && <p className="error">{csdnCorrectionError}</p>}
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setCorrectingCsdnJob(undefined)} disabled={csdnCorrectionSaving}>取消</button><button disabled={csdnCorrectionSaving}>{csdnCorrectionSaving ? "正在保存…" : "确认校正"}</button></div>
      </form>
    </Modal>}
    {correctingCnblogsJob && <Modal onClose={() => setCorrectingCnblogsJob(undefined)} disabled={cnblogsCorrectionSaving} closeOnBackdrop={false} title="人工校正博客园状态" eyebrow="回执异常兜底">
      <form onSubmit={saveCnblogsStatusCorrection} className="profile-form status-correction-modal">
        <p className="hint">如果你在博客园后台直接发布或取消了发布，核实结果后即可立即校正，无需等待。此操作不会再次调用博客园接口。</p>
        <div className="status-correction-warning"><strong>请先在博客园后台核实</strong><span>错误标记可能导致后续误判和重复发布。</span></div>
        <label>最终状态<select value={correctedCnblogsStatus} disabled={cnblogsCorrectionSaving} onChange={(event) => setCorrectedCnblogsStatus(event.target.value as "published" | "failed" | "cancelled")}><option value="published">已发布</option><option value="failed">发布失败</option><option value="cancelled">取消发布</option></select></label>
        <label>核实依据（可选）<textarea autoFocus value={cnblogsStatusReason} disabled={cnblogsCorrectionSaving} onChange={(event) => { setCnblogsStatusReason(event.target.value); setCnblogsCorrectionError(""); }} maxLength={500} placeholder="例如：在博客园后台“随笔”确认已发布，文章链接为……" /><small>{cnblogsStatusReason.length}/500，可留空</small></label>
        {cnblogsCorrectionError && <p className="error">{cnblogsCorrectionError}</p>}
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setCorrectingCnblogsJob(undefined)} disabled={cnblogsCorrectionSaving}>取消</button><button disabled={cnblogsCorrectionSaving}>{cnblogsCorrectionSaving ? "正在保存…" : "确认校正"}</button></div>
      </form>
    </Modal>}
    {correctingJuejinJob && <Modal onClose={() => setCorrectingJuejinJob(undefined)} disabled={juejinCorrectionSaving} closeOnBackdrop={false} title="人工校正掘金状态" eyebrow="回执异常兜底">
      <form onSubmit={saveJuejinStatusCorrection} className="profile-form status-correction-modal">
        <p className="hint">如果你在掘金后台直接发布或删除了草稿，核实结果后即可立即校正，无需等待。此操作只校正文渡中的本地记录，不会调用掘金接口，也不会重新发布。</p>
        <div className="status-correction-warning"><strong>请先在掘金后台核实</strong><span>错误标记可能导致后续误判和重复发布。</span></div>
        <label>最终状态<select value={correctedJuejinStatus} disabled={juejinCorrectionSaving} onChange={(event) => setCorrectedJuejinStatus(event.target.value as "published" | "failed" | "cancelled")}><option value="published">已发布</option><option value="failed">发布失败</option><option value="cancelled">取消发布</option></select></label>
        <label>核实依据（可选）<textarea autoFocus value={juejinStatusReason} disabled={juejinCorrectionSaving} onChange={(event) => { setJuejinStatusReason(event.target.value); setJuejinCorrectionError(""); }} maxLength={500} placeholder="例如：掘金后台已删除该草稿，远端文章不存在" /><small>{juejinStatusReason.length}/500，可留空</small></label>
        {juejinCorrectionError && <p className="error">{juejinCorrectionError}</p>}
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setCorrectingJuejinJob(undefined)} disabled={juejinCorrectionSaving}>取消</button><button disabled={juejinCorrectionSaving}>{juejinCorrectionSaving ? "正在保存…" : "确认校正"}</button></div>
      </form>
    </Modal>}
    {correctingFiftyoneCtoJob && <Modal onClose={() => setCorrectingFiftyoneCtoJob(undefined)} disabled={fiftyoneCtoCorrectionSaving} closeOnBackdrop={false} title="人工校正 51CTO 状态" eyebrow="回执异常兜底">
      <form onSubmit={saveFiftyoneCtoStatusCorrection} className="profile-form status-correction-modal">
        <p className="hint">如果你在 51CTO 后台直接发布或删除了文章，核实结果后即可立即校正，无需等待。此操作只校正文渡中的本地记录，不会调用 51CTO 接口，也不会重新发布。</p>
        <div className="status-correction-warning"><strong>请先在 51CTO 后台核实</strong><span>错误标记可能导致后续误判和重复发布。</span></div>
        <label>最终状态<select value={correctedFiftyoneCtoStatus} disabled={fiftyoneCtoCorrectionSaving} onChange={(event) => setCorrectedFiftyoneCtoStatus(event.target.value as "published" | "failed" | "cancelled")}><option value="published">已发布</option><option value="failed">发布失败</option><option value="cancelled">取消发布</option></select></label>
        <label>核实依据（可选）<textarea autoFocus value={fiftyoneCtoStatusReason} disabled={fiftyoneCtoCorrectionSaving} onChange={(event) => { setFiftyoneCtoStatusReason(event.target.value); setFiftyoneCtoCorrectionError(""); }} maxLength={500} placeholder="例如：51CTO 后台已删除该文章，远端文章不存在" /><small>{fiftyoneCtoStatusReason.length}/500，可留空</small></label>
        {fiftyoneCtoCorrectionError && <p className="error">{fiftyoneCtoCorrectionError}</p>}
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setCorrectingFiftyoneCtoJob(undefined)} disabled={fiftyoneCtoCorrectionSaving}>取消</button><button disabled={fiftyoneCtoCorrectionSaving}>{fiftyoneCtoCorrectionSaving ? "正在保存…" : "确认校正"}</button></div>
      </form>
    </Modal>}
    {orphanedWechatJob && <Modal onClose={() => setOrphanedWechatJob(undefined)} disabled={saving} title="找不到本地文章" eyebrow="发布记录需要处理">
      <p>“{orphanedWechatJob.title}”对应的本地文章已经被删除，无法重新设置或同步。你可以保留这条记录用于追溯，也可以只删除这条发布记录。</p>
      <p className="hint">删除发布记录不会删除微信公众号中的草稿或已经发布的文章。</p>
      <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setOrphanedWechatJob(undefined)} disabled={saving}>保留记录</button><button type="button" className="danger-button" onClick={() => void deleteWechatJob()} disabled={saving}>{saving ? "正在删除…" : "删除记录"}</button></div>
    </Modal>}
    {publishCropImage && <CoverCropModal image={publishCropImage} aspectRatio={parsePromptAspectRatio(modelScopePrompt)} onCancel={() => setPublishCropImage(undefined)} onConfirm={saveCroppedPublishCover} />}

    {sourceModalOpen && <Modal onClose={() => setSourceModalOpen(false)} disabled={saving} closeOnBackdrop={false} title="配置文章库" eyebrow="先只读预览，再确认接入" wide>
      <label>内容源类型<select value={sourceType} onChange={(event) => { setSourceType(event.target.value as "vitepress" | "plain"); setSourceCandidatePreview(undefined); }}><option value="vitepress">VitePress 文章库</option><option value="plain">普通 Markdown 文章库</option></select></label>
      <p className="hint">{sourceType === "vitepress" ? "选择 VitePress 仓库中的 `docs` 文件夹；只会识别 `posts/文章标题/index.md` 为文章。预览不会更改目录或文章。" : "选择包含多个 `<文章目录>/index.md` 的本地目录；不会套用 posts/ 或 public/ 约定。预览不会更改目录或文章。"}</p>
      <form onSubmit={scanSource} className="source-form"><label>文章库路径<input autoFocus value={sourcePath} onChange={(event) => { setSourcePath(event.target.value); setSourceCandidatePreview(undefined); }} placeholder="例如：D:\\MySite\\docs" /></label><button type="button" className="secondary-button" onClick={() => void chooseDirectory()}>浏览…</button><button disabled={saving}>{saving ? "正在预览…" : "只读预览"}</button></form>
      {sourceCandidatePreview && <div className="scan-result"><p><strong>发现 {sourceCandidatePreview.articleCount} 篇文章</strong><br /><small>{sourceCandidatePreview.rootPath}</small></p>{sourceCandidatePreview.sitePageCount > 0 && <p className="hint compact-hint">已自动排除 {sourceCandidatePreview.sitePageCount} 个站点页、列表页或配置页，不会作为文章导入。</p>}{sourceCandidatePreview.warnings.map((warning) => <p className="error" key={warning}>{warning}</p>)}<ul className="preview-list">{sourceCandidatePreview.items.map((item) => <li key={item.relativePath}><span><strong>{item.title ?? item.relativePath}</strong><small>{item.relativePath}</small></span><em>{item.frontMatterKeys.length ? item.frontMatterKeys.join(" · ") : "无 Front Matter"}</em></li>)}</ul>{sourceCandidatePreview.truncated && <p className="hint">预览已截断，但文章总数已完整统计。</p>}<div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setSourceModalOpen(false)}>稍后再说</button><button type="button" onClick={() => void connectSource()} disabled={saving}>{saving ? "正在接入…" : "确认使用此文章库"}</button></div></div>}
      {sourcePreview && !sourceCandidatePreview && <p className="hint">当前已接入：{sourcePreview.rootPath}（{sourcePreview.articleCount} 篇文章）</p>}
    </Modal>}

    {projectModalOpen && <Modal onClose={() => setProjectModalOpen(false)} disabled={saving} closeOnBackdrop={false} title="新建文章" eyebrow="从想法到资料">
      <p className="hint">创作主题是唯一必填项；它决定文章要讨论什么。写作目标描述希望读者获得什么，两者不重复。创建后可立即联网补研，也可先创建草稿。</p>
      <form onSubmit={createProject} className="profile-form">
        <label>创作主题或想法<textarea autoFocus value={projectTopic} onChange={(event) => setProjectTopic(event.target.value)} placeholder="例如：我想写 AI Agent 如何改变个人开发者的工作流" /></label>
        <label>发布账号（可稍后选择）<select value={projectAccountId} onChange={(event) => setProjectAccountId(event.target.value)}><option value="">暂不选择</option>{accounts.map((account) => <option value={account.id} key={account.id}>{platformName(account.platform)} · {account.displayName}</option>)}</select></label>
        <label>写作目标（可选）<textarea value={projectObjective} onChange={(event) => setProjectObjective(event.target.value)} placeholder="希望读者看完理解、判断或完成什么？" /></label>
        <label>目标读者（可选）<textarea value={projectAudience} onChange={(event) => setProjectAudience(event.target.value)} placeholder="例如：需要低成本接入 AI 的个人开发者" /></label>
        <label>核心角度（可选）<textarea value={projectAngle} onChange={(event) => setProjectAngle(event.target.value)} placeholder="这篇文章独特的观点、切入角度或边界" /></label>
        <label>已有资料与想法（可选）<textarea value={projectSourceNotes} onChange={(event) => setProjectSourceNotes(event.target.value)} placeholder="粘贴笔记、数据、个人经历或写作要求；链接请填在下方。" /></label>
        <label>指定资料链接（可选，每行一条）<textarea value={projectSpecifiedSources} onChange={(event) => setProjectSpecifiedSources(event.target.value)} placeholder="https://example.com/required-source" /><small>联网补研时会获取这些链接；选择先创建草稿时会保留链接，等你开始补研后再处理。</small></label>
        <label>创建后如何开始<select value={projectCreationMode} onChange={(event) => setProjectCreationMode(event.target.value as typeof projectCreationMode)}>
          <option value="research">创建并联网补研（默认）</option>
          <option value="draft">仅创建草稿，稍后补资料</option>
        </select><small>仅创建草稿不会调用模型或获取外部资料；创建后可从工作台主动生成提纲或启动联网补研。</small></label>
        <label>调研深度<select value={projectResearchDepth} onChange={(event) => setProjectResearchDepth(event.target.value as typeof projectResearchDepth)}><option value="quick">快速核实：优先确认一个关键缺口</option><option value="balanced">均衡调研：覆盖核心事实和必要边界</option><option value="deep">深入研究：额外寻找经验、限制或反例</option></select><small>深度只控制联网补研的请求预算；是否足够由研究计划中的覆盖和缺口判断。</small></label>
        <label>文章标题（可选）<input value={projectTitle} onChange={(event) => setProjectTitle(event.target.value)} maxLength={120} placeholder="可先留空，后续可在“编辑创作方向”中让阿文推荐" /></label>
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setProjectModalOpen(false)} disabled={saving}>取消</button><button disabled={saving}>{saving ? "正在创建…" : projectCreationMode === "research" ? "创建并联网补研" : "仅创建草稿"}</button></div>
      </form>
    </Modal>}
    {briefProject && <Modal onClose={closeBrief} disabled={saving} closeOnBackdrop={false} title="确认创作方向" eyebrow="第二步：确认创作方向">{!brief ? <p>正在准备简报…</p> : <><p className="hint">{briefReadOnly ? "这篇文章已发布，创作方向仅供查看，不可修改。" : brief.generatedFromAccountProfile ? "这是根据已选账号定位生成的初始草稿，请补充和调整。" : "你可以继续完善这份已保存的简报。"}{briefReadOnly ? "" : " 保存后，阿文会默认联网补充资料，再生成文章提纲。"}</p><form onSubmit={briefReadOnly ? (event) => { event.preventDefault(); } : saveBrief} className="profile-form"><label>创作主题或想法<textarea autoFocus readOnly={briefReadOnly} value={brief.topic} onChange={(event) => changeBrief("topic", event.target.value)} maxLength={12000} placeholder="这篇文章想讨论的问题、判断或初始构思" /></label><label>写作目标<textarea readOnly={briefReadOnly} value={brief.objective} onChange={(event) => changeBrief("objective", event.target.value)} placeholder="希望这篇文章帮助读者完成什么？" /></label><label>目标读者<textarea readOnly={briefReadOnly} value={brief.audience} onChange={(event) => changeBrief("audience", event.target.value)} placeholder="这篇文章主要给谁看？" /></label><label>核心角度<textarea readOnly={briefReadOnly} value={brief.angle} onChange={(event) => changeBrief("angle", event.target.value)} placeholder="这篇文章独特的观点、切入角度或边界" /></label><label>已有资料与想法<textarea readOnly={briefReadOnly} value={brief.sourceNotes} onChange={(event) => changeBrief("sourceNotes", event.target.value)} placeholder="粘贴链接、笔记、数据、个人经历或必须参考的资料" /></label><label>正文篇幅<select disabled={briefReadOnly} value={brief.draftDepthPreference ?? "adaptive"} onChange={(event) => changeBrief("draftDepthPreference", event.target.value === "adaptive" ? null : event.target.value)}><option value="adaptive">由阿文按文章类型判断（指南默认详细）</option><option value="concise">精简</option><option value="standard">标准</option><option value="detailed">详细</option></select></label><p className="hint compact-hint">篇幅用于规划各章节要覆盖的内容，不会为了字数重复扩写。</p><label>文章标题<input readOnly={briefReadOnly} value={briefTitle} onChange={(event) => setBriefTitle(event.target.value)} maxLength={120} placeholder="可直接填写，或让阿文推荐" /></label>{!briefReadOnly && <div className="inline-actions"><button type="button" className="secondary-button" onClick={() => void suggestBriefTitles()} disabled={titleSuggesting}>{titleSuggesting ? "阿文正在推荐…" : "让阿文推荐标题"}</button></div>}{!briefReadOnly && historicalSeries.length > 0 && <p className="hint compact-hint">已用于推荐的历史系列：{historicalSeries.map((series) => `${series.name}（${series.count} 篇）`).join("、")}</p>}{!briefReadOnly && titleSuggestions.length > 0 && <div className="title-suggestion-list">{titleSuggestions.map((title) => <button type="button" className={briefTitle === title ? "selected-title-suggestion" : "secondary-button"} onClick={() => setBriefTitle(title)} key={title}>{title}</button>)}</div>}<div className="modal-actions"><button type="button" className="secondary-button" onClick={closeBrief} disabled={saving}>{briefReadOnly ? "关闭" : "稍后继续"}</button>{!briefReadOnly && <button disabled={saving}>{saving ? "正在保存…" : "保存简报"}</button>}</div></form></>}</Modal>}
    {researchProject && <section className="research-workspace-screen" role="region" aria-label={`联网资料：${researchProject.topic}`}>
      <header className="research-workspace-header"><div><p className="eyebrow">第三步：补充资料</p><h2>联网资料：{researchProject.topic}</h2><p className="hint compact-hint">研究计划、资料卡、缺口和运行历史集中在这里；完成后可返回创作方向或进入提纲。</p></div><button className="text-button" onClick={() => { if (!researchGenerating && !researchFollowingUp) returnToBriefFromResearch(); }} disabled={researchGenerating || researchFollowingUp}>返回创作方向</button></header>
      {research && <>
        <nav className="research-workspace-tools" aria-label="研究辅助工具">
          <button type="button" className={researchAuxiliaryPanel === "history" ? "active" : "secondary-button"} onClick={() => setResearchAuxiliaryPanel((current) => current === "history" ? null : "history")}>调研运行历史</button>
          <button type="button" className={researchAuxiliaryPanel === "refresh" ? "active" : "secondary-button"} onClick={() => setResearchAuxiliaryPanel((current) => current === "refresh" ? null : "refresh")}>时效刷新</button>
          <button type="button" className={researchAuxiliaryPanel === "correction" ? "active" : "secondary-button"} disabled={researchReadOnly} onClick={() => setResearchAuxiliaryPanel((current) => current === "correction" ? null : "correction")}>资料卡纠错</button>
        </nav>
        {researchAuxiliaryPanel && <section className="research-auxiliary-panel" aria-label="研究辅助面板">
          {researchAuxiliaryPanel === "history" && <ResearchHistoryPanel projectId={researchProject.id} refreshKey={research.updatedAt} onRetry={retryResearchTask} onArchive={archiveResearchTask} />}
          {researchAuxiliaryPanel === "refresh" && <section className="research-panel-content" aria-label="时效刷新"><h3>时效刷新</h3><p className="hint">只复核产品能力、价格、规则、版本和限额；既有资料与作者决定不会被覆盖。</p><button type="button" className="secondary-button" disabled={researchFollowingUp || researchReadOnly} onClick={() => void refreshResearch()}>刷新易变事实</button></section>}
          {researchAuxiliaryPanel === "correction" && !researchReadOnly && <ResearchCardCorrectionPanel sources={research.sources} onSplit={splitResearchSource} onMerge={mergeResearchSources} />}
        </section>}
      </>}
      <div className="research-workspace-content">
      {researchGenerating || researchFollowingUp ? <p className={researchProgressStalled ? "research-live-status stalled" : "research-live-status"} role="status">本轮调研已运行 {formatResearchElapsed(researchElapsedSeconds)} · {researchProgressStalled ? "超过 45 秒没有新进度，可能在等待来源响应；可暂停或停止" : "最近仍有进度更新"}</p> : null}
      {researchGenerating || researchFollowingUp ? <div className="generation-progress" role="status"><span className="loading-dot" aria-hidden="true" /><span>{researchStatus || "阿文正在检索官方与公开网页，并整理可追溯资料卡…"}</span>{researchTaskId && <button type="button" className="secondary-button" onClick={() => void cancelResearch()}>停止补研</button>}</div> : researchError ? <section className={`research-follow-up research-error-panel research-error-${researchFailureKind ?? "service"}`}><h3>{researchFailureKind === "verification" ? "需要完成网页验证" : researchFailureKind === "network" ? "联网连接失败" : "联网检索未完成"}</h3><p className="error" role="alert">{researchError}</p><p className="hint">{researchFailureKind === "verification" ? "请在“文渡 · 联网检索协助”窗口中完成登录、验证码或其他网页验证；完成后回到这里重试。" : researchFailureKind === "network" ? "这次失败发生在网络或 TLS 连接阶段，不代表资料丢失，也不一定需要网页验证。请稍后重试；如果反复出现，请检查检索代理设置。" : "本轮没有生成可保存的完整结果，已有资料卡和历史运行会保留。请稍后重试，或检查模型与联网配置。"}</p><div className="modal-actions"><button type="button" className="secondary-button" onClick={returnToBriefFromResearch}>返回创作方向</button>{researchTaskId && <button type="button" className="secondary-button" onClick={() => void retryResearchTask(researchTaskId)}>沿用原请求重试</button>}{researchTaskId && !researchPaused && <button type="button" className="secondary-button" onClick={() => void archiveResearchTask(researchTaskId)}>移除记录</button>}{researchFailureKind === "network" && <button type="button" className="secondary-button" onClick={() => { setResearchProject(undefined); setResearch(undefined); setResearchError(""); openResearchProxySettings(); }}>检查检索代理</button>}<button type="button" onClick={() => void openResearch(researchProject, true)}>{researchFailureKind === "verification" ? "完成验证后重试" : "重新连接"}</button></div></section> : !research ? <div className="generation-progress" role="status"><span className="loading-dot" aria-hidden="true" /><span>正在准备资料窗口…</span></div> : <>
        <p className="hint">{researchReadOnly ? "这篇文章已发布，以下资料仅供查看，不可修改。" : "AI 推荐不等于已采纳。只有你明确采纳的资料卡才会进入提纲、正文和事实检查；待核验、未采纳或拒绝的卡不会进入写作上下文。"}</p>
        {research.plan && <section className="research-plan"><h3>研究计划与覆盖</h3><p className="hint">调研深度：{research.plan.depth === "quick" ? "快速核实" : research.plan.depth === "deep" ? "深入研究" : "均衡调研"}。它只限制本轮执行预算，不代表资料已经足够。</p>{research.plan.execution?.maxRounds != null ? <p className="hint">本轮已使用 {research.plan.execution.rounds ?? 0}/{research.plan.execution.maxRounds} 次检索预算。</p> : <p className="hint">当前检索提供方未报告内部轮次；请以覆盖和缺口判断是否继续。</p>}<strong>要回答的问题</strong><ul>{research.plan.questions.map((question) => <li key={question}>{question}</li>)}</ul><strong>证据维度</strong><ul>{research.plan.evidenceDimensions.map((dimension) => <li key={dimension}>{dimension}</li>)}</ul><strong>已覆盖</strong><ul>{research.plan.covered.length ? research.plan.covered.map((item) => <li key={item}>{item}</li>) : <li>仍在收集可追溯资料。</li>}</ul><strong>仍有缺口</strong><ul>{research.plan.gaps.length ? research.plan.gaps.map((gap) => <li key={gap}>{gap}</li>) : <li>材料覆盖后仍需逐条核验正文和适用条件。</li>}</ul>{research.plan.partial && <p className="error">本次是部分调研结果；请围绕上述缺口继续补研或手工核验。</p>}<p className="hint">时效提醒：{research.plan.freshnessRisks.join(" ")} 冲突提醒：{research.plan.pendingConflicts.join(" ")}</p></section>}
        <section className="research-plan"><h3>补研结论</h3><pre>{research.planMarkdown}</pre></section>
        {research.specifiedSources.length > 0 && (researchGenerating || researchFollowingUp) && <p className={researchProgressStalled ? "research-live-status stalled" : "research-live-status"}>指定资料正在处理：已运行 {formatResearchElapsed(researchElapsedSeconds)} · {researchProgressStalled ? "超过 45 秒没有新进度，可能在等待来源响应" : "最近仍有进度更新"}</p>}
        {research.specifiedSources.length > 0 && <section className="research-sources"><h3>指定资料</h3><p className="hint">这些链接会自动抓取并尝试生成资料卡；抓取失败时才需要人工处理。是否进入写作仍由资料卡的作者决定控制。</p>{research.specifiedSources.map((source) => <article className="research-source-card" key={source.id}><strong>指定资料 · {source.status === "verified" ? "已获取" : source.status === "rejected" ? "不采用" : source.status === "failed" ? "获取失败" : "正在获取"}</strong><a href={source.url} target="_blank" rel="noreferrer" onMouseEnter={(event) => handleSourceLinkEnter(event, source.url)} onMouseLeave={handleSourceLinkLeave}>打开来源</a>{source.verificationNote && <p>{source.verificationNote}</p>}{source.failureReason && <p>获取失败：{source.failureReason}</p>}{source.status === "pending_manual_verification" && <small className="hint">系统正在抓取正文并生成资料卡，请稍候。</small>}</article>)}</section>}
        <section className="research-sources"><h3>资料卡</h3><p className="hint">搜索结果只用于发现候选；每张自动资料卡均附有正文核验摘录。相同主张的同质来源会合并显示。</p>{research.sources.map((source) => { const adoptionLabel = source.adoptionStatus === "adopted" ? "已采纳" : source.adoptionStatus === "rejected" ? "已拒绝" : source.adoptionStatus === "pending_verification" ? "待人工核验" : "待决定"; return <article className="research-source-card" key={source.id}><strong>{source.url.startsWith("manual://") ? "手工补录" : source.provenance ? "实验观察" : source.sourceType === "official" ? "官方" : "公开"} · {source.title}</strong><small className={`research-adoption-summary research-adoption-${source.adoptionStatus}`}><span>AI 推荐：推荐</span><span>作者决定：{adoptionLabel}</span></small>{!researchReadOnly && <div className="research-adoption-actions" role="group" aria-label={`作者决定：${source.title}`}><button type="button" className={source.adoptionStatus === "adopted" ? "research-adoption-button selected adopted" : "research-adoption-button"} aria-pressed={source.adoptionStatus === "adopted"} disabled={source.adoptionStatus === "adopted"} onClick={() => void updateResearchAdoption(source, "adopted")}>✓ 已采纳</button><button type="button" className={source.adoptionStatus === "pending_verification" ? "research-adoption-button selected pending" : "research-adoption-button"} aria-pressed={source.adoptionStatus === "pending_verification"} disabled={source.adoptionStatus === "pending_verification"} onClick={() => void updateResearchAdoption(source, "pending_verification")}>! 待核验</button><button type="button" className={source.adoptionStatus === "rejected" ? "research-adoption-button selected rejected" : "research-adoption-button"} aria-pressed={source.adoptionStatus === "rejected"} disabled={source.adoptionStatus === "rejected"} onClick={() => void updateResearchAdoption(source, "rejected")}>× 已拒绝</button></div>}{!source.url.startsWith("manual://") && !source.provenance && <a href={source.url} target="_blank" rel="noreferrer" onMouseEnter={(event) => handleSourceLinkEnter(event, source.url)} onMouseLeave={handleSourceLinkLeave}>打开来源</a>}{source.provenance && <small>执行记录：{source.provenance.executionRunId} · {source.provenance.targetType} / {source.provenance.runtime} · {source.provenance.artifacts.length} 个产物</small>}<p>{source.excerpt}</p><ul>{source.keyClaims.map((claim) => <li key={claim}>{claim}</li>)}</ul>{source.evidence && <><p><strong>可支持的主张：</strong>{source.evidence.claim}</p><p><strong>为什么值得看：</strong>{source.evidence.recommendation}</p><p><strong>质量与时效：</strong>{source.evidence.qualityReason} {source.evidence.freshness}</p><p><strong>证据边界：</strong>{source.evidence.boundary}</p><small>证据类型：{source.evidence.kind} · 已合并 {source.evidence.sourceUrls.length} 个同质来源</small><ul>{source.evidence.sourceUrls.map((url) => <li key={url}><a href={url} target="_blank" rel="noreferrer">{url}</a></li>)}</ul>{source.evidence.snapshots.map((snapshot) => <details key={snapshot.url}><summary>正文核验摘录 · {new Date(snapshot.capturedAt).toLocaleString()}</summary><p>{snapshot.excerpt}</p><small>SHA-256：{snapshot.sha256}</small></details>)}</>}<small>获取时间：{new Date(source.retrievedAt).toLocaleString()}</small></article>; })}</section>
        {!researchReadOnly && <section id="research-follow-up" className="research-follow-up"><div><h3>继续补研</h3><p className="hint">告诉阿文还缺什么：需要核查的事实、指定来源、时间范围、反例或不想采用的方向。原有资料不会被覆盖；本轮对话会出现在正文编辑器的“与阿文对话”最前面。</p></div><label>本轮调研深度<select value={researchDepth} onChange={(event) => setResearchDepth(event.target.value as typeof researchDepth)} disabled={researchFollowingUp}><option value="quick">快速核实</option><option value="balanced">均衡调研</option><option value="deep">深入研究</option></select><small>只改变执行预算；若计划仍有缺口，结果会明确标为部分调研。</small></label><textarea id="research-follow-up-input" value={researchFollowUp} onChange={(event) => setResearchFollowUp(event.target.value)} maxLength={4000} disabled={researchFollowingUp} placeholder="例如：重点核查 NVIDIA Build 当前免费模型、调用限制和是否需要绑定付款方式；优先官方文档。" /><textarea value={researchSpecifiedSources} onChange={(event) => setResearchSpecifiedSources(event.target.value)} maxLength={80000} disabled={researchFollowingUp} placeholder="新增指定资料链接（可选，每行一条）" /><div className="inline-actions"><button type="button" className="secondary-button" onClick={() => void continueResearch()} disabled={(!researchFollowUp.trim() && !researchSpecifiedSources.trim()) || researchFollowingUp}>{researchFollowingUp ? "阿文正在补研…" : researchFollowUp.trim() ? "让阿文继续补研" : "获取资料并生成卡片"}</button><small>{researchFollowUp.length}/4000</small></div></section>}
        {!researchReadOnly && <section className="research-follow-up"><div><h3>手工补录资料卡</h3><p className="hint">如果你已经查到可靠资料，可以直接补录；保存后默认纳入后续提纲和正文。链接与指定资料一致时，会以这条摘要完成该链接的人工核验。</p></div><input value={manualSourceTitle} onChange={(event) => setManualSourceTitle(event.target.value)} maxLength={200} placeholder="资料标题（必填）" disabled={researchFollowingUp} /><input value={manualSourceUrl} onChange={(event) => setManualSourceUrl(event.target.value)} maxLength={1000} placeholder="来源链接（可选；没有链接可留空）" disabled={researchFollowingUp} /><textarea value={manualSourceExcerpt} onChange={(event) => setManualSourceExcerpt(event.target.value)} maxLength={8000} disabled={researchFollowingUp} placeholder="资料摘要或原文摘录（必填）" /><textarea value={manualSourceClaims} onChange={(event) => setManualSourceClaims(event.target.value)} maxLength={4000} placeholder="关键结论，每行一条（可选）" /><div className="inline-actions"><button type="button" className="secondary-button" onClick={() => void addManualResearchSource()} disabled={!manualSourceTitle.trim() || !manualSourceExcerpt.trim() || researchFollowingUp}>保存资料卡</button></div></section>}
        {!researchReadOnly && (researchProject.outlineReady || researchProject.outlineDraftReady) && <p className="hint compact-hint">已有提纲（{researchProject.outlineReady ? "已确认" : "草稿"}），下方「编辑提纲」只打开它，不会重新生成；若要在提纲里吸收本次新采纳的资料，请使用「按已选资料重新生成提纲」。重新生成后确认前不会覆盖旧提纲，也可在提纲编辑器里「恢复原提纲」。</p>}
        {!researchReadOnly && <div className="research-title-edit-row"><span className="research-title-label">文章标题</span><strong className="research-title-value">{researchProject.topic}</strong><button type="button" className="research-title-edit-button" onClick={() => openTitleEdit(researchProject)}>修改标题</button></div>}
        <div className="modal-actions research-primary-actions">{researchReadOnly ? <button type="button" className="secondary-button" onClick={() => { setResearchProject(undefined); setResearch(undefined); }}>关闭</button> : <><button type="button" className="secondary-button" onClick={returnToBriefFromResearch}>返回创作方向</button><button disabled={researchFollowingUp} onClick={() => { const project = researchProject; setResearchProject(undefined); setResearch(undefined); void openOutline(project); }}>{researchProject.outlineReady ? "编辑提纲" : researchProject.outlineDraftReady ? "继续编辑提纲草稿" : "用已选资料生成提纲"}</button>{(researchProject.outlineReady || researchProject.outlineDraftReady) && <button type="button" className="secondary-button" disabled={researchFollowingUp} onClick={() => { if (window.confirm(`将按最新已采纳资料重新生成提纲。当前提纲（${researchProject.outlineReady ? "已确认" : "草稿"}）在确认新提纲前不会被覆盖；生成后可在提纲编辑器里「恢复原提纲」撤销。是否继续？`)) { const project = researchProject; setResearchProject(undefined); setResearch(undefined); void regenerateOutline(project); } }}>按已选资料重新生成提纲</button>}</>}</div>
      </>}
      </div>
    </section>}
    {titleEditProject && <Modal priority className="title-edit-modal" onClose={closeTitleEdit} disabled={titleEditSuggesting} closeOnBackdrop={false} title="修改文章标题" eyebrow="第三步：补充资料">
      <div className="title-edit-body">
        <p className="title-edit-note">标题会同步更新文章列表与文章目录；若已生成提纲，提纲内的一级标题可在打开提纲后调整。</p>
        <label className="title-edit-field"><span className="title-edit-field-heading"><span>文章标题</span><small>{titleEditText.length}/120</small></span><input autoFocus value={titleEditText} onChange={(event) => setTitleEditText(event.target.value)} maxLength={120} placeholder="可直接填写，或让阿文推荐" /></label>
        <div className="title-edit-suggest-row"><button type="button" className="ai-action-button" onClick={() => void suggestResearchTitle()} disabled={titleEditSuggesting}>{titleEditSuggesting ? "阿文正在推荐…" : "让阿文推荐标题"}</button><small className="hint">推荐结果是候选，点击后才会填入上方标题。</small></div>
        {titleEditSuggestions.length > 0 && <ul className="title-candidate-list">{titleEditSuggestions.map((title) => <li key={title}><button type="button" className={title === titleEditText ? "title-candidate selected" : "title-candidate"} onClick={() => setTitleEditText(title)}><span>{title}</span><small>{title === titleEditText ? "已填入" : "填入"}</small></button></li>)}</ul>}
      </div>
      <div className="modal-actions"><button type="button" className="secondary-button" onClick={closeTitleEdit}>取消</button><button disabled={!titleEditText.trim()} onClick={() => void saveTitleEdit()}>{titleEditText.trim() && titleEditText.trim() !== titleEditProject.topic ? "保存标题" : "保存"}</button></div>
    </Modal>}
    {outlineProject && <Modal className="outline-modal" onClose={() => { outlineAbortRef.current?.abort(); setOutlineProject(undefined); setOutline(undefined); setOutlineGenerationStatus(""); }} disabled={saving || outlineRefining} closeOnBackdrop={false} title={`文章提纲：${outlineProject.topic}`} eyebrow="第四步：审核文章结构" wide>
      {!outline ? <p>正在准备提纲…</p> : <>
        <p className="hint">{outlineReadOnly ? "这篇文章已发布，提纲仅供查看，不可编辑。" : outlineGenerating ? "阿文正在生成并独立评审提纲；评审结束后才会显示候选内容。" : outlineHasDraft ? "这是上次暂存的提纲草稿，请继续编辑；点击确认后才会标记为“提纲已就绪”。" : outline.generatedFromBrief ? "这是阿文根据账号定位、创作简报和已选资料生成并评审的提纲。请审核论证方向和文章结构。" : "你可以继续编辑已保存的提纲。"}</p>
        {outlineGenerating && <div className="generation-progress" role="status"><span className="loading-dot" aria-hidden="true" /> <span>{outlineGenerationStatus || "AI 正在生成…"}</span></div>}
        {!outlineGenerating && <GenerationReviewSummary review={outline.generationReview} subject="提纲" onReReview={() => void reviewOutline()} disabled={outlineReadOnly || outlineGenerating || outlineRefining} />}
        <form onSubmit={saveOutline} className="profile-form">
          <label>文章提纲</label>
          {outlineGenerating && !outline.markdown.trim() ? <div className="generation-placeholder">正在生成和评审提纲。通过评审或明确列出待处理项后会显示结果。</div> : outlineEditorMode === "markdown" ? <div className="markdown-editor-shell"><div className="markdown-mode-toolbar editor-mode-switch" aria-label="编辑模式"><button type="button" className="editor-mode-icon" title="切换到所见即所得编辑" aria-label="切换到所见即所得编辑" onClick={switchOutlineToVisual}>✎</button><button type="button" className="active editor-mode-icon" title="当前：Markdown 原文" aria-label="当前：Markdown 原文">{"</>"}</button></div><textarea ref={outlineMarkdownSourceRef} className="markdown-source-editor" value={outline.markdown} readOnly={outlineReadOnly} onChange={(event) => setOutline((current) => current ? { ...current, markdown: event.target.value, generationReview: current.generationReview ? { ...current.generationReview, stale: true } : undefined } : current)} spellCheck={false} /></div> : <Suspense fallback={<p className="hint">正在打开可视化编辑器…</p>}><VisualMarkdownEditor value={outline.markdown} assetContextId={outlineProject.id} readOnly={outlineReadOnly} onSwitchToMarkdown={switchOutlineToMarkdown} onChange={(markdown) => setOutline((current) => current ? { ...current, markdown, generationReview: current.generationReview ? { ...current.generationReview, stale: true } : undefined } : current)} /></Suspense>}
          {!outlineReadOnly && !outlineGenerating && <section className="outline-refinement-panel"><div><h3>和阿文一起优化</h3><p className="hint compact-hint">标题优化会生成候选供你选择；结构优化会展示相对当前提纲的逐行差异。任何建议都不会自动覆盖当前内容。</p></div><div className="outline-refinement-mode" role="tablist" aria-label="优化内容"><button type="button" role="tab" aria-selected={outlineRefinementMode === "structure"} className={outlineRefinementMode === "structure" ? "active" : "secondary-button"} onClick={() => { setOutlineRefinementMode("structure"); setOutlineTitleSuggestions([]); }}>优化提纲结构</button><button type="button" role="tab" aria-selected={outlineRefinementMode === "title"} className={outlineRefinementMode === "title" ? "active" : "secondary-button"} onClick={() => { setOutlineRefinementMode("title"); setOutlineRefinementProposal(undefined); }}>优化文章标题</button></div>{outlineRefinementMode === "title" && <p className="hint compact-hint">当前标题：{leadingMarkdownTitle(outline?.markdown) || outlineProject?.topic || "未设置"}。选择候选后会同步更新提纲一级标题，保存提纲时才会正式更新文章标题。</p>}<textarea value={outlineRefinementInstruction} onChange={(event) => setOutlineRefinementInstruction(event.target.value)} maxLength={4000} placeholder={outlineRefinementMode === "title" ? "例如：更突出实际使用场景，面向个人开发者" : "例如：压缩成 5 个章节，保留第二章的实战案例"} disabled={outlineRefining || outlineTitleSuggesting} /><div className="inline-actions"><button type="button" className="secondary-button" onClick={() => void ((outlineRefinementMode === "title" || isTitleOnlyInstruction(outlineRefinementInstruction)) ? suggestOutlineTitles() : refineOutline())} disabled={outlineRefining || outlineTitleSuggesting || !outlineRefinementInstruction.trim()}>{outlineRefining || outlineTitleSuggesting ? "阿文正在分析…" : outlineRefinementMode === "title" || isTitleOnlyInstruction(outlineRefinementInstruction) ? "生成标题候选" : "生成修改建议"}</button>{outlinePreviousMarkdown !== undefined && <button type="button" className="secondary-button" onClick={undoOutlineRefinement}>{outlineRegenerated ? "恢复原提纲（重新生成前）" : "撤销上次应用"}</button>}</div>{outlineRefinementMode === "title" && outlineTitleSuggestions.length > 0 && <div className="outline-refinement-proposal"><h4>标题候选</h4><div className="title-suggestion-list">{outlineTitleSuggestions.map((title) => <button type="button" className="secondary-button" onClick={() => applyOutlineTitle(title)} key={title}>{title} · 采用此标题并继续编辑</button>)}</div></div>}{outlineRefinementMode === "structure" && outlineRefinementProposal && <div className="outline-refinement-proposal"><div className="outline-refinement-proposal-heading"><h4>修改差异预览</h4><span>左侧编号为原提纲，右侧编号为建议</span></div>{outline && outlineRefinementBaseMarkdown !== undefined && outline.markdown !== outlineRefinementBaseMarkdown && <p className="outline-diff-stale" role="alert">生成建议后，原提纲又发生了修改。为避免覆盖你的新内容，请重新生成修改建议。</p>}<MarkdownDiffPreview before={outlineRefinementBaseMarkdown ?? outline?.markdown ?? ""} after={outlineRefinementProposal} /><div className="inline-actions"><button type="button" className="secondary-button" onClick={discardOutlineRefinement}>放弃建议</button><button type="button" onClick={applyOutlineRefinement} disabled={!outline || outlineRefinementBaseMarkdown === undefined || outline.markdown !== outlineRefinementBaseMarkdown}>应用建议</button></div></div>}</section>}
          <div className="modal-actions">{outlineReadOnly ? <button type="button" className="secondary-button" onClick={() => { outlineAbortRef.current?.abort(); setOutlineProject(undefined); setOutline(undefined); setOutlineGenerationStatus(""); }}>关闭</button> : <>{outlineGenerating && <button type="button" className="secondary-button" onClick={() => outlineAbortRef.current?.abort()}>停止生成</button>}<button type="button" className="secondary-button" onClick={() => void saveOutlineDraft()} disabled={saving || outlineGenerating || !outline.markdown.trim()} title={outlineGenerating ? "提纲生成完成后即可保存草稿" : !outline.markdown.trim() ? "提纲内容为空，暂时无法保存" : undefined}>保存提纲草稿</button><button type="button" className="secondary-button" onClick={() => { outlineAbortRef.current?.abort(); setOutlineProject(undefined); setOutline(undefined); setOutlineGenerationStatus(""); }} disabled={saving}>放弃本次修改</button><button disabled={saving || outlineGenerating || !outline.markdown.trim() || outlineReviewBlocked}>{saving ? "正在保存…" : "确认提纲并标记为已就绪"}</button></>}</div>
        </form>
      </>}
    </Modal>}
  </main>
  {sourceLinkTip && createPortal((
    <div
      ref={sourceLinkTipRef}
      className={`source-link-tip source-link-tip-${sourceLinkTip.side}`}
      style={{ position: "fixed", left: sourceLinkTip.x, top: sourceLinkTip.y, zIndex: 9999 }}
      role="tooltip"
    >{sourceLinkTip.url}</div>
  ), document.body)}
  </div>;
}

function ResearchHistoryPanel({ projectId, refreshKey, onRetry, onArchive }: { projectId: string; refreshKey: string | null; onRetry: (taskId: string) => Promise<void> | void; onArchive: (taskId: string) => Promise<void> | void }) {
  const [runs, setRuns] = useState<ResearchRun[]>([]);
  const [tasks, setTasks] = useState<ResearchTask[]>([]);
  const [retryingTaskId, setRetryingTaskId] = useState<string>();
  const [archivingTaskId, setArchivingTaskId] = useState<string>();
  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      request<{ items: ResearchRun[] }>(`/content-projects/${projectId}/research/runs`),
      request<{ items: ResearchTask[] }>(`/content-projects/${projectId}/research/tasks`)
    ]).then(([runResult, taskResult]) => {
      if (cancelled) return;
      setRuns(runResult.items);
      setTasks(taskResult.items);
    }).catch(() => {
      if (!cancelled) { setRuns([]); setTasks([]); }
    });
    return () => { cancelled = true; };
  }, [projectId, refreshKey]);
  const unfinishedTasks = tasks.filter((task) => !["completed", "completed_with_warnings"].includes(task.status));
  const statusLabel: Record<ResearchTask["status"], string> = { queued: "排队中", running: "进行中", waiting_user: "等待处理", paused: "已暂停", completed: "已完成", completed_with_warnings: "已完成（有提醒）", failed: "失败", cancelled: "已取消" };
  const retryTask = async (taskId: string) => {
    setRetryingTaskId(taskId);
    try { await onRetry(taskId); } finally { setRetryingTaskId(undefined); }
  };
  const archiveTask = async (taskId: string) => {
    setArchivingTaskId(taskId);
    try { await onArchive(taskId); } finally { setArchivingTaskId(undefined); }
  };
  return <div className="research-panel-content">
    <h3>调研运行历史</h3><p className="hint">已完成运行是不可变快照；失败或取消的运行会保留原始要求和错误，可沿用原请求重试。</p>
    {unfinishedTasks.length > 0 && <section className="research-history-tasks"><h4>未完成运行</h4>{unfinishedTasks.map((task) => <article className={`research-history-task research-history-task-${task.status}`} key={task.id}><div className="research-history-task-heading"><strong>{task.request.kind === "refresh" ? "时效刷新" : task.kind === "follow_up" ? "继续补研" : "初始调研"}</strong><span>{statusLabel[task.status]} · {new Date(task.updatedAt).toLocaleString()}</span></div><p>{task.request.message?.trim() || (task.kind === "generate" ? "根据创作简报开始初始调研" : "未记录补研要求")}</p>{task.lastError && <small className="error">失败原因：{task.lastError}</small>}{task.lastCheckpoint && <small>检查点：{task.lastCheckpoint}</small>}{(task.status === "failed" || task.status === "cancelled") && <div className="inline-actions"><button type="button" className="secondary-button" onClick={() => void retryTask(task.id)} disabled={retryingTaskId === task.id || archivingTaskId === task.id}>{retryingTaskId === task.id ? "正在重新排队…" : "沿用原请求重试"}</button><button type="button" className="secondary-button" onClick={() => void archiveTask(task.id)} disabled={retryingTaskId === task.id || archivingTaskId === task.id}>{archivingTaskId === task.id ? "正在移除…" : "移除记录"}</button></div>}</article>)}</section>}
    <section className="research-history-completed"><h4>已完成运行</h4>{runs.length ? runs.map((run) => <details key={run.id}><summary>{run.kind === "refresh" ? "时效刷新" : run.kind === "follow_up" ? "继续补研" : "初始调研"} · {new Date(run.createdAt).toLocaleString()}</summary><p>{run.research.planMarkdown}</p><small>{run.research.sources.length} 张资料卡；采纳决定已随本次快照保留。</small>{run.research.sources.map((source) => <article key={source.id}><strong>{source.title}</strong><br /><a href={source.url} target="_blank" rel="noreferrer">{source.url}</a><br /><small>作者决定：{source.adoptionStatus} · 获取：{new Date(source.retrievedAt).toLocaleString()}</small>{source.evidence?.snapshots.map((snapshot) => <details key={`${source.id}-${snapshot.url}`}><summary>正文快照 · {new Date(snapshot.capturedAt).toLocaleString()}</summary><p>{snapshot.excerpt}</p><small>SHA-256：{snapshot.sha256}</small></details>)}{source.adoptionHistory?.length ? <small>合并前决定：{source.adoptionHistory.map((decision) => `${decision.title}（${decision.adoptionStatus}）`).join("、")}</small> : null}</article>)}{run.research.specifiedSources.map((source) => <small key={source.id}>指定来源：{source.url} · {source.status}</small>)}</details>) : <small>尚无已完成的历史运行。</small>}</section>
  </div>;
}

function ResearchCardCorrectionPanel({
  sources,
  onSplit,
  onMerge
}: {
  sources: ResearchSource[];
  onSplit: (source: ResearchSource) => Promise<void>;
  onMerge: (target: ResearchSource, source: ResearchSource) => Promise<void>;
}) {
  const [sourceId, setSourceId] = useState("");
  const [targetId, setTargetId] = useState("");
  const source = sources.find((item) => item.id === sourceId);
  const target = sources.find((item) => item.id === targetId);
  return <div className="research-panel-content">
    <h3>资料卡纠错</h3><p className="hint">卡片聚合不准确时可拆分，或将同一主张合并；会保留来源和作者决定。</p>
    <select value={sourceId} onChange={(event) => setSourceId(event.target.value)}><option value="">选择资料卡</option>{sources.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</select>
    <div className="inline-actions"><button type="button" className="secondary-button" disabled={!source || (source.evidence?.snapshots.length ?? 0) < 2} onClick={() => source && void onSplit(source)}>拆分来源</button></div>
    <select value={targetId} onChange={(event) => setTargetId(event.target.value)}><option value="">合并到哪张卡</option>{sources.filter((item) => item.id !== sourceId).map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</select>
    <div className="inline-actions"><button type="button" className="secondary-button" disabled={!source || !target} onClick={() => source && target && void onMerge(target, source)}>合并资料卡</button></div>
  </div>;
}

function leadingMarkdownTitle(markdown: string | undefined): string {
  return markdown?.match(/^\s*#\s+([^\r\n]+)\s*$/m)?.[1]?.trim() ?? "";
}

function isTitleOnlyInstruction(instruction: string): boolean {
  return /标题|题目/.test(instruction) && !/章节|结构|顺序|要点|论证/.test(instruction);
}
