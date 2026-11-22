import { FormEvent, useEffect, useRef, useState } from "react";
import { request, streamGeneration } from "../api";
import { markdownTitle, parseZhuqueReport } from "../utils";
import { bestWechatJob, csdnJobCanConfirm, csdnJobCanCorrect, csdnJobLabel, cnblogsJobLabel, defaultCorrectionStatus, juejinJobLabel, wechatJobLabel, fiftyoneCtoJobLabel, fiftyoneCtoJobCanStart, fiftyoneCtoJobCanCorrect } from "../publish-labels";
import { resolveArticleImageUrl } from "../markdown-preview";
import type { AccountPlatform, ChannelRow, CnblogsChannelDraft, CnblogsPublishJob, CnblogsPublishOptions, ContentSourceArticle, CsdnChannelDraft, CsdnPublishJob, FiftyoneCtoChannelDraft, FiftyoneCtoPublishJob, FiftyoneCtoPublishOptions, JuejinChannelDraft, JuejinPublishJob, JuejinPublishOptions, MediaAccount, WechatPublishJob } from "../types";
import type { UseWorkbenchReturn } from "./useWorkbench";

export interface UseChannelOperationsParams {
  accounts: MediaAccount[];
  setAccounts: (value: MediaAccount[]) => void;
  loadAccounts: () => Promise<void>;
  loadProjects: () => Promise<void>;
  refreshSourcePreview: () => Promise<import("../types").ContentSourcePreview | undefined>;
  saving: boolean;
  setError: (value: string) => void;
  setNotice: (value: string) => void;
  setActiveView: (value: "dashboard" | "library" | "publish" | "skills" | "accounts" | "logs" | "help") => void;
  wechatJobs: WechatPublishJob[];
  setWechatJobs: (value: WechatPublishJob[]) => void;
  wb: UseWorkbenchReturn;
}

// 渠道业务域：CSDN / 博客园 / 掘金三平台渠道草稿与发布作业
export function useChannelOperations(params: UseChannelOperationsParams) {
  const {
    accounts, setAccounts, loadAccounts, loadProjects, refreshSourcePreview,
    saving, setError, setNotice, setActiveView, wechatJobs, setWechatJobs, wb
  } = params;
  const {
    sourceModalOpen,
    setSourceModalOpen,
    sourcePath,
    setSourcePath,
    sourcePreview,
    setSourcePreview,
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
    outlineGenerating,
    setOutlineGenerating,
    outlineGenerationStatus,
    setOutlineGenerationStatus,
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
    researchGenerating,
    setResearchGenerating,
    researchFollowUp,
    setResearchFollowUp,
    researchFollowingUp,
    setResearchFollowingUp,
    researchStatus,
    setResearchStatus,
    researchError,
    setResearchError,
    draftProject,
    setDraftProject,
    draft,
    setDraft,
    draftGenerating,
    setDraftGenerating,
    draftGenerationStatus,
    setDraftGenerationStatus,
    draftAbortRef,
    setDraftAbortRef,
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
    continueResearch,
    generateOutline,
    openOutline,
    switchOutlineToMarkdown,
    switchOutlineToVisual,
    saveOutline,
    openDraft,
    saveDraft,
    openReview,
    openZhuque,
    runZhuque,
    saveReview,
    optimizeDraft
  } = wb;
  const [wechatJobsRefreshing, setWechatJobsRefreshing] = useState(false);
  const [wechatJobsRefreshedAt, setWechatJobsRefreshedAt] = useState<Date>();
  const [correctingWechatJob, setCorrectingWechatJob] = useState<WechatPublishJob>();
  const [orphanedWechatJob, setOrphanedWechatJob] = useState<WechatPublishJob>();
  const [correctedWechatStatus, setCorrectedWechatStatus] = useState<"draft_ready" | "published" | "failed" | "cancelled">("published");
  const [correctedWechatDraftMediaId, setCorrectedWechatDraftMediaId] = useState("");
  const [wechatStatusReason, setWechatStatusReason] = useState("");
  const [wechatCorrectionSaving, setWechatCorrectionSaving] = useState(false);
  const [wechatCorrectionError, setWechatCorrectionError] = useState("");
  const [correctingCsdnJob, setCorrectingCsdnJob] = useState<CsdnPublishJob>();
  const [correctedCsdnStatus, setCorrectedCsdnStatus] = useState<"published" | "failed" | "cancelled">("published");
  const [csdnStatusReason, setCsdnStatusReason] = useState("");
  const [csdnCorrectionSaving, setCsdnCorrectionSaving] = useState(false);
  const [csdnCorrectionError, setCsdnCorrectionError] = useState("");
  const [csdnDraftSource, setCsdnDraftSource] = useState<ContentSourceArticle>();
  const [csdnDraftAccountId, setCsdnDraftAccountId] = useState("");
  const [csdnDraftGenerationMode, setCsdnDraftGenerationMode] = useState<"rewrite" | "source">("source");
  const [csdnDraft, setCsdnDraft] = useState<CsdnChannelDraft>();
  const [csdnDraftSaving, setCsdnDraftSaving] = useState(false);
  const [csdnPublishJob, setCsdnPublishJob] = useState<CsdnPublishJob>();
  const [csdnDrafts, setCsdnDrafts] = useState<CsdnChannelDraft[]>([]);
  const [csdnJobs, setCsdnJobs] = useState<CsdnPublishJob[]>([]);
  const [csdnEntryChoices, setCsdnEntryChoices] = useState<Array<{ draft: CsdnChannelDraft; accountName: string; job?: CsdnPublishJob }> | null>(null);
  const [cnblogsDrafts, setCnblogsDrafts] = useState<CnblogsChannelDraft[]>([]);
  const [cnblogsJobs, setCnblogsJobs] = useState<CnblogsPublishJob[]>([]);
  const [cnblogsDraft, setCnblogsDraft] = useState<CnblogsChannelDraft | undefined>(undefined);
  const [cnblogsPublishJob, setCnblogsPublishJob] = useState<CnblogsPublishJob | undefined>(undefined);
  const [cnblogsDraftSource, setCnblogsDraftSource] = useState<{ relativePath: string; title: string | null } | undefined>(undefined);
  const [cnblogsDraftAccountId, setCnblogsDraftAccountId] = useState("");
  const [cnblogsDraftGenerationMode, setCnblogsDraftGenerationMode] = useState<"rewrite" | "source">("source");
  const [cnblogsDraftSaving, setCnblogsDraftSaving] = useState(false);
  const [cnblogsEntryChoices, setCnblogsEntryChoices] = useState<Array<{ draft: CnblogsChannelDraft; accountName: string; job?: CnblogsPublishJob }> | null>(null);
  const [correctingCnblogsJob, setCorrectingCnblogsJob] = useState<CnblogsPublishJob | undefined>(undefined);
  const [correctedCnblogsStatus, setCorrectedCnblogsStatus] = useState<"published" | "failed" | "cancelled">("published");
  const [cnblogsStatusReason, setCnblogsStatusReason] = useState("");
  const [cnblogsCorrectionSaving, setCnblogsCorrectionSaving] = useState(false);
  const [cnblogsCorrectionError, setCnblogsCorrectionError] = useState("");
  const [juejinDrafts, setJuejinDrafts] = useState<JuejinChannelDraft[]>([]);
  const [juejinJobs, setJuejinJobs] = useState<JuejinPublishJob[]>([]);
  const [juejinDraft, setJuejinDraft] = useState<JuejinChannelDraft | undefined>(undefined);
  // 镜像最新 juejinDraft，供轮询回调读取而不依赖闭包里的旧值。
  const juejinDraftRef = useRef<JuejinChannelDraft | undefined>(undefined);
  juejinDraftRef.current = juejinDraft;
  const [juejinPublishJob, setJuejinPublishJob] = useState<JuejinPublishJob | undefined>(undefined);
  const [juejinDraftSource, setJuejinDraftSource] = useState<{ relativePath: string; title: string | null } | undefined>(undefined);
  const [juejinDraftAccountId, setJuejinDraftAccountId] = useState("");
  const [juejinDraftGenerationMode, setJuejinDraftGenerationMode] = useState<"rewrite" | "source">("source");
  const [juejinDraftSaving, setJuejinDraftSaving] = useState(false);
  const [juejinEntryChoices, setJuejinEntryChoices] = useState<Array<{ draft: JuejinChannelDraft; accountName: string; job?: JuejinPublishJob }> | null>(null);
  const [correctingJuejinJob, setCorrectingJuejinJob] = useState<JuejinPublishJob | undefined>(undefined);
  const [correctedJuejinStatus, setCorrectedJuejinStatus] = useState<"published" | "failed" | "cancelled">("published");
  const [juejinStatusReason, setJuejinStatusReason] = useState("");
  const [juejinCorrectionSaving, setJuejinCorrectionSaving] = useState(false);
  const [juejinCorrectionError, setJuejinCorrectionError] = useState("");
  const [fiftyoneCtoDrafts, setFiftyoneCtoDrafts] = useState<FiftyoneCtoChannelDraft[]>([]);
  const [fiftyoneCtoJobs, setFiftyoneCtoJobs] = useState<FiftyoneCtoPublishJob[]>([]);
  const [fiftyoneCtoDraft, setFiftyoneCtoDraft] = useState<FiftyoneCtoChannelDraft | undefined>(undefined);
  const [fiftyoneCtoPublishJob, setFiftyoneCtoPublishJob] = useState<FiftyoneCtoPublishJob | undefined>(undefined);
  const [fiftyoneCtoDraftSource, setFiftyoneCtoDraftSource] = useState<{ relativePath: string; title: string | null } | undefined>(undefined);
  const [fiftyoneCtoDraftAccountId, setFiftyoneCtoDraftAccountId] = useState("");
  const [fiftyoneCtoDraftGenerationMode, setFiftyoneCtoDraftGenerationMode] = useState<"rewrite" | "source">("source");
  const [fiftyoneCtoDraftSaving, setFiftyoneCtoDraftSaving] = useState(false);
  const [fiftyoneCtoEntryChoices, setFiftyoneCtoEntryChoices] = useState<Array<{ draft: FiftyoneCtoChannelDraft; accountName: string; job?: FiftyoneCtoPublishJob }> | null>(null);
  const [correctingFiftyoneCtoJob, setCorrectingFiftyoneCtoJob] = useState<FiftyoneCtoPublishJob | undefined>(undefined);
  const [correctedFiftyoneCtoStatus, setCorrectedFiftyoneCtoStatus] = useState<"published" | "failed" | "cancelled">("published");
  const [fiftyoneCtoStatusReason, setFiftyoneCtoStatusReason] = useState("");
  const [fiftyoneCtoCorrectionSaving, setFiftyoneCtoCorrectionSaving] = useState(false);
  const [fiftyoneCtoCorrectionError, setFiftyoneCtoCorrectionError] = useState("");
  const fiftyoneCtoStatusRef = useRef<FiftyoneCtoPublishJob["status"] | null>(null);
  const setFiftyoneCtoStatusRef = (value: FiftyoneCtoPublishJob["status"] | null) => {
    fiftyoneCtoStatusRef.current = value;
  };
  const autoArchiveRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!sourcePreview) return;
    const toArchive: string[] = [];
    for (const item of sourcePreview.items) {
      if (item.archived || autoArchiveRef.current.has(item.relativePath)) continue;
      if (isFullyPublished(item)) {
        toArchive.push(item.relativePath);
        autoArchiveRef.current.add(item.relativePath);
      }
    }
    if (toArchive.length === 0) return;
    void Promise.all(toArchive.map((relativePath) => setArticleArchived(relativePath, true))).then(() => {
      setNotice(`${toArchive.length} 篇文章已全平台发布，自动归档。`);
    });
  }, [sourcePreview, accounts, wechatJobs, csdnDrafts, csdnJobs, cnblogsDrafts, cnblogsJobs, juejinDrafts, juejinJobs]);
  const cnblogsStatusRef = useRef<CnblogsPublishJob["status"] | null>(null);
  const juejinStatusRef = useRef<JuejinPublishJob["status"] | null>(null);
  const setCnblogsStatusRef = (value: CnblogsPublishJob["status"] | null) => {
    cnblogsStatusRef.current = value;
  };
  const setJuejinStatusRef = (value: JuejinPublishJob["status"] | null) => {
    juejinStatusRef.current = value;
  };
  const loadWechatJobs = async () => {
    try { setWechatJobs((await request<{ items: WechatPublishJob[] }>("/integrations/wechat/jobs")).items); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "无法读取微信发布记录。"); }
  };
  const refreshWechatStatus = async () => {
    setWechatJobsRefreshing(true);
    try {
      await Promise.all([loadWechatJobs(), loadProjects(), loadCsdnChannelDrafts(), loadCnblogsChannelDrafts(), loadJuejinChannelDrafts(), loadFiftyoneCtoChannelDrafts()]);
      setWechatJobsRefreshedAt(new Date());
    } finally {
      setWechatJobsRefreshing(false);
    }
  };
  const loadCsdnChannelDrafts = async () => {
    try {
      const [drafts, jobs] = await Promise.all([
        request<{ items: CsdnChannelDraft[] }>("/integrations/csdn/channel-drafts"),
        request<{ items: CsdnPublishJob[] }>("/integrations/csdn/jobs")
      ]);
      setCsdnDrafts(drafts.items);
      setCsdnJobs(jobs.items);
    } catch {
      /* 读取失败时不阻塞工作台，按钮仍可作为"生成 CSDN 稿"使用。 */
    }
  };
  const loadCnblogsChannelDrafts = async () => {
    try {
      const [drafts, jobs] = await Promise.all([
        request<{ items: CnblogsChannelDraft[] }>("/integrations/cnblogs/channel-drafts"),
        request<{ items: CnblogsPublishJob[] }>("/integrations/cnblogs/jobs")
      ]);
      setCnblogsDrafts(drafts.items);
      setCnblogsJobs(jobs.items);
    } catch {
      /* 读取失败时不阻塞工作台，按钮仍可作为"生成博客园稿"使用。 */
    }
  };
  const loadJuejinChannelDrafts = async () => {
    try {
      const [drafts, jobs] = await Promise.all([
        request<{ items: JuejinChannelDraft[] }>("/integrations/juejin/channel-drafts"),
        request<{ items: JuejinPublishJob[] }>("/integrations/juejin/jobs")
      ]);
      setJuejinDrafts(drafts.items);
      setJuejinJobs(jobs.items);
    } catch {
      /* 读取失败时不阻塞工作台，按钮仍可作为"生成掘金稿"使用。 */
    }
  };
  const loadFiftyoneCtoChannelDrafts = async () => {
    try {
      const [drafts, jobs] = await Promise.all([
        request<{ items: FiftyoneCtoChannelDraft[] }>("/integrations/51cto/channel-drafts"),
        request<{ items: FiftyoneCtoPublishJob[] }>("/integrations/51cto/jobs")
      ]);
      setFiftyoneCtoDrafts(drafts.items);
      setFiftyoneCtoJobs(jobs.items);
    } catch {
      /* 读取失败时不阻塞工作台，按钮仍可作为"生成 51CTO 稿"使用。 */
    }
  };
  const deleteCnblogsChannelDraft = async (draftId: string) => {
    await request(`/integrations/cnblogs/channel-drafts/${draftId}`, { method: "DELETE" });
    // 删除后重新拉起该来源的生成入口，便于从头再试一次。
    if (cnblogsDraft) await openCnblogsChannelDraft(cnblogsDraft.sourceRelativePath);
  };
  const openCnblogsChannelDraft = async (relativePath: string) => {
    const cnblogsAccounts = accounts.filter((account) => account.platform === "cnblogs");
    if (cnblogsAccounts.length === 0) {
      setError("请先在“账号”中添加一个博客园账号，再创建博客园渠道稿。");
      return;
    }
    try {
      const [article, drafts, jobs] = await Promise.all([
        request<ContentSourceArticle>(`/content-source/article?path=${encodeURIComponent(relativePath)}`),
        request<{ items: CnblogsChannelDraft[] }>("/integrations/cnblogs/channel-drafts"),
        request<{ items: CnblogsPublishJob[] }>("/integrations/cnblogs/jobs")
      ]);
      setCnblogsDrafts(drafts.items);
      setCnblogsJobs(jobs.items);
      const existing = drafts.items.filter((candidate) => candidate.sourceRelativePath === relativePath);
      if (existing.length === 0) {
        setCnblogsDraftSource(article);
        setCnblogsDraftAccountId(cnblogsAccounts[0].id);
        setCnblogsDraftGenerationMode("source");
        setCnblogsDraft(undefined);
        setCnblogsPublishJob(undefined);
        setError("");
        return;
      }
      setCnblogsDraftSource(article);
      setCnblogsEntryChoices(existing.map((draft) => ({
        draft,
        accountName: cnblogsAccounts.find((account) => account.id === draft.accountId)?.displayName ?? "博客园账号",
        job: jobs.items.find((job) => job.channelDraftId === draft.id)
      })));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法打开博客园渠道稿。");
    }
  };
  const openExistingCnblogsDraft = (choice: { draft: CnblogsChannelDraft; job?: CnblogsPublishJob }) => {
    setCnblogsDraft(choice.draft);
    setCnblogsPublishJob(choice.job);
    setCnblogsDraftSource(undefined);
    setCnblogsEntryChoices(null);
    setError("");
  };
  const deleteJuejinChannelDraft = async (draftId: string) => {
    await request(`/integrations/juejin/channel-drafts/${draftId}`, { method: "DELETE" });
    // 删除后重新拉起该来源的生成入口，便于从头再试一次。
    if (juejinDraft) await openJuejinChannelDraft(juejinDraft.sourceRelativePath);
  };
  const openJuejinChannelDraft = async (relativePath: string) => {
    const juejinAccounts = accounts.filter((account) => account.platform === "juejin");
    if (juejinAccounts.length === 0) {
      setError("请先在“账号”中添加一个掘金账号，再创建掘金渠道稿。");
      return;
    }
    try {
      const [article, drafts, jobs] = await Promise.all([
        request<ContentSourceArticle>(`/content-source/article?path=${encodeURIComponent(relativePath)}`),
        request<{ items: JuejinChannelDraft[] }>("/integrations/juejin/channel-drafts"),
        request<{ items: JuejinPublishJob[] }>("/integrations/juejin/jobs")
      ]);
      setJuejinDrafts(drafts.items);
      setJuejinJobs(jobs.items);
      const existing = drafts.items.filter((candidate) => candidate.sourceRelativePath === relativePath);
      if (existing.length === 0) {
        setJuejinDraftSource(article);
        setJuejinDraftAccountId(juejinAccounts[0].id);
        setJuejinDraftGenerationMode("source");
        setJuejinDraft(undefined);
        setJuejinPublishJob(undefined);
        setError("");
        return;
      }
      setJuejinDraftSource(article);
      setJuejinEntryChoices(existing.map((draft) => ({
        draft,
        accountName: juejinAccounts.find((account) => account.id === draft.accountId)?.displayName ?? "掘金账号",
        job: jobs.items.find((job) => job.channelDraftId === draft.id)
      })));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法打开掘金渠道稿。");
    }
  };
  const openExistingJuejinDraft = (choice: { draft: JuejinChannelDraft; job?: JuejinPublishJob }) => {
    setJuejinDraft(choice.draft);
    setJuejinPublishJob(choice.job);
    setJuejinDraftSource(undefined);
    setJuejinEntryChoices(null);
    setError("");
  };
  const deleteFiftyoneCtoChannelDraft = async (draftId: string) => {
    await request(`/integrations/51cto/channel-drafts/${draftId}`, { method: "DELETE" });
    if (fiftyoneCtoDraft) await openFiftyoneCtoChannelDraft(fiftyoneCtoDraft.sourceRelativePath);
  };
  const openFiftyoneCtoChannelDraft = async (relativePath: string) => {
    const fiftyoneCtoAccounts = accounts.filter((account) => account.platform === "51cto");
    if (fiftyoneCtoAccounts.length === 0) {
      setError("请先在“账号”中添加一个 51CTO 账号，再创建 51CTO 渠道稿。");
      return;
    }
    try {
      const [article, drafts, jobs] = await Promise.all([
        request<ContentSourceArticle>(`/content-source/article?path=${encodeURIComponent(relativePath)}`),
        request<{ items: FiftyoneCtoChannelDraft[] }>("/integrations/51cto/channel-drafts"),
        request<{ items: FiftyoneCtoPublishJob[] }>("/integrations/51cto/jobs")
      ]);
      setFiftyoneCtoDrafts(drafts.items);
      setFiftyoneCtoJobs(jobs.items);
      const existing = drafts.items.filter((candidate) => candidate.sourceRelativePath === relativePath);
      if (existing.length === 0) {
        setFiftyoneCtoDraftSource(article);
        setFiftyoneCtoDraftAccountId(fiftyoneCtoAccounts[0].id);
        setFiftyoneCtoDraftGenerationMode("source");
        setFiftyoneCtoDraft(undefined);
        setFiftyoneCtoPublishJob(undefined);
        setError("");
        return;
      }
      setFiftyoneCtoDraftSource(article);
      setFiftyoneCtoEntryChoices(existing.map((draft) => ({
        draft,
        accountName: fiftyoneCtoAccounts.find((account) => account.id === draft.accountId)?.displayName ?? "51CTO 账号",
        job: jobs.items.find((job) => job.channelDraftId === draft.id)
      })));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法打开 51CTO 渠道稿。");
    }
  };
  const openExistingFiftyoneCtoDraft = (choice: { draft: FiftyoneCtoChannelDraft; job?: FiftyoneCtoPublishJob }) => {
    setFiftyoneCtoDraft(choice.draft);
    setFiftyoneCtoPublishJob(choice.job);
    setFiftyoneCtoDraftSource(undefined);
    setFiftyoneCtoEntryChoices(null);
    setError("");
  };
  const deleteCsdnChannelDraft = async (draftId: string) => {
    await request(`/integrations/csdn/channel-drafts/${draftId}`, { method: "DELETE" });
    // 删除后重新拉起该来源的生成入口，便于从头再试一次。
    if (csdnDraft) await openCsdnChannelDraft(csdnDraft.sourceRelativePath);
  };
  const openCsdnChannelDraft = async (relativePath: string) => {
    const csdnAccounts = accounts.filter((account) => account.platform === "csdn");
    if (csdnAccounts.length === 0) {
      setError("请先在“账号”中添加一个 CSDN 账号，再创建 CSDN 渠道稿。");
      return;
    }
    try {
      const [article, drafts, jobs] = await Promise.all([
        request<ContentSourceArticle>(`/content-source/article?path=${encodeURIComponent(relativePath)}`),
        request<{ items: CsdnChannelDraft[] }>("/integrations/csdn/channel-drafts"),
        request<{ items: CsdnPublishJob[] }>("/integrations/csdn/jobs")
      ]);
      setCsdnDrafts(drafts.items);
      setCsdnJobs(jobs.items);
      const existing = drafts.items.filter((candidate) => candidate.sourceRelativePath === relativePath);
      if (existing.length === 0) {
        setCsdnDraftSource(article);
        setCsdnDraftAccountId(csdnAccounts[0].id);
        setCsdnDraftGenerationMode("source");
        setCsdnDraft(undefined);
        setCsdnPublishJob(undefined);
        setError("");
        return;
      }
      setCsdnDraftSource(article);
      setCsdnEntryChoices(existing.map((draft) => ({
        draft,
        accountName: csdnAccounts.find((account) => account.id === draft.accountId)?.displayName ?? "CSDN 账号",
        job: jobs.items.find((job) => job.channelDraftId === draft.id)
      })));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法打开 CSDN 渠道稿。");
    }
  };
  const openExistingCsdnDraft = (choice: { draft: CsdnChannelDraft; job?: CsdnPublishJob }) => {
    setCsdnDraft(choice.draft);
    setCsdnPublishJob(choice.job);
    setCsdnDraftSource(undefined);
    setCsdnEntryChoices(null);
    setError("");
  };
  const channelRowsFor = (item: { relativePath: string; title?: string | null }): ChannelRow[] => {
    const rows: ChannelRow[] = [];
    const wechatJob = bestWechatJob(wechatJobs, (entry) => entry.sourceRelativePath === item.relativePath || entry.title === item.title);
    if (accounts.some((account) => account.platform === "wechat_official")) {
      if (wechatJob) {
        switch (wechatJob.status) {
          case "draft_ready":
            rows.push({ platform: "wechat_official", label: "微信公众号", statusLabel: "草稿待发布", tone: "info", action: { kind: "continue", label: "继续发布", onClick: () => setActiveView("publish") } });
            break;
          case "submitted":
            rows.push({ platform: "wechat_official", label: "微信公众号", statusLabel: "微信处理中", tone: "neutral", action: { kind: "enter", label: "查看进度", onClick: () => setActiveView("publish") } });
            break;
          case "needs_manual_reconciliation":
            rows.push({ platform: "wechat_official", label: "微信公众号", statusLabel: "结果待核实", tone: "warning", action: { kind: "enter", label: "核对结果", onClick: () => setActiveView("publish") } });
            break;
          case "browser_editing":
            rows.push({ platform: "wechat_official", label: "微信公众号", statusLabel: "待微信后台确认", tone: "info", action: { kind: "enter", label: "查看进度", onClick: () => setActiveView("publish") } });
            break;
          case "published":
            rows.push({ platform: "wechat_official", label: "微信公众号", statusLabel: "已发布", tone: "success", action: { kind: "none" } });
            break;
          case "cancelled":
            rows.push({ platform: "wechat_official", label: "微信公众号", statusLabel: "已取消发布", tone: "warning", action: { kind: "generate", label: "重新设置并发布", onClick: () => void openSourceArticle(item.relativePath, "settings") } });
            break;
          default:
            rows.push({ platform: "wechat_official", label: "微信公众号", statusLabel: "发布失败", tone: "warning", action: { kind: "generate", label: "重新设置", onClick: () => void openSourceArticle(item.relativePath, "settings") } });
        }
      } else {
        rows.push({ platform: "wechat_official", label: "微信公众号", statusLabel: "未发布", tone: "neutral", action: { kind: "generate", label: "设置并发布", onClick: () => void openSourceArticle(item.relativePath, "settings") } });
      }
    }
    if (accounts.some((account) => account.platform === "csdn")) {
      const csdnExisting = csdnDrafts.find((candidate) => candidate.sourceRelativePath === item.relativePath);
      if (csdnExisting) {
        const csdnJob = csdnJobs.find((job) => job.channelDraftId === csdnExisting.id);
        const published = !!csdnJob && csdnJob.status === "published";
        const frozen = csdnExisting.status === "approved";
        rows.push({
          platform: "csdn", label: "CSDN",
          statusLabel: published ? "已发布" : frozen ? "已冻结" : "草稿",
          tone: (published || frozen) ? "success" : "neutral",
          action: { kind: "enter", label: "进入 CSDN 稿", onClick: () => void openCsdnChannelDraft(item.relativePath) }
        });
      } else {
        rows.push({ platform: "csdn", label: "CSDN", statusLabel: "未生成", tone: "neutral", action: { kind: "generate", label: "生成 CSDN 稿", onClick: () => void openCsdnChannelDraft(item.relativePath) } });
      }
    }
    if (accounts.some((account) => account.platform === "cnblogs")) {
      const cnblogsExisting = cnblogsDrafts.find((candidate) => candidate.sourceRelativePath === item.relativePath);
      if (cnblogsExisting) {
        const cnblogsJob = cnblogsJobs.find((job) => job.channelDraftId === cnblogsExisting.id);
        const published = !!cnblogsJob && cnblogsJob.status === "published";
        const frozen = cnblogsExisting.status === "approved";
        rows.push({
          platform: "cnblogs", label: "博客园",
          statusLabel: published ? "已发布" : frozen ? "已冻结" : "草稿",
          tone: (published || frozen) ? "success" : "neutral",
          action: { kind: "enter", label: "进入博客园稿", onClick: () => void openCnblogsChannelDraft(item.relativePath) }
        });
      } else {
        rows.push({ platform: "cnblogs", label: "博客园", statusLabel: "未生成", tone: "neutral", action: { kind: "generate", label: "生成博客园稿", onClick: () => void openCnblogsChannelDraft(item.relativePath) } });
      }
    }
    if (accounts.some((account) => account.platform === "juejin")) {
      const juejinExisting = juejinDrafts.find((candidate) => candidate.sourceRelativePath === item.relativePath);
      if (juejinExisting) {
        const juejinJob = juejinJobs.find((job) => job.channelDraftId === juejinExisting.id);
        const published = !!juejinJob && juejinJob.status === "published";
        const frozen = juejinExisting.status === "approved";
        rows.push({
          platform: "juejin", label: "掘金",
          statusLabel: published ? "已发布" : frozen ? "已冻结" : "草稿",
          tone: (published || frozen) ? "success" : "neutral",
          action: { kind: "enter", label: "进入掘金稿", onClick: () => void openJuejinChannelDraft(item.relativePath) }
        });
      } else {
        rows.push({ platform: "juejin", label: "掘金", statusLabel: "未生成", tone: "neutral", action: { kind: "generate", label: "生成掘金稿", onClick: () => void openJuejinChannelDraft(item.relativePath) } });
      }
    }
    if (accounts.some((account) => account.platform === "51cto")) {
      const fiftyoneCtoExisting = fiftyoneCtoDrafts.find((candidate) => candidate.sourceRelativePath === item.relativePath);
      if (fiftyoneCtoExisting) {
        const fiftyoneCtoJob = fiftyoneCtoJobs.find((job) => job.channelDraftId === fiftyoneCtoExisting.id);
        const published = !!fiftyoneCtoJob && fiftyoneCtoJob.status === "published";
        const frozen = fiftyoneCtoExisting.status === "approved";
        rows.push({
          platform: "51cto", label: "51CTO",
          statusLabel: published ? "已发布" : frozen ? "已冻结" : "草稿",
          tone: (published || frozen) ? "success" : "neutral",
          action: { kind: "enter", label: "进入 51CTO 稿", onClick: () => void openFiftyoneCtoChannelDraft(item.relativePath) }
        });
      } else {
        rows.push({ platform: "51cto", label: "51CTO", statusLabel: "未生成", tone: "neutral", action: { kind: "generate", label: "生成 51CTO 稿", onClick: () => void openFiftyoneCtoChannelDraft(item.relativePath) } });
      }
    }
    return rows;
  };
  const isPublished = (item: { relativePath: string; title?: string | null }): boolean => {
    const wechatJob = bestWechatJob(wechatJobs, (entry) => entry.sourceRelativePath === item.relativePath || entry.title === item.title);
    if (wechatJob?.status === "published") return true;
    const csdnExisting = csdnDrafts.find((candidate) => candidate.sourceRelativePath === item.relativePath);
    if (csdnExisting) {
      const csdnJob = csdnJobs.find((job) => job.channelDraftId === csdnExisting.id);
      if (csdnJob?.status === "published") return true;
    }
    const cnblogsExisting = cnblogsDrafts.find((candidate) => candidate.sourceRelativePath === item.relativePath);
    if (cnblogsExisting) {
      const cnblogsJob = cnblogsJobs.find((job) => job.channelDraftId === cnblogsExisting.id);
      if (cnblogsJob?.status === "published") return true;
    }
    const juejinExisting = juejinDrafts.find((candidate) => candidate.sourceRelativePath === item.relativePath);
    if (juejinExisting) {
      const juejinJob = juejinJobs.find((job) => job.channelDraftId === juejinExisting.id);
      if (juejinJob?.status === "published") return true;
    }
    const fiftyoneCtoExisting = fiftyoneCtoDrafts.find((candidate) => candidate.sourceRelativePath === item.relativePath);
    if (fiftyoneCtoExisting) {
      const fiftyoneCtoJob = fiftyoneCtoJobs.find((job) => job.channelDraftId === fiftyoneCtoExisting.id);
      if (fiftyoneCtoJob?.status === "published") return true;
    }
    return false;
  };
  const isFullyPublished = (item: { relativePath: string; title?: string | null }): boolean => {
    const rows = channelRowsFor(item);
    return rows.length > 0 && rows.every((row) => row.statusLabel === "已发布");
  };
  const generateCsdnChannelDraft = async () => {
    if (!csdnDraftSource || !csdnDraftAccountId) return;
    setCsdnDraftSaving(true);
    try {
      const draft = await request<CsdnChannelDraft>("/integrations/csdn/channel-drafts", {
        method: "POST",
        body: JSON.stringify({ accountId: csdnDraftAccountId, relativePath: csdnDraftSource.relativePath, generationMode: csdnDraftGenerationMode })
      });
      setCsdnDraft(draft);
      setError("");
      void loadCsdnChannelDrafts();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "生成 CSDN 渠道稿失败。");
    } finally {
      setCsdnDraftSaving(false);
    }
  };
  const saveCsdnChannelDraft = async () => {
    if (!csdnDraft) return;
    setCsdnDraftSaving(true);
    try {
      const saved = await request<CsdnChannelDraft>(`/integrations/csdn/channel-drafts/${csdnDraft.id}`, {
        method: "PUT",
        body: JSON.stringify({ title: csdnDraft.title, markdown: csdnDraft.markdown, author: csdnDraft.author, digest: csdnDraft.digest, coverSource: csdnDraft.coverSource })
      });
      setCsdnDraft(saved);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存 CSDN 渠道稿失败。");
    } finally {
      setCsdnDraftSaving(false);
    }
  };
  const generateCnblogsChannelDraft = async () => {
    if (!cnblogsDraftSource || !cnblogsDraftAccountId) return;
    setCnblogsDraftSaving(true);
    try {
      const draft = await request<CnblogsChannelDraft>("/integrations/cnblogs/channel-drafts", {
        method: "POST",
        body: JSON.stringify({ accountId: cnblogsDraftAccountId, relativePath: cnblogsDraftSource.relativePath, generationMode: cnblogsDraftGenerationMode })
      });
      setCnblogsDraft(draft);
      setError("");
      void loadCnblogsChannelDrafts();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "生成博客园渠道稿失败。");
    } finally {
      setCnblogsDraftSaving(false);
    }
  };
  const saveCnblogsChannelDraft = async () => {
    if (!cnblogsDraft) return;
    setCnblogsDraftSaving(true);
    try {
      const saved = await request<CnblogsChannelDraft>(`/integrations/cnblogs/channel-drafts/${cnblogsDraft.id}`, {
        method: "PUT",
        body: JSON.stringify({ title: cnblogsDraft.title, markdown: cnblogsDraft.markdown, author: cnblogsDraft.author, digest: cnblogsDraft.digest, coverSource: cnblogsDraft.coverSource })
      });
      setCnblogsDraft(saved);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存博客园渠道稿失败。");
    } finally {
      setCnblogsDraftSaving(false);
    }
  };
  const generateJuejinChannelDraft = async () => {
    if (!juejinDraftSource || !juejinDraftAccountId) return;
    setJuejinDraftSaving(true);
    try {
      const draft = await request<JuejinChannelDraft>("/integrations/juejin/channel-drafts", {
        method: "POST",
        body: JSON.stringify({ accountId: juejinDraftAccountId, relativePath: juejinDraftSource.relativePath, generationMode: juejinDraftGenerationMode })
      });
      setJuejinDraft(draft);
      setError("");
      void loadJuejinChannelDrafts();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "生成掘金渠道稿失败。");
    } finally {
      setJuejinDraftSaving(false);
    }
  };
  const saveJuejinChannelDraft = async () => {
    if (!juejinDraft) return;
    setJuejinDraftSaving(true);
    try {
      const saved = await request<JuejinChannelDraft>(`/integrations/juejin/channel-drafts/${juejinDraft.id}`, {
        method: "PUT",
        body: JSON.stringify({ title: juejinDraft.title, markdown: juejinDraft.markdown, author: juejinDraft.author, digest: juejinDraft.digest, coverSource: juejinDraft.coverSource })
      });
      setJuejinDraft(saved);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存掘金渠道稿失败。");
    } finally {
      setJuejinDraftSaving(false);
    }
  };
  const startCsdnBrowserAssist = async (jobId: string, confirmAfterManual = false) => {
    // 提前检查桌面端能力：网页版无法访问账号隔离的 CSDN 会话。
    if (!window.contentFerry) {
      setError("CSDN 发布需要在文渡桌面应用中进行（当前网页版无法访问本机保存的登录会话）。请使用桌面端打开文渡后再发布。");
      return;
    }
    // 防御：jobId 缺失（例如轮询把 csdnPublishJob 错写成 {job,draft} 导致顶层 id 丢失）
    // 会拼出 /jobs/undefined/browser-assist，触发服务端 Zod 校验报错。这里提前给出清晰提示。
    if (!jobId) {
      setError("未找到可用的 CSDN 发布任务（任务 id 缺失）。请返回工作台，重新进入该渠道稿后再试。");
      return;
    }
    setCsdnDraftSaving(true);
    try {
    // 已准备的任务可以直接复用窗口；需要人工补齐时，仅“继续发布”动作会先记录本次用户确认。
    const knownJob = csdnJobs.find((entry) => entry.id === jobId);
    const alreadyPrepared = knownJob?.status === "needs_user" && !confirmAfterManual;
      if (!alreadyPrepared) {
        const assistedJob = await request<CsdnPublishJob>(`/integrations/csdn/jobs/${jobId}/browser-assist`, { method: "POST" });
        setCsdnPublishJob(assistedJob);
      }
      // 后台发布或必要时切换到人工接管后，不继续锁住其他本地操作。
      setCsdnDraftSaving(false);
      await window.contentFerry.openCsdnPublisher(jobId);
      await loadCsdnChannelDrafts();
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法启动 CSDN 浏览器发布流程。");
    } finally {
      setCsdnDraftSaving(false);
    }
  };
  const correctCsdnStatus = async (jobId: string, status: "published" | "failed" | "cancelled", reason: string) => {
    setCsdnDraftSaving(true);
    try {
      const job = await request<CsdnPublishJob>(`/integrations/csdn/jobs/${jobId}/status`, {
        method: "POST",
        body: JSON.stringify({ status, reason: reason.trim() })
      });
      setCsdnPublishJob(job);
      await loadCsdnChannelDrafts();
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法校正 CSDN 发布状态。");
    } finally {
      setCsdnDraftSaving(false);
    }
  };
  const confirmCnblogsPublish = async (jobId: string) => {
    setCnblogsDraftSaving(true);
    try {
      const payload = await request<{ job: CnblogsPublishJob }>(`/integrations/cnblogs/jobs/${jobId}/confirm`, { method: "POST" });
      if (payload?.job) {
        cnblogsStatusRef.current = payload.job.status;
        setCnblogsPublishJob(payload.job);
        if (payload.job.status === "published") {
          // 发布完成：离开编辑工作区，跳转发布记录并给出成功反馈。
          setNotice("已成功发布到博客园。");
          setCnblogsDraft(undefined);
          setCnblogsDraftSource(undefined);
          setCnblogsEntryChoices(null);
          setActiveView("publish");
        } else {
          setNotice("已确认公开，正在发布…");
        }
      }
      await loadCnblogsChannelDrafts();
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法确认博客园发布结果。");
    } finally {
      setCnblogsDraftSaving(false);
    }
  };
  const correctCnblogsStatus = async (jobId: string, status: "published" | "failed" | "cancelled", reason: string) => {
    setCnblogsDraftSaving(true);
    try {
      const payload = await request<{ job: CnblogsPublishJob }>(`/integrations/cnblogs/jobs/${jobId}/status`, {
        method: "POST",
        body: JSON.stringify({ status, reason: reason.trim() })
      });
      if (payload?.job) setCnblogsPublishJob(payload.job);
      await loadCnblogsChannelDrafts();
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法校正博客园发布状态。");
    } finally {
      setCnblogsDraftSaving(false);
    }
  };
  const confirmJuejinPublish = async (jobId: string) => {
    setJuejinDraftSaving(true);
    try {
      const payload = await request<{ job: JuejinPublishJob }>(`/integrations/juejin/jobs/${jobId}/confirm`, { method: "POST" });
      if (payload?.job) {
        juejinStatusRef.current = payload.job.status;
        setJuejinPublishJob(payload.job);
        if (payload.job.status === "published") {
          // 发布完成：离开编辑工作区，跳转发布记录并给出成功反馈。
          setNotice("已成功发布到掘金。");
          setJuejinDraft(undefined);
          setJuejinDraftSource(undefined);
          setJuejinEntryChoices(null);
          setActiveView("publish");
        } else {
          setNotice("已确认公开，正在发布…");
        }
      }
      await loadJuejinChannelDrafts();
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法确认掘金发布结果。");
    } finally {
      setJuejinDraftSaving(false);
    }
  };
  const correctJuejinStatus = async (jobId: string, status: "published" | "failed" | "cancelled", reason: string) => {
    setJuejinDraftSaving(true);
    try {
      const payload = await request<{ job: JuejinPublishJob }>(`/integrations/juejin/jobs/${jobId}/status`, {
        method: "POST",
        body: JSON.stringify({ status, reason: reason.trim() })
      });
      if (payload?.job) setJuejinPublishJob(payload.job);
      await loadJuejinChannelDrafts();
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法校正掘金发布状态。");
    } finally {
      setJuejinDraftSaving(false);
    }
  };
  const publishCsdnDraft = async () => {
    if (!csdnDraft) return;
    setCsdnDraftSaving(true);
    let createdJob: CsdnPublishJob | undefined;
    try {
      let current = csdnDraft;
      if (current.status === "draft") {
        const saved = await request<CsdnChannelDraft>(`/integrations/csdn/channel-drafts/${current.id}`, {
          method: "PUT",
          body: JSON.stringify({ title: current.title, markdown: current.markdown, author: current.author, digest: current.digest, coverSource: current.coverSource })
        });
        current = saved;
        setCsdnDraft(saved);
      }
      if (current.status === "draft") {
        const approved = await request<CsdnChannelDraft>(`/integrations/csdn/channel-drafts/${current.id}/approve`, { method: "POST" });
        current = approved;
        setCsdnDraft(approved);
      }
      const job = await request<CsdnPublishJob>(`/integrations/csdn/channel-drafts/${current.id}/jobs`, { method: "POST" });
      setCsdnPublishJob(job);
      createdJob = job;
      setNotice("已创建 CSDN 发布任务，正在发布…");
      setCsdnDraft(undefined);
      setCsdnDraftSource(undefined);
      setCsdnEntryChoices(null);
      setActiveView("publish");
      setError("");
      void loadCsdnChannelDrafts();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "发布到 CSDN 失败。");
      return;
    } finally {
      setCsdnDraftSaving(false);
    }
    // 建任务后直接进入浏览器发布流程，无需用户在面板里再点一次。
    // 用 await 而非 void，确保自动启动的任何错误都能通过 setError 暴露给用户。
    if (createdJob) {
      try {
        await startCsdnBrowserAssist(createdJob.id);
      } catch {
        // 错误已在 startCsdnBrowserAssist 内部 setError 上报
      }
    }
  };
  const requestPublishCsdn = () => {
    if (!csdnDraft) return;
    if (csdnDraft.status === "draft") {
      const confirmed = window.confirm(
        "发布会把本 CSDN 渠道稿锁定为内容快照（冻结）：之后主稿的修改不会影响已发布版本，如需改动只能重新生成渠道稿。\n\n确认后将自动保存未保存的修改、创建发布任务，并跳转到发布记录查看进度。\n\n是否继续？"
      );
      if (!confirmed) return;
    }
    void publishCsdnDraft();
  };
  const publishCnblogsDraft = async (options?: CnblogsPublishOptions) => {
    if (!cnblogsDraft) return;
    setCnblogsDraftSaving(true);
    try {
      let current = cnblogsDraft;
      if (current.status === "draft") {
        const saved = await request<CnblogsChannelDraft>(`/integrations/cnblogs/channel-drafts/${current.id}`, {
          method: "PUT",
          body: JSON.stringify({ title: current.title, markdown: current.markdown, author: current.author, digest: current.digest, coverSource: current.coverSource })
        });
        current = saved;
        setCnblogsDraft(saved);
      }
      if (current.status === "draft") {
        const approved = await request<CnblogsChannelDraft>(`/integrations/cnblogs/channel-drafts/${current.id}/approve`, { method: "POST" });
        current = approved;
        setCnblogsDraft(approved);
      }
      const payload = await request<{ job: CnblogsPublishJob }>(`/integrations/cnblogs/channel-drafts/${current.id}/jobs`, {
        method: "POST",
        body: JSON.stringify({ categories: options?.categories ?? [], tags: options?.tags ?? [] })
      });
      if (payload?.job) {
        cnblogsStatusRef.current = payload.job.status;
        setCnblogsPublishJob(payload.job);
        setNotice("已创建博客园发布任务，正在创建草稿…");
        // 跳转到发布记录查看任务进度；清除编辑工作区状态，保持 cnblogsPublishJob 以继续轮询。
        setCnblogsDraft(undefined);
        setCnblogsDraftSource(undefined);
        setCnblogsEntryChoices(null);
        setActiveView("publish");
        void loadCnblogsChannelDrafts();
      }
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "发布到博客园失败。");
    } finally {
      setCnblogsDraftSaving(false);
    }
  };
  const requestPublishCnblogs = (options?: CnblogsPublishOptions) => {
    if (!cnblogsDraft) return;
    if (cnblogsDraft.status === "draft") {
      const confirmed = window.confirm(
        "发布会把本博客园渠道稿锁定为内容快照（冻结）：之后主稿的修改不会影响已发布版本，如需改动只能重新生成渠道稿。\n\n确认后将自动保存未保存的修改、创建发布任务，并跳转到发布记录查看进度。\n\n是否继续？"
      );
      if (!confirmed) return;
    }
    void publishCnblogsDraft(options);
  };
  const publishJuejinDraft = async (options?: JuejinPublishOptions) => {
    if (!juejinDraft) return;
    setJuejinDraftSaving(true);
    try {
      let current = juejinDraft;
      if (current.status === "draft") {
        const saved = await request<JuejinChannelDraft>(`/integrations/juejin/channel-drafts/${current.id}`, {
          method: "PUT",
          body: JSON.stringify({ title: current.title, markdown: current.markdown, author: current.author, digest: current.digest, coverSource: current.coverSource })
        });
        current = saved;
        setJuejinDraft(saved);
      }
      if (current.status === "draft") {
        const approved = await request<JuejinChannelDraft>(`/integrations/juejin/channel-drafts/${current.id}/approve`, { method: "POST" });
        current = approved;
        setJuejinDraft(approved);
      }
      const payload = await request<{ job: JuejinPublishJob }>(`/integrations/juejin/channel-drafts/${current.id}/jobs`, {
        method: "POST",
        body: JSON.stringify({ categoryId: options?.categoryId ?? "", tagIds: options?.tagIds ?? [] })
      });
      if (payload?.job) {
        juejinStatusRef.current = payload.job.status;
        setJuejinPublishJob(payload.job);
        setNotice("已创建掘金发布任务，正在创建草稿…");
        // 跳转到发布记录查看任务进度；清除编辑工作区状态，保持 juejinPublishJob 以继续轮询。
        setJuejinDraft(undefined);
        setJuejinDraftSource(undefined);
        setJuejinEntryChoices(null);
        setActiveView("publish");
        void loadJuejinChannelDrafts();
      }
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "发布到掘金失败。");
    } finally {
      setJuejinDraftSaving(false);
    }
  };
  const requestPublishJuejin = (options?: JuejinPublishOptions) => {
    if (!juejinDraft) return;
    if (juejinDraft.status === "draft") {
      const confirmed = window.confirm(
        "发布会把本掘金渠道稿锁定为内容快照（冻结）：之后主稿的修改不会影响已发布版本，如需改动只能重新生成渠道稿。\n\n确认后将自动保存未保存的修改、创建发布任务，并跳转到发布记录查看进度。\n\n是否继续？"
      );
      if (!confirmed) return;
    }
    void publishJuejinDraft(options);
  };
  const generateFiftyoneCtoChannelDraft = async () => {
    if (!fiftyoneCtoDraftSource || !fiftyoneCtoDraftAccountId) return;
    setFiftyoneCtoDraftSaving(true);
    try {
      const draft = await request<FiftyoneCtoChannelDraft>("/integrations/51cto/channel-drafts", {
        method: "POST",
        body: JSON.stringify({ accountId: fiftyoneCtoDraftAccountId, relativePath: fiftyoneCtoDraftSource.relativePath, generationMode: fiftyoneCtoDraftGenerationMode })
      });
      setFiftyoneCtoDraft(draft);
      setError("");
      void loadFiftyoneCtoChannelDrafts();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "生成 51CTO 渠道稿失败。");
    } finally {
      setFiftyoneCtoDraftSaving(false);
    }
  };
  const saveFiftyoneCtoChannelDraft = async () => {
    if (!fiftyoneCtoDraft) return;
    setFiftyoneCtoDraftSaving(true);
    try {
      const saved = await request<FiftyoneCtoChannelDraft>(`/integrations/51cto/channel-drafts/${fiftyoneCtoDraft.id}`, {
        method: "PUT",
        body: JSON.stringify({ title: fiftyoneCtoDraft.title, markdown: fiftyoneCtoDraft.markdown, author: fiftyoneCtoDraft.author, digest: fiftyoneCtoDraft.digest, coverSource: fiftyoneCtoDraft.coverSource })
      });
      setFiftyoneCtoDraft(saved);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存 51CTO 渠道稿失败。");
    } finally {
      setFiftyoneCtoDraftSaving(false);
    }
  };
  const publishFiftyoneCtoDraft = async (options?: FiftyoneCtoPublishOptions, republishFromJobId?: string) => {
    if (!fiftyoneCtoDraft) return;
    setFiftyoneCtoDraftSaving(true);
    try {
      let current = fiftyoneCtoDraft;
      if (current.status === "draft") {
        const saved = await request<FiftyoneCtoChannelDraft>(`/integrations/51cto/channel-drafts/${current.id}`, {
          method: "PUT",
          body: JSON.stringify({ title: current.title, markdown: current.markdown, author: current.author, digest: current.digest, coverSource: current.coverSource })
        });
        current = saved;
        setFiftyoneCtoDraft(saved);
      }
      if (current.status === "draft") {
        const approved = await request<FiftyoneCtoChannelDraft>(`/integrations/51cto/channel-drafts/${current.id}/approve`, { method: "POST" });
        current = approved;
        setFiftyoneCtoDraft(approved);
      }
      const payload = await request<{ job: FiftyoneCtoPublishJob }>(`/integrations/51cto/channel-drafts/${current.id}/jobs`, {
        method: "POST",
        body: JSON.stringify({
          pid: options?.pid ?? "",
          cateId: options?.cateId ?? "",
          tags: options?.tags ?? [],
          blogType: options?.blogType ?? "1",
          ...(republishFromJobId ? { republishFromJobId } : {})
        })
      });
      if (payload?.job) {
        fiftyoneCtoStatusRef.current = payload.job.status;
        setFiftyoneCtoPublishJob(payload.job);
        setNotice(republishFromJobId ? "已创建重新发布任务，正在发布…" : "已创建 51CTO 发布任务，正在发布…");
        setFiftyoneCtoDraft(undefined);
        setFiftyoneCtoDraftSource(undefined);
        setFiftyoneCtoEntryChoices(null);
        setActiveView("publish");
        void loadFiftyoneCtoChannelDrafts();
      }
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "发布到 51CTO 失败。");
      return;
    } finally {
      setFiftyoneCtoDraftSaving(false);
    }
  };
  const requestPublishFiftyoneCto = (options?: FiftyoneCtoPublishOptions, republishFromJobId?: string) => {
    if (!fiftyoneCtoDraft) return;
    if (fiftyoneCtoDraft.status === "draft") {
      const confirmed = window.confirm(
        "发布会把本 51CTO 渠道稿锁定为内容快照（冻结）：之后主稿的修改不会影响已发布版本，如需改动只能重新生成渠道稿。\n\n确认后将自动保存未保存的修改、创建发布任务并直接发布到 51CTO。\n\n是否继续？"
      );
      if (!confirmed) return;
    }
    void publishFiftyoneCtoDraft(options, republishFromJobId);
  };
  const confirmFiftyoneCtoPublish = async (jobId: string) => {
    setFiftyoneCtoDraftSaving(true);
    try {
      const payload = await request<{ job: FiftyoneCtoPublishJob }>(`/integrations/51cto/jobs/${jobId}/confirm`, { method: "POST" });
      if (payload?.job) {
        fiftyoneCtoStatusRef.current = payload.job.status;
        setFiftyoneCtoPublishJob(payload.job);
        if (payload.job.status === "published") {
          setNotice("已成功发布到 51CTO。");
          setFiftyoneCtoDraft(undefined);
          setFiftyoneCtoDraftSource(undefined);
          setFiftyoneCtoEntryChoices(null);
          setActiveView("publish");
        } else {
          setNotice("已确认公开，正在发布…");
        }
      }
      await loadFiftyoneCtoChannelDrafts();
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法确认 51CTO 发布结果。");
    } finally {
      setFiftyoneCtoDraftSaving(false);
    }
  };
  const correctFiftyoneCtoStatus = async (jobId: string, status: "published" | "failed" | "cancelled", reason: string) => {
    setFiftyoneCtoDraftSaving(true);
    try {
      const payload = await request<{ job: FiftyoneCtoPublishJob }>(`/integrations/51cto/jobs/${jobId}/status`, {
        method: "POST",
        body: JSON.stringify({ status, reason: reason.trim() })
      });
      if (payload?.job) setFiftyoneCtoPublishJob(payload.job);
      await loadFiftyoneCtoChannelDrafts();
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法校正 51CTO 发布状态。");
    } finally {
      setFiftyoneCtoDraftSaving(false);
    }
  };
  const refreshFiftyoneCtoPublishJob = async () => {
    if (!fiftyoneCtoPublishJob) return;
    try {
      const payload = await request<{ job: FiftyoneCtoPublishJob }>(`/integrations/51cto/jobs/${fiftyoneCtoPublishJob.id}`);
      if (payload?.job) {
        const previous = fiftyoneCtoStatusRef.current;
        fiftyoneCtoStatusRef.current = payload.job.status;
        setFiftyoneCtoPublishJob(payload.job);
        void loadFiftyoneCtoChannelDrafts();
        if (previous === "draft_creating" && payload.job.status === "published") {
          setNotice("已成功发布到 51CTO。");
          if (fiftyoneCtoDraft) {
            setFiftyoneCtoDraft(undefined);
            setFiftyoneCtoDraftSource(undefined);
            setFiftyoneCtoEntryChoices(null);
            setActiveView("publish");
          }
        }
        if (previous === "draft_creating" && payload.job.status === "failed") setNotice(`51CTO 发布失败：${payload.job.errorMessage ?? "请查看发布记录"}`);
        if (previous === "draft_creating" && payload.job.status === "needs_credentials") setNotice("51CTO 凭据不完整，请前往账号页配置。");
        if (previous === "draft_creating" && payload.job.status === "needs_manual_reconciliation") setNotice("51CTO 发布未确认，请人工校正发布结果。");
      }
    } catch {
      /* 轮询失败不阻塞界面 */
    }
  };
  const openFiftyoneCtoStatusCorrection = (job: FiftyoneCtoPublishJob) => {
    setCorrectingFiftyoneCtoJob(job);
    setCorrectedFiftyoneCtoStatus(defaultCorrectionStatus(job));
    setFiftyoneCtoStatusReason("已在 51CTO 后台核实");
    setFiftyoneCtoCorrectionError("");
  };
  const saveFiftyoneCtoStatusCorrection = async (event: FormEvent) => {
    event.preventDefault();
    if (!correctingFiftyoneCtoJob) {
      setFiftyoneCtoCorrectionError("核实依据不能超过 500 个字。");
      return;
    }
    const action = correctedFiftyoneCtoStatus === "published" ? "已发布" : correctedFiftyoneCtoStatus === "cancelled" ? "取消发布" : "发布失败";
    if (!window.confirm(`确定将 51CTO 发布任务人工标记为“${action}”吗？\n\n此操作只校正文渡中的记录，不会调用 51CTO 接口，也不会重新发布。`)) return;
    setFiftyoneCtoCorrectionSaving(true);
    try {
      await correctFiftyoneCtoStatus(correctingFiftyoneCtoJob.id, correctedFiftyoneCtoStatus, fiftyoneCtoStatusReason);
      setCorrectingFiftyoneCtoJob(undefined);
      setFiftyoneCtoStatusReason("");
      setFiftyoneCtoCorrectionError("");
    } catch (cause) {
      setFiftyoneCtoCorrectionError(cause instanceof Error ? cause.message : "人工校正 51CTO 发布状态失败。");
    } finally {
      setFiftyoneCtoCorrectionSaving(false);
    }
  };
  const openCnblogsStatusCorrection = (job: CnblogsPublishJob) => {
    setCorrectingCnblogsJob(job);
    setCorrectedCnblogsStatus(defaultCorrectionStatus(job));
    setCnblogsStatusReason("已在博客园后台核实");
    setCnblogsCorrectionError("");
  };
  const saveCnblogsStatusCorrection = async (event: FormEvent) => {
    event.preventDefault();
    if (!correctingCnblogsJob) {
      setCnblogsCorrectionError("核实依据不能超过 500 个字。");
      return;
    }
    const action = correctedCnblogsStatus === "published" ? "已发布" : correctedCnblogsStatus === "cancelled" ? "取消发布" : "发布失败";
    if (!window.confirm(`确定将博客园发布任务人工标记为“${action}”吗？\n\n此操作只校正文渡中的记录，不会调用博客园接口，也不会重新发布。`)) return;
    setCnblogsCorrectionSaving(true);
    try {
      await correctCnblogsStatus(correctingCnblogsJob.id, correctedCnblogsStatus, cnblogsStatusReason);
      setCorrectingCnblogsJob(undefined);
      setCnblogsStatusReason("");
      setCnblogsCorrectionError("");
    } catch (cause) {
      setCnblogsCorrectionError(cause instanceof Error ? cause.message : "人工校正博客园发布状态失败。");
    } finally {
      setCnblogsCorrectionSaving(false);
    }
  };
  const openJuejinStatusCorrection = (job: JuejinPublishJob) => {
    setCorrectingJuejinJob(job);
    setCorrectedJuejinStatus(defaultCorrectionStatus(job));
    setJuejinStatusReason("已在掘金后台核实");
    setJuejinCorrectionError("");
  };
  const saveJuejinStatusCorrection = async (event: FormEvent) => {
    event.preventDefault();
    if (!correctingJuejinJob) {
      setJuejinCorrectionError("核实依据不能超过 500 个字。");
      return;
    }
    const action = correctedJuejinStatus === "published" ? "已发布" : correctedJuejinStatus === "cancelled" ? "取消发布" : "发布失败";
    if (!window.confirm(`确定将掘金发布任务人工标记为“${action}”吗？\n\n此操作只校正文渡中的记录，不会调用掘金接口，也不会重新发布。`)) return;
    setJuejinCorrectionSaving(true);
    try {
      await correctJuejinStatus(correctingJuejinJob.id, correctedJuejinStatus, juejinStatusReason);
      setCorrectingJuejinJob(undefined);
      setJuejinStatusReason("");
      setJuejinCorrectionError("");
    } catch (cause) {
      setJuejinCorrectionError(cause instanceof Error ? cause.message : "人工校正掘金发布状态失败。");
    } finally {
      setJuejinCorrectionSaving(false);
    }
  };
  const openCsdnStatusCorrection = (job: CsdnPublishJob) => {
    setCorrectingCsdnJob(job);
    setCorrectedCsdnStatus(defaultCorrectionStatus(job));
    setCsdnStatusReason("已在 CSDN 后台核实");
    setCsdnCorrectionError("");
  };
  const saveCsdnStatusCorrection = async (event: FormEvent) => {
    event.preventDefault();
    if (!correctingCsdnJob) {
      setCsdnCorrectionError("核实依据不能超过 500 个字。");
      return;
    }
    const action = correctedCsdnStatus === "published" ? "已发布" : correctedCsdnStatus === "cancelled" ? "取消发布" : "发布失败";
    if (!window.confirm(`确定将 CSDN 发布任务人工标记为“${action}”吗？\n\n此操作只校正文渡中的记录，不会调用 CSDN 接口，也不会重新发布。`)) return;
    setCsdnCorrectionSaving(true);
    try {
      await correctCsdnStatus(correctingCsdnJob.id, correctedCsdnStatus, csdnStatusReason);
      setCorrectingCsdnJob(undefined);
      setCsdnStatusReason("");
      setCsdnCorrectionError("");
    } catch (cause) {
      setCsdnCorrectionError(cause instanceof Error ? cause.message : "人工校正 CSDN 发布状态失败。");
    } finally {
      setCsdnCorrectionSaving(false);
    }
  };
  const openWechatStatusCorrection = (job: WechatPublishJob) => {
    setCorrectingWechatJob(job);
    const draftRecovery = job.status === "draft_creating" || (job.status === "needs_manual_reconciliation" && !job.draftMediaId);
    setCorrectedWechatStatus(draftRecovery ? "draft_ready" : defaultCorrectionStatus(job));
    setCorrectedWechatDraftMediaId("");
    setWechatStatusReason(draftRecovery ? "" : "已在微信后台核实");
    setWechatCorrectionError("");
  };
  const saveWechatStatusCorrection = async (event: FormEvent) => {
    event.preventDefault();
    if (!correctingWechatJob) {
      setWechatCorrectionError("核实依据不能超过 500 个字。");
      return;
    }
    const action = correctedWechatStatus === "draft_ready" ? "草稿已创建并恢复" : correctedWechatStatus === "published" ? "已发布" : correctedWechatStatus === "cancelled" ? "取消发布" : "发布失败";
    if (correctedWechatStatus === "draft_ready" && (!correctedWechatDraftMediaId.trim() || !wechatStatusReason.trim())) {
      setWechatCorrectionError("请输入微信后台已核实的草稿 media_id 和核实依据。");
      return;
    }
    if ((correctingWechatJob.status === "draft_creating" || (correctingWechatJob.status === "needs_manual_reconciliation" && !correctingWechatJob.draftMediaId)) && !wechatStatusReason.trim()) {
      setWechatCorrectionError("请填写已核实的草稿箱状态和核实依据。");
      return;
    }
    if (!window.confirm(`确定将“${correctingWechatJob.title}”人工标记为“${action}”吗？\n\n此操作只校正文渡中的记录，不会调用微信接口，也不会重新发布。`)) return;
    setWechatCorrectionSaving(true);
    try {
      await request<WechatPublishJob>(`/integrations/wechat/jobs/${correctingWechatJob.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ confirmed: true, status: correctedWechatStatus, reason: wechatStatusReason.trim(), ...(correctedWechatStatus === "draft_ready" ? { draftMediaId: correctedWechatDraftMediaId.trim() } : {}) })
      });
      setCorrectingWechatJob(undefined);
      setWechatStatusReason("");
      setCorrectedWechatDraftMediaId("");
      setWechatCorrectionError("");
      await Promise.all([loadWechatJobs(), loadProjects()]);
    } catch (cause) {
      setWechatCorrectionError(cause instanceof Error ? cause.message : "人工校正发布状态失败。");
    } finally {
      setWechatCorrectionSaving(false);
    }
  };
  const refreshCsdnPublishJob = async () => {
    if (!csdnPublishJob) return;
    try {
      // 该路由返回的是 { job, draft }，不是 job 本身；若不解构会丢失顶层 id，
      // 导致后续“在浏览器中完成发布”把 undefined 拼进 URL（POST /jobs/undefined/browser-assist）。
      const payload = await request<{ job: CsdnPublishJob }>(`/integrations/csdn/jobs/${csdnPublishJob.id}`);
      if (payload?.job) setCsdnPublishJob(payload.job);
    } catch {
      /* 轮询失败不阻塞界面 */
    }
  };
  const refreshCnblogsPublishJob = async () => {
    if (!cnblogsPublishJob) return;
    try {
      // 该路由返回 { job, draft }；解构出 job 更新，避免丢失任务 id。
      const payload = await request<{ job: CnblogsPublishJob }>(`/integrations/cnblogs/jobs/${cnblogsPublishJob.id}`);
      if (payload?.job) {
        const previous = cnblogsStatusRef.current;
        cnblogsStatusRef.current = payload.job.status;
        setCnblogsPublishJob(payload.job);
        void loadCnblogsChannelDrafts();
        // 状态推进时给出强反馈，避免用户以为发布无响应。
        if (previous === "draft_creating" && payload.job.status === "draft_created") setNotice("博客园草稿已就绪，请确认公开。");
        if (previous === "draft_creating" && payload.job.status === "failed") setNotice(`博客园草稿创建失败：${payload.job.errorMessage ?? "请查看发布记录"}`);
        if (previous === "draft_creating" && payload.job.status === "needs_credentials") setNotice("博客园凭据不完整，请前往账号页配置。");
        if (previous === "confirming" && payload.job.status === "published") {
          setNotice("已成功发布到博客园。");
          // 发布完成：若仍停留在编辑工作区，则离开并回到发布记录查看发布记录。
          if (cnblogsDraft) {
            setCnblogsDraft(undefined);
            setCnblogsDraftSource(undefined);
            setCnblogsEntryChoices(null);
            setActiveView("publish");
          }
        }
        if (previous === "confirming" && payload.job.status === "needs_manual_reconciliation") setNotice("博客园公开未确认，请人工校正发布结果。");
      }
    } catch {
      /* 轮询失败不阻塞界面 */
    }
  };
  const refreshJuejinPublishJob = async () => {
    if (!juejinPublishJob) return;
    try {
      // 该路由返回 { job, draft }；解构出 job 更新，避免丢失任务 id。
      const payload = await request<{ job: JuejinPublishJob }>(`/integrations/juejin/jobs/${juejinPublishJob.id}`);
      if (payload?.job) {
        const previous = juejinStatusRef.current;
        juejinStatusRef.current = payload.job.status;
        setJuejinPublishJob(payload.job);
        void loadJuejinChannelDrafts();
        // 状态推进时给出强反馈，避免用户以为发布无响应。
        if (previous === "draft_creating" && payload.job.status === "draft_created") setNotice("掘金草稿已就绪，请确认公开。");
        if (previous === "draft_creating" && payload.job.status === "failed") setNotice(`掘金草稿创建失败：${payload.job.errorMessage ?? "请查看发布记录"}`);
        if (previous === "draft_creating" && payload.job.status === "needs_credentials") setNotice("掘金凭据不完整，请前往账号页配置。");
        if (previous === "confirming" && payload.job.status === "published") {
          setNotice("已成功发布到掘金。");
          // 发布完成：若仍停留在编辑工作区，则离开并回到发布记录查看发布记录。
          if (juejinDraft) {
            setJuejinDraft(undefined);
            setJuejinDraftSource(undefined);
            setJuejinEntryChoices(null);
            setActiveView("publish");
          }
        }
        if (previous === "confirming" && payload.job.status === "needs_manual_reconciliation") setNotice("掘金公开未确认，请人工校正发布结果。");
      }
    } catch {
      /* 轮询失败不阻塞界面 */
    }
  };
  // 编辑态（尚无发布任务）下，把后台 AI 推荐落库的 suggested_* 回填到当前掘金稿。
  // 只合并分类/标签建议字段，保留用户在标题/正文/摘要/封面上的本地编辑；
  // 返回是否发生了变更，供轮询方在 AI 落库后停止轮询。
  const refreshJuejinChannelDraft = async (): Promise<boolean> => {
    const current = juejinDraftRef.current;
    if (!current || juejinPublishJob) return false;
    const currentId = current.id;
    try {
      const drafts = await request<{ items: JuejinChannelDraft[] }>("/integrations/juejin/channel-drafts");
      const server = drafts.items.find((item) => item.id === currentId);
      if (!server) return false;
      const sameCategory = server.suggestedCategoryId === current.suggestedCategoryId;
      const sameTags = JSON.stringify(server.suggestedTagIds) === JSON.stringify(current.suggestedTagIds);
      if (sameCategory && sameTags) return false;
      setJuejinDraft((existing) => existing && existing.id === currentId
        ? { ...existing, suggestedCategoryId: server.suggestedCategoryId, suggestedTagIds: server.suggestedTagIds }
        : existing);
      return true;
    } catch {
      return false;
    }
  };
  return {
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
    refreshFiftyoneCtoPublishJob
  };
}

export type UseChannelOperationsReturn = ReturnType<typeof useChannelOperations>;
