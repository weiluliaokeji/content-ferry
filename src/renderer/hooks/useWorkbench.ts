import { FormEvent, useEffect, useRef, useState } from "react";
import { request, streamGeneration } from "../api";
import { markdownOffsetAtTextareaTop } from "../utils";
import { appendDraftRunEvent } from "../draft-run-events";
import { continueAfterProjectCreation, resolveInitialResearchDepth, type ProjectCreationMode } from "./project-creation-flow";
import type { AccountPlatform, AccountProfile, ContentBrief, ContentDraft, ContentGenerationReview, ContentOutline, ContentProject, ContentResearch, ContentReview, ContentSourceArticle, ContentSourcePreview, DraftRunEvent, MediaAccount, ResearchDepth, ResearchSource, SpecifiedSource, TitleSuggestion, WechatPublishJob, ZhuqueReport } from "../types";

export interface UseWorkbenchParams {
  accounts: MediaAccount[];
  setAccounts: (value: MediaAccount[]) => void;
  setProjects: (value: ContentProject[]) => void;
  error: string;
  setError: (value: string) => void;
  saving: boolean;
  setSaving: (value: boolean) => void;
  wechatJobs: WechatPublishJob[];
  loadAccounts: () => Promise<void>;
  loadProjects: () => Promise<void>;
  refreshSourcePreview: () => Promise<ContentSourcePreview | undefined>;
  platform: AccountPlatform;
  setPlatform: (value: AccountPlatform) => void;
  displayName: string;
  setDisplayName: (value: string) => void;
  platformExternalId: string;
  setPlatformExternalId: (value: string) => void;
  editing: MediaAccount | undefined;
  setEditing: (value: MediaAccount | undefined) => void;
  editingDisplayName: string;
  setEditingDisplayName: (value: string) => void;
  editingExternalId: string;
  setEditingExternalId: (value: string) => void;
  profile: AccountProfile;
  setProfile: (value: AccountProfile) => void;
}

// 工作台业务域：内容源扫描、项目/简报/研究/提纲/草稿/评审流程
export function useWorkbench(params: UseWorkbenchParams) {
  const {
    accounts, setAccounts, setProjects,
    error, setError, saving, setSaving,
    wechatJobs, loadAccounts, loadProjects, refreshSourcePreview,
    platform, setPlatform, displayName, setDisplayName, platformExternalId, setPlatformExternalId,
    editing, setEditing, editingDisplayName, setEditingDisplayName, editingExternalId, setEditingExternalId,
    profile, setProfile
  } = params;
  const [sourceModalOpen, setSourceModalOpen] = useState(false);
  const [sourcePath, setSourcePath] = useState("");
  const [sourceType, setSourceType] = useState<"vitepress" | "plain">("vitepress");
  const [sourcePreview, setSourcePreview] = useState<ContentSourcePreview>();
  const [sourceCandidatePreview, setSourceCandidatePreview] = useState<ContentSourcePreview>();
  const [libraryPage, setLibraryPage] = useState(1);
  const [publishPendingPage, setPublishPendingPage] = useState(1);
  const [publishCompletedPage, setPublishCompletedPage] = useState(1);
  const [libraryPageSize, setLibraryPageSize] = useState(5);
  const [publishPendingPageSize, setPublishPendingPageSize] = useState(5);
  const [publishCompletedPageSize, setPublishCompletedPageSize] = useState(5);
  const [sourceArticle, setSourceArticle] = useState<ContentSourceArticle>();
  const [articleWorkspacePanel, setArticleWorkspacePanel] = useState<"assistant" | "activity" | "preview" | "settings">("assistant");
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [projectCreationMode, setProjectCreationMode] = useState<ProjectCreationMode>("research");
  const [projectTopic, setProjectTopic] = useState("");
  const [projectTitle, setProjectTitle] = useState("");
  const [projectAccountId, setProjectAccountId] = useState("");
  const [projectObjective, setProjectObjective] = useState("");
  const [projectAudience, setProjectAudience] = useState("");
  const [projectAngle, setProjectAngle] = useState("");
  const [projectSourceNotes, setProjectSourceNotes] = useState("");
  const [projectSpecifiedSources, setProjectSpecifiedSources] = useState("");
  const [projectResearchDepth, setProjectResearchDepth] = useState<ResearchDepth>("balanced");
  const [briefProject, setBriefProject] = useState<ContentProject>();
  const [brief, setBrief] = useState<ContentBrief>();
  const briefRequestVersionRef = useRef(0);
  const titleSuggestionAbortRef = useRef<AbortController | undefined>(undefined);
  const setBriefRequestVersionRef = (value: number | ((prev: number) => number)) => {
    briefRequestVersionRef.current =
      typeof value === "function"
        ? (value as (prev: number) => number)(briefRequestVersionRef.current)
        : value;
  };
  const setTitleSuggestionAbortRef = (value: AbortController | undefined) => {
    titleSuggestionAbortRef.current = value;
  };
  const [briefTitle, setBriefTitle] = useState("");
  const [titleSuggestions, setTitleSuggestions] = useState<string[]>([]);
  const [historicalSeries, setHistoricalSeries] = useState<TitleSuggestion["historicalSeries"]>([]);
  const [titleSuggesting, setTitleSuggesting] = useState(false);
  const [outlineProject, setOutlineProject] = useState<ContentProject>();
  const [outline, setOutline] = useState<ContentOutline>();
  const [outlineHasDraft, setOutlineHasDraft] = useState(false);
  const [outlineGenerating, setOutlineGenerating] = useState(false);
  const [outlineGenerationStatus, setOutlineGenerationStatus] = useState("");
  const [outlineRefinementInstruction, setOutlineRefinementInstruction] = useState("");
  const [outlineRefinementMode, setOutlineRefinementMode] = useState<"structure" | "title">("structure");
  const [outlineRefinementProposal, setOutlineRefinementProposal] = useState<string>();
  const [outlineRefinementBaseMarkdown, setOutlineRefinementBaseMarkdown] = useState<string>();
  const [outlineTitleSuggestions, setOutlineTitleSuggestions] = useState<string[]>([]);
  const [outlineTitleSuggesting, setOutlineTitleSuggesting] = useState(false);
  const [outlineRefining, setOutlineRefining] = useState(false);
  const [outlinePreviousMarkdown, setOutlinePreviousMarkdown] = useState<string>();
  const [outlineRegenerated, setOutlineRegenerated] = useState(false);
  const [titleEditProject, setTitleEditProject] = useState<ContentProject>();
  const [titleEditText, setTitleEditText] = useState("");
  const [titleEditSuggestions, setTitleEditSuggestions] = useState<string[]>([]);
  const [titleEditSuggesting, setTitleEditSuggesting] = useState(false);
  const outlineAbortRef = useRef<AbortController | undefined>(undefined);
  const setOutlineAbortRef = (value: AbortController | undefined) => {
    outlineAbortRef.current = value;
  };
  const [outlineEditorMode, setOutlineEditorMode] = useState<"visual" | "markdown">("visual");
  const [outlineModeScrollOffset, setOutlineModeScrollOffset] = useState(0);
  const outlineMarkdownSourceRef = useRef<HTMLTextAreaElement | null>(null);
  const setOutlineMarkdownSourceRef = (value: HTMLTextAreaElement | null) => {
    outlineMarkdownSourceRef.current = value;
  };
  const [researchProject, setResearchProject] = useState<ContentProject>();
  const [research, setResearch] = useState<ContentResearch>();
  const [researchDepth, setResearchDepth] = useState<ResearchDepth>("balanced");
  const [researchGenerating, setResearchGenerating] = useState(false);
  const [researchFollowUp, setResearchFollowUp] = useState("");
  const [researchSpecifiedSources, setResearchSpecifiedSources] = useState("");
  const [specifiedSourceNotes, setSpecifiedSourceNotes] = useState<Record<string, string>>({});
  const [researchFollowingUp, setResearchFollowingUp] = useState(false);
  const [researchTaskId, setResearchTaskId] = useState<string>();
  const [researchPaused, setResearchPaused] = useState(false);
  const researchPauseRequestedRef = useRef(false);
  const researchAbortRef = useRef<AbortController | undefined>(undefined);
  const setResearchAbortRef = (value: AbortController | undefined) => { researchAbortRef.current = value; };
  const [researchStatus, setResearchStatus] = useState("");
  const [researchElapsedSeconds, setResearchElapsedSeconds] = useState(0);
  const [researchProgressStalled, setResearchProgressStalled] = useState(false);
  const researchStartedAtRef = useRef<number | undefined>(undefined);
  const researchLastProgressAtRef = useRef<number | undefined>(undefined);
  const beginResearchProgress = () => {
    const now = Date.now();
    researchStartedAtRef.current = now;
    researchLastProgressAtRef.current = now;
    setResearchElapsedSeconds(0);
    setResearchProgressStalled(false);
  };
  const noteResearchProgress = () => {
    researchLastProgressAtRef.current = Date.now();
    setResearchProgressStalled(false);
  };
  useEffect(() => {
    if (!researchGenerating && !researchFollowingUp) return;
    const updateProgress = () => {
      const now = Date.now();
      const startedAt = researchStartedAtRef.current;
      const lastProgressAt = researchLastProgressAtRef.current;
      if (startedAt) setResearchElapsedSeconds(Math.max(0, Math.floor((now - startedAt) / 1000)));
      setResearchProgressStalled(Boolean(lastProgressAt && now - lastProgressAt > 45_000));
    };
    updateProgress();
    const timer = window.setInterval(updateProgress, 1_000);
    return () => window.clearInterval(timer);
  }, [researchGenerating, researchFollowingUp]);
  const [researchError, setResearchError] = useState("");
  const [manualSourceTitle, setManualSourceTitle] = useState("");
  const [manualSourceUrl, setManualSourceUrl] = useState("");
  const [manualSourceExcerpt, setManualSourceExcerpt] = useState("");
  const [manualSourceClaims, setManualSourceClaims] = useState("");
  const [draftProject, setDraftProject] = useState<ContentProject>();
  const [draft, setDraft] = useState<ContentDraft>();
  const [draftGenerating, setDraftGenerating] = useState(false);
  const [draftGenerationStatus, setDraftGenerationStatus] = useState("");
  const [draftRunId, setDraftRunId] = useState<string>();
  const [draftRunEvents, setDraftRunEvents] = useState<DraftRunEvent[]>([]);
  const draftAbortRef = useRef<AbortController | undefined>(undefined);
  const setDraftAbortRef = (value: AbortController | undefined) => {
    draftAbortRef.current = value;
  };
  const [reviewProject, setReviewProject] = useState<ContentProject>();
  const [review, setReview] = useState<ContentReview>();
  const [zhuqueReport, setZhuqueReport] = useState<ZhuqueReport>();
  const [zhuqueRunning, setZhuqueRunning] = useState(false);
  const [activeView, setActiveView] = useState<"dashboard" | "library" | "publish" | "skills" | "accounts" | "logs" | "help">("dashboard");
  const addAccount = async (event: FormEvent) => {
    event.preventDefault();
    if (!displayName.trim()) { setError("请填写账号名称。"); return; }
    setSaving(true);
    try { await request<MediaAccount>("/media-accounts", { method: "POST", body: JSON.stringify({ platform, displayName: displayName.trim(), ...(platformExternalId.trim() ? { externalAccountId: platformExternalId.trim() } : {}) }) }); setDisplayName(""); setPlatformExternalId(""); await loadAccounts(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "账号添加失败。"); }
    finally { setSaving(false); }
  };
  const saveProfile = async (event: FormEvent) => {
    event.preventDefault();
    if (!editing) return;
    setSaving(true);
    if (!editingDisplayName.trim()) { setError("请填写账号名称。"); setSaving(false); return; }
    try {
      const renamePayload = editing.platform === "cnblogs" ? { displayName: editingDisplayName.trim(), externalAccountId: editingExternalId.trim() } : { displayName: editingDisplayName.trim() };
      await request<MediaAccount>(`/media-accounts/${editing.id}`, { method: "PUT", body: JSON.stringify(renamePayload) });
      await request<MediaAccount>(`/media-accounts/${editing.id}/profile`, { method: "PUT", body: JSON.stringify(profile) });
      setEditing(undefined); await loadAccounts();
    }
    catch (cause) { setError(cause instanceof Error ? cause.message : "账号定位保存失败。"); }
    finally { setSaving(false); }
  };
  const openSource = async () => {
    setSourceModalOpen(true);
    setSourcePreview(undefined);
    setSourceCandidatePreview(undefined);
    try {
      const source = await request<{ rootPath: string | null; sourceType?: "vitepress" | "plain" }>("/content-source");
      setSourcePath(source.rootPath ?? "");
      setSourceType(source.sourceType ?? "vitepress");
      if (source.rootPath) setSourcePreview(await request<ContentSourcePreview>("/content-source/preview"));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "无法读取文章库设置。"); }
  };
  const scanSource = async (event: FormEvent) => {
    event.preventDefault();
    if (!sourcePath.trim()) { setError("请填写文章库路径。"); return; }
    setSaving(true);
    try {
      setSourceCandidatePreview(await request<ContentSourcePreview>("/content-source/preview-candidate", { method: "POST", body: JSON.stringify({ rootPath: sourcePath.trim(), sourceType }) }));
      setError("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "文章库扫描失败。"); }
    finally { setSaving(false); }
  };
  const connectSource = async () => {
    if (!sourceCandidatePreview) { setError("请先预览文章库，再确认接入。"); return; }
    setSaving(true);
    try {
      await request<{ rootPath: string }>("/content-source", { method: "PUT", body: JSON.stringify({ rootPath: sourcePath.trim(), sourceType }) });
      setSourcePreview(await request<ContentSourcePreview>("/content-source/preview"));
      setSourceCandidatePreview(undefined);
      setError("");
      setSourceModalOpen(false);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "文章库接入失败。"); }
    finally { setSaving(false); }
  };
  const chooseDirectory = async () => {
    if (!window.contentFerry) { setError("浏览文件夹仅在文渡桌面窗口中可用；浏览器访问时请手动粘贴绝对路径。"); return; }
    const selected = await window.contentFerry.selectDirectory();
    if (selected) {
      setSourcePath(selected);
      setSourceCandidatePreview(undefined);
    }
  };
  const openProjectCreator = () => {
    setProjectAccountId(accounts.length === 1 ? accounts[0].id : "");
    setProjectCreationMode("research");
    setProjectModalOpen(true);
  };
  const closeBrief = () => {
    briefRequestVersionRef.current += 1;
    titleSuggestionAbortRef.current?.abort();
    titleSuggestionAbortRef.current = undefined;
    setTitleSuggesting(false);
    setBriefProject(undefined);
    setBrief(undefined);
  };
  const openSourceArticle = async (relativePath: string, panel: "assistant" | "preview" | "settings" = "assistant", showError = true): Promise<boolean> => {
    setSaving(true);
    try {
      setArticleWorkspacePanel(panel);
      setSourceArticle(await request<ContentSourceArticle>(`/content-source/article?path=${encodeURIComponent(relativePath)}`));
      setError("");
      return true;
    } catch (cause) {
      if (showError) setError(cause instanceof Error ? cause.message : "无法打开文章。");
      return false;
    }
    finally { setSaving(false); }
  };
  const saveSourceArticle = async (): Promise<{ success: boolean; markdown?: string; error?: string; sourceArticlePath?: string }> => {
    if (!sourceArticle) return { success: false, error: "没有可保存的文章。" };
    setSaving(true);
    try {
      const saved = await request<ContentSourceArticle>("/content-source/article", {
        method: "PUT",
        body: JSON.stringify({ path: sourceArticle.relativePath, markdown: sourceArticle.markdown })
      });
      setSourceArticle(saved);
      setSourcePreview(await request<ContentSourcePreview>("/content-source/preview"));
      setError("");
      return { success: true, markdown: saved.markdown, sourceArticlePath: saved.relativePath };
    } catch (cause) { const message = cause instanceof Error ? cause.message : "文章保存失败。"; setError(message); return { success: false, error: message }; }
    finally { setSaving(false); }
  };
  const setArticleArchived = async (relativePath: string, archived: boolean) => {
    try {
      await request<ContentSourceArticle>("/content-source/article/archive", {
        method: "PUT",
        body: JSON.stringify({ path: relativePath, archived })
      });
      setSourcePreview(await request<ContentSourcePreview>("/content-source/preview"));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "归档状态更新失败。"); }
  };
  const createProject = async (event: FormEvent) => {
    event.preventDefault();
    const topic = projectTopic.trim();
    const title = projectTitle.trim();
    const targetAccountId = projectAccountId.trim();
    const objective = projectObjective.trim();
    const specifiedSources = projectSpecifiedSources.split(/\r?\n/).map((url) => url.trim()).filter(Boolean);
    if (!topic) { setError("请先填写文章主题或想法。"); return; }
    if (topic.length > 12000) { setError("文章主题或想法不能超过 12000 个字符，请拆分资料后再创建。"); return; }
    if (title.length > 120) { setError("文章标题不能超过 120 个字符，请精简后再创建。"); return; }
    if (specifiedSources.length > 20) { setError("指定资料最多可填写 20 条链接，请分批补充。"); return; }
    if (targetAccountId && !accounts.some((account) => account.id === targetAccountId)) {
      setError("所选发布账号已不存在或刚被修改，请关闭后重新打开“新建文章”再选择。");
      return;
    }
    setSaving(true);
    try {
      const depth = projectResearchDepth;
      const creationMode = projectCreationMode;
      const project = await request<ContentProject>("/content-projects", { method: "POST", body: JSON.stringify({ topic, objective, audience: projectAudience.trim(), angle: projectAngle.trim(), sourceNotes: projectSourceNotes.trim(), specifiedSources, researchDepth: depth, ...(title ? { title } : {}), ...(targetAccountId ? { targetAccountId } : {}) }) });
      setProjectTopic(""); setProjectTitle(""); setProjectAccountId(""); setProjectCreationMode("research");
      setProjectObjective(""); setProjectAudience(""); setProjectAngle(""); setProjectSourceNotes(""); setProjectSpecifiedSources(""); setProjectResearchDepth("balanced");
      setProjectModalOpen(false);
      await continueAfterProjectCreation(project, creationMode, depth, loadProjects, openResearch);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "内容项目创建失败。"); }
    finally { setSaving(false); }
  };
  const deleteProjectDraft = async (project: ContentProject) => {
    const relativePath = project.sourceRelativePath ?? "对应的 VitePress 文章目录";
    const publishJob = wechatJobs.find((job) => job.projectId === project.id || job.sourceRelativePath === project.sourceRelativePath || job.title === project.topic);
    const publishedNotice = publishJob
      ? "\n\n微信公众号中的草稿、已提交任务或已发布文章不会被撤回；文渡会保留微信发布记录。"
      : "";
    const csdnNotice = "\n\n与本文关联的 CSDN 渠道稿（含其本地图片）也会被一并删除，无法恢复。";
    if (!window.confirm(`确定删除本地文章“${project.topic}”吗？\n\n将永久删除 VitePress 文章目录：\n${relativePath}${publishedNotice}${csdnNotice}\n\n此操作不能撤销。`)) return;
    setSaving(true);
    try {
      await request<void>(`/content-projects/${project.id}`, { method: "DELETE" });
      await loadProjects();
      if (sourcePreview) setSourcePreview(await request<ContentSourcePreview>("/content-source/preview"));
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "草稿删除失败。");
    } finally {
      setSaving(false);
    }
  };
  const openBrief = async (project: ContentProject) => {
    const requestVersion = ++briefRequestVersionRef.current;
    titleSuggestionAbortRef.current?.abort();
    setTitleSuggesting(false);
    setBriefProject(project);
    setBrief(undefined);
    setBriefTitle(project.topic);
    setTitleSuggestions([]);
    setHistoricalSeries([]);
    try {
      const [loadedBrief, article] = await Promise.all([
        request<ContentBrief>(`/content-projects/${project.id}/brief`),
        project.sourceRelativePath
          ? request<ContentSourceArticle>(`/content-source/article?path=${encodeURIComponent(project.sourceRelativePath)}`)
          : Promise.resolve(undefined)
      ]);
      if (briefRequestVersionRef.current !== requestVersion) return;
      setBrief(loadedBrief);
      setBriefTitle(article?.title ?? project.topic);
    }
    catch (cause) {
      if (briefRequestVersionRef.current !== requestVersion) return;
      setError(cause instanceof Error ? cause.message : "无法读取创作简报。");
      closeBrief();
    }
  };
  const saveBrief = async (event: FormEvent) => {
    event.preventDefault();
    if (!briefProject || !brief) return;
    setSaving(true);
    try {
      await request<ContentBrief>(`/content-projects/${briefProject.id}/brief`, { method: "PUT", body: JSON.stringify({ topic: brief.topic, objective: brief.objective, audience: brief.audience, angle: brief.angle, sourceNotes: brief.sourceNotes, draftDepthPreference: brief.draftDepthPreference }) });
      if (briefTitle.trim() && briefTitle.trim() !== briefProject.topic) {
        await request<ContentProject>(`/content-projects/${briefProject.id}/title`, { method: "PUT", body: JSON.stringify({ title: briefTitle.trim() }) });
      }
      closeBrief();
      await Promise.all([loadProjects(), refreshSourcePreview()]);
    }
    catch (cause) { setError(cause instanceof Error ? cause.message : "创作简报保存失败。"); }
    finally { setSaving(false); }
  };
  const suggestBriefTitles = async () => {
    if (!briefProject) return;
    titleSuggestionAbortRef.current?.abort();
    const controller = new AbortController();
    titleSuggestionAbortRef.current = controller;
    setTitleSuggestions([]);
    setHistoricalSeries([]);
    setTitleSuggesting(true);
    try {
      const suggested = await request<TitleSuggestion>(`/content-projects/${briefProject.id}/title/suggest`, {
        method: "POST",
        body: JSON.stringify({ topic: brief?.topic ?? briefProject.topic, objective: brief?.objective ?? "", audience: brief?.audience ?? "", angle: brief?.angle ?? "", sourceNotes: brief?.sourceNotes ?? "" }),
        signal: controller.signal
      });
      setTitleSuggestions(suggested.titles);
      setHistoricalSeries(suggested.historicalSeries);
    } catch (cause) {
      if (controller.signal.aborted) return;
      setError(cause instanceof Error ? cause.message : "无法推荐文章标题。");
    } finally {
      if (titleSuggestionAbortRef.current === controller) {
        titleSuggestionAbortRef.current = undefined;
        setTitleSuggesting(false);
      }
    }
  };
  const changeBrief = (field: keyof Omit<ContentBrief, "projectId" | "generatedFromAccountProfile">, value: string | null) => setBrief((current) => current ? { ...current, [field]: value as ContentBrief[typeof field] } : current);
  const waitForResearchTask = async (project: ContentProject, taskId: string, signal: AbortSignal): Promise<ContentResearch> => {
    for (let attempt = 0; attempt < 300; attempt += 1) {
      if (signal.aborted) throw new Error("已停止本次补研；已保存的资料卡仍保留，可以稍后重试。");
      const result = await request<{ items: Array<{ id: string; status: string; lastCheckpoint: string; lastError: string; lastHeartbeatAt?: string }> }>(`/content-projects/${project.id}/research/tasks`);
      const task = result.items.find((item) => item.id === taskId);
      if (!task) throw new Error("找不到补研任务，可能已被清理。");
      setResearchTaskId(task.id);
      setResearchStatus(task.lastCheckpoint || "阿文正在后台补研…");
      const heartbeatAt = task.lastHeartbeatAt ? Date.parse(task.lastHeartbeatAt) : NaN;
      if (Number.isFinite(heartbeatAt)) researchLastProgressAtRef.current = heartbeatAt;
      if (task.status === "paused") {
        setResearchPaused(true);
        throw new Error("补研已暂停，可点击“继续补研”恢复。");
      }
      if (task.status === "completed" || task.status === "completed_with_warnings") return request<ContentResearch>(`/content-projects/${project.id}/research`);
      if (task.status === "failed" || task.status === "cancelled") throw new Error(task.lastError || (task.status === "cancelled" ? "本次补研已取消。" : "后台补研失败。"));
      await new Promise<void>((resolve) => window.setTimeout(resolve, 2000));
    }
    throw new Error("后台补研等待时间过长，请稍后重新打开资料窗口查看。");
  };
  const openResearch = async (project: ContentProject, generate = false, requestedDepth?: ResearchDepth) => {
    setResearchProject(project);
    setResearch(undefined);
    setResearchFollowUp("");
    setResearchTaskId(undefined);
    setResearchPaused(false);
    researchPauseRequestedRef.current = false;
    setManualSourceTitle("");
    setManualSourceUrl("");
    setManualSourceExcerpt("");
    setManualSourceClaims("");
    setResearchError("");
    setResearchDepth(requestedDepth ?? "balanced");
    try {
      if (generate) {
        const existingResearch = requestedDepth ? undefined : await request<ContentResearch>(`/content-projects/${project.id}/research`);
        const depth = resolveInitialResearchDepth(requestedDepth, existingResearch?.plan?.depth);
        setResearchDepth(depth);
        setResearchGenerating(true);
        beginResearchProgress();
        setResearchStatus("阿文正在检索官方与公开网页，并整理可追溯资料卡…");
        const controller = new AbortController();
        researchAbortRef.current = controller;
        const research = await streamGeneration<ContentResearch>(`/content-projects/${project.id}/research/generate`, controller.signal, (event, data) => {
          if (typeof data.taskId === "string") setResearchTaskId(data.taskId);
          if (event === "status") { setResearchStatus(String((data as { message?: string }).message ?? "阿文正在补研…")); noteResearchProgress(); }
          if (event === "paused") setResearchPaused(true);
          if (event === "complete") setResearch(data as unknown as ContentResearch);
        }, JSON.stringify({ depth }));
        setResearch(research);
        setResearchDepth(research.plan?.depth ?? depth);
        setResearchStatus("");
        await loadProjects();
      } else {
        const [savedResearch, taskResult] = await Promise.all([
          request<ContentResearch>(`/content-projects/${project.id}/research`),
          request<{ items: Array<{ id: string; status: string }> }>(`/content-projects/${project.id}/research/tasks`)
        ]);
        const activeTask = taskResult.items.find((task) => ["queued", "running", "paused"].includes(task.status));
        const depth = resolveInitialResearchDepth(requestedDepth, savedResearch.plan?.depth);
        if (!activeTask) {
          setResearch(savedResearch);
          setResearchDepth(depth);
        } else {
          setResearch(savedResearch);
          setResearchGenerating(true);
          beginResearchProgress();
          const controller = new AbortController();
          researchAbortRef.current = controller;
          const recovered = await waitForResearchTask(project, activeTask.id, controller.signal);
          setResearch(recovered);
          setResearchDepth(recovered.plan?.depth ?? depth);
          await loadProjects();
        }
      }
    } catch (cause) {
      setResearchError(researchPauseRequestedRef.current ? "补研已暂停，可点击“继续补研”恢复。已保存的资料卡仍保留。" : researchAbortRef.current?.signal.aborted ? "已停止本次补研；已保存的资料卡仍保留，可以稍后重试。" : cause instanceof Error ? cause.message : "联网补研失败。");
    } finally {
      setResearchGenerating(false);
      researchAbortRef.current = undefined;
      researchPauseRequestedRef.current = false;
      setResearchStatus("");
    }
  };
  const updateResearchAdoption = async (source: ResearchSource, adoptionStatus: ResearchSource["adoptionStatus"]) => {
    if (!researchProject) return;
    try {
      const next = await request<ContentResearch>(`/content-projects/${researchProject.id}/research/sources/${source.id}`, {
        method: "PATCH", body: JSON.stringify({ adoptionStatus })
      });
      setResearch(next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "资料卡更新失败。");
    }
  };
  const splitResearchSource = async (source: ResearchSource) => {
    if (!researchProject) return;
    try {
      setResearch(await request<ContentResearch>(`/content-projects/${researchProject.id}/research/sources/${source.id}/split`, { method: "POST" }));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "资料卡拆分失败。"); }
  };
  const mergeResearchSources = async (target: ResearchSource, source: ResearchSource) => {
    if (!researchProject || target.id === source.id) return;
    try {
      setResearch(await request<ContentResearch>(`/content-projects/${researchProject.id}/research/sources/${source.id}/merge`, {
        method: "POST", body: JSON.stringify({ targetId: target.id })
      }));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "资料卡合并失败。"); }
  };
  const toggleResearchSource = async (source: ResearchSource) => updateResearchAdoption(source, source.adoptionStatus === "adopted" ? "rejected" : "adopted");
  const updateSpecifiedSource = async (source: SpecifiedSource, status: SpecifiedSource["status"]) => {
    if (!researchProject) return;
    const note = (specifiedSourceNotes[source.id] ?? (status === "failed" ? source.failureReason : source.verificationNote)).trim();
    try {
      const next = await request<ContentResearch>(`/content-projects/${researchProject.id}/research/specified-sources/${source.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status, verificationNote: status === "verified" ? note : "", failureReason: status === "failed" ? note : "" })
      });
      setResearch(next);
      setSpecifiedSourceNotes((current) => ({ ...current, [source.id]: "" }));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "指定资料状态更新失败。"); }
  };
  const continueResearch = async () => {
    const specifiedSources = researchSpecifiedSources.split(/\r?\n/).map((url) => url.trim()).filter(Boolean);
    if (!researchProject || (!researchFollowUp.trim() && specifiedSources.length === 0) || researchFollowingUp) return;
    if (specifiedSources.length > 20) { setError("指定资料最多可填写 20 条链接，请分批补充。"); return; }
    setResearchFollowingUp(true);
    beginResearchProgress();
    setResearchError("");
    const message = researchFollowUp.trim() || "请逐条处理本轮指定资料：提取正文、生成可追溯资料卡，并说明内容与本文主题的关联、时效和证据边界。";
    setResearchStatus(researchFollowUp.trim() ? "阿文正在针对你的补充继续联网补研…" : "阿文正在获取指定资料并生成资料卡…");
    try {
      const controller = new AbortController();
      researchAbortRef.current = controller;
      const payload = JSON.stringify({ message, specifiedSources, depth: researchDepth });
      const next = await streamGeneration<ContentResearch>(`/content-projects/${researchProject.id}/research/follow-up`, controller.signal, (event, data) => {
        if (typeof data.taskId === "string") setResearchTaskId(data.taskId);
        if (event === "status") { setResearchStatus(String((data as { message?: string }).message ?? "阿文正在补研…")); noteResearchProgress(); }
        if (event === "paused") setResearchPaused(true);
        if (event === "complete") setResearch(data as unknown as ContentResearch);
      }, payload);
      setResearch(next);
      setResearchFollowUp("");
      setResearchSpecifiedSources("");
      setResearchStatus("");
      await loadProjects();
    } catch (cause) {
      setResearchError(researchPauseRequestedRef.current ? "补研已暂停，可点击“继续补研”恢复。已保存的资料卡仍保留。" : researchAbortRef.current?.signal.aborted ? "已停止本次补研；已保存的资料卡仍保留，可以稍后重试。" : cause instanceof Error ? cause.message : "补充资料失败。请检查模型连接后重试。");
    } finally {
      setResearchFollowingUp(false);
      researchAbortRef.current = undefined;
      researchPauseRequestedRef.current = false;
      setResearchStatus("");
      researchStartedAtRef.current = undefined;
      researchLastProgressAtRef.current = undefined;
      setResearchElapsedSeconds(0);
      setResearchProgressStalled(false);
    }
  };
  const refreshResearch = async () => {
    if (!researchProject || researchFollowingUp) return;
    setResearchFollowingUp(true);
    beginResearchProgress();
    setResearchError("");
    setResearchStatus("阿文正在刷新产品能力、价格、规则和版本等易变事实…");
    try {
      const controller = new AbortController();
      researchAbortRef.current = controller;
      const next = await streamGeneration<ContentResearch>(`/content-projects/${researchProject.id}/research/refresh`, controller.signal, (event, data) => {
        if (typeof data.taskId === "string") setResearchTaskId(data.taskId);
        if (event === "status") { setResearchStatus(String((data as { message?: string }).message ?? "阿文正在刷新资料…")); noteResearchProgress(); }
        if (event === "paused") setResearchPaused(true);
        if (event === "complete") setResearch(data as unknown as ContentResearch);
      }, JSON.stringify({ depth: researchDepth }));
      setResearch(next);
      await loadProjects();
    } catch (cause) {
      setResearchError(researchPauseRequestedRef.current ? "资料刷新已暂停，可点击“继续补研”恢复。已有资料仍保留。" : researchAbortRef.current?.signal.aborted ? "资料刷新已停止；已有资料仍保留。" : cause instanceof Error ? cause.message : "资料刷新失败。已有资料仍保留。");
    } finally {
      setResearchFollowingUp(false);
      researchAbortRef.current = undefined;
      researchPauseRequestedRef.current = false;
      setResearchStatus("");
      researchStartedAtRef.current = undefined;
      researchLastProgressAtRef.current = undefined;
      setResearchElapsedSeconds(0);
      setResearchProgressStalled(false);
    }
  };
  const cancelResearch = async () => {
    if (!researchTaskId || !researchProject) return;
    try {
      await request(`/content-projects/${researchProject.id}/research/tasks/${researchTaskId}/cancel`, { method: "POST" });
      researchAbortRef.current?.abort();
    } catch (cause) { setResearchError(cause instanceof Error ? cause.message : "无法取消补研任务。"); }
  };
  const pauseResearch = async () => {
    if (!researchTaskId || !researchProject) return;
    try {
      await request(`/content-projects/${researchProject.id}/research/tasks/${researchTaskId}/pause`, { method: "POST" });
      setResearchPaused(true);
      setResearchError("补研已暂停，可点击“继续补研”恢复。已保存的资料卡仍保留。");
      researchPauseRequestedRef.current = true;
      researchAbortRef.current?.abort();
    } catch (cause) { setResearchError(cause instanceof Error ? cause.message : "无法暂停补研任务。"); }
  };
  const resumeResearch = async () => {
    if (!researchTaskId || !researchProject) return;
    try {
      await request(`/content-projects/${researchProject.id}/research/tasks/${researchTaskId}/resume`, { method: "POST" });
      setResearchPaused(false);
      researchPauseRequestedRef.current = false;
      setResearchError("");
      void openResearch(researchProject, false);
    } catch (cause) { setResearchError(cause instanceof Error ? cause.message : "无法恢复补研任务。"); }
  };
  const retryResearchTask = async (taskId: string) => {
    if (!researchProject) return;
    try {
      setResearchError("");
      await request(`/content-projects/${researchProject.id}/research/tasks/${taskId}/retry`, { method: "POST" });
      await openResearch(researchProject, false);
    } catch (cause) {
      setResearchError(cause instanceof Error ? cause.message : "无法沿用原请求重试补研。");
    }
  };
  const archiveResearchTask = async (taskId: string) => {
    if (!researchProject) return;
    if (!window.confirm("仅从调研历史中移除这条记录，不会删除资料卡、结论或审计记录。继续吗？")) return;
    try {
      setResearchError("");
      await request(`/content-projects/${researchProject.id}/research/tasks/${taskId}/archive`, { method: "POST" });
      await openResearch(researchProject, false);
    } catch (cause) {
      setResearchError(cause instanceof Error ? cause.message : "无法移除调研失败记录。");
    }
  };
  const addManualResearchSource = async () => {
    if (!researchProject || !manualSourceTitle.trim() || !manualSourceExcerpt.trim()) return;
    setResearchFollowingUp(true);
    try {
      const updated = await request<ContentResearch>(`/content-projects/${researchProject.id}/research/sources`, {
        method: "POST",
        body: JSON.stringify({
          title: manualSourceTitle.trim(),
          ...(manualSourceUrl.trim() ? { url: manualSourceUrl.trim() } : {}),
          excerpt: manualSourceExcerpt.trim(),
          keyClaims: manualSourceClaims.split(/\r?\n/).map((claim) => claim.trim()).filter(Boolean)
        })
      });
      setResearch(updated);
      setManualSourceTitle(""); setManualSourceUrl(""); setManualSourceExcerpt(""); setManualSourceClaims("");
    } catch (cause) { setResearchError(cause instanceof Error ? cause.message : "手工资料卡保存失败。"); }
    finally { setResearchFollowingUp(false); }
  };
  const generateOutline = async (project: ContentProject, previousMarkdown?: string) => {
    setOutlineProject(project); setOutline(undefined); setOutlineHasDraft(false); setSaving(false); setOutlineGenerationStatus("正在准备生成任务…"); setOutlineRefinementProposal(undefined); setOutlineRefinementBaseMarkdown(undefined); setOutlinePreviousMarkdown(previousMarkdown);
    try {
      const controller = new AbortController();
      outlineAbortRef.current = controller;
      setOutlineGenerating(true);
      setOutline({ projectId: project.id, markdown: "", generatedFromBrief: true });
      const generated = await streamGeneration<ContentOutline>(`/content-projects/${project.id}/outline/generate/stream`, controller.signal, (event, data) => {
      if (event === "delta") setOutline((current) => current ? { ...current, markdown: String(data.markdown ?? ""), generationReview: data.generationReview as ContentOutline["generationReview"] } : current);
        if (event === "status") setOutlineGenerationStatus(String(data.message ?? "AI 正在生成…"));
      });
      setOutline(generated);
    }
    catch (cause) { if (!(cause instanceof Error && /已停止本次 AI 生成/.test(cause.message))) setError(cause instanceof Error ? cause.message : "无法生成提纲。"); setOutlineProject(undefined); }
    finally { setOutlineGenerating(false); outlineAbortRef.current = undefined; }
  };
  const openOutline = async (project: ContentProject) => {
    setOutlineProject(project); setOutline(undefined); setOutlineHasDraft(false); setSaving(false); setOutlineEditorMode("visual"); setOutlineModeScrollOffset(0); setOutlineRefinementMode("structure"); setOutlineRefinementInstruction(""); setOutlineRefinementProposal(undefined); setOutlineRefinementBaseMarkdown(undefined); setOutlineTitleSuggestions([]); setOutlineTitleSuggesting(false); setOutlinePreviousMarkdown(undefined); setOutlineRegenerated(false);
    try {
      const draft = await request<ContentOutline | null>(`/content-projects/${project.id}/outline/draft`);
      if (draft?.markdown.trim()) {
        const review = await request<{ review: NonNullable<ContentOutline["generationReview"]> | null }>(`/content-projects/${project.id}/outline/generation-review`);
        setOutline({ ...draft, generationReview: review.review }); setOutlineHasDraft(true); return;
      }
      if (project.outlineReady) {
        const saved = await request<ContentOutline>(`/content-projects/${project.id}/outline`);
        const review = await request<{ review: NonNullable<ContentOutline["generationReview"]> | null }>(`/content-projects/${project.id}/outline/generation-review`);
        setOutline({ ...saved, generationReview: review.review }); return;
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : "无法读取文章提纲。"); setOutlineProject(undefined); return; }
    await generateOutline(project);
  };
  const reviewOutline = async () => {
    if (!outlineProject || !outline || outlineGenerating) return;
    setOutlineGenerating(true); setOutlineGenerationStatus("独立评审正在检查提纲；未通过时会保留内容并说明原因…");
    try {
      const reviewed = await request<{ markdown: string; generationReview: NonNullable<ContentOutline["generationReview"]> }>(`/content-projects/${outlineProject.id}/outline/review`, {
        method: "POST", body: JSON.stringify({ markdown: outline.markdown })
      });
      setOutline({ ...outline, markdown: reviewed.markdown, generationReview: reviewed.generationReview });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "提纲评审失败。");
    } finally { setOutlineGenerating(false); setOutlineGenerationStatus(""); }
  };
  const regenerateOutline = async (project: ContentProject) => {
    if (outlineGenerating) return;
    let previous: string | undefined;
    try {
      if (project.outlineReady) {
        const existing = await request<ContentOutline>(`/content-projects/${project.id}/outline`);
        previous = existing?.markdown?.trim() ? existing.markdown : undefined;
      } else if (project.outlineDraftReady) {
        const draft = await request<ContentOutline | null>(`/content-projects/${project.id}/outline/draft`);
        previous = draft?.markdown?.trim() ? draft.markdown : undefined;
      }
    } catch {
      previous = undefined;
    }
    setOutlineRegenerated(true);
    await generateOutline(project, previous);
  };
  const openTitleEdit = (project: ContentProject) => {
    setTitleEditProject(project); setTitleEditText(project.topic); setTitleEditSuggestions([]); setTitleEditSuggesting(false);
  };
  const closeTitleEdit = () => { setTitleEditProject(undefined); setTitleEditText(""); setTitleEditSuggestions([]); setTitleEditSuggesting(false); };
  const suggestResearchTitle = async () => {
    if (!titleEditProject || titleEditSuggesting) return;
    setTitleEditSuggesting(true); setTitleEditSuggestions([]);
    try {
      const brief = await request<ContentBrief>(`/content-projects/${titleEditProject.id}/brief`);
      const suggested = await request<TitleSuggestion>(`/content-projects/${titleEditProject.id}/title/suggest`, {
        method: "POST",
        body: JSON.stringify({ topic: brief.topic || titleEditProject.topic, objective: brief.objective, audience: brief.audience, angle: brief.angle, sourceNotes: brief.sourceNotes })
      });
      setTitleEditSuggestions(suggested.titles);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法推荐文章标题。");
    } finally { setTitleEditSuggesting(false); }
  };
  const saveTitleEdit = async () => {
    if (!titleEditProject || !titleEditText.trim()) return;
    try {
      const updated = await request<ContentProject>(`/content-projects/${titleEditProject.id}/title`, { method: "PUT", body: JSON.stringify({ title: titleEditText.trim() }) });
      await Promise.all([loadProjects(), refreshSourcePreview()]);
      // 改标题会同时改写文章 H1 并按新标题重命名文章目录，服务端返回的是改名后的项目快照。
      // 资料工作台用的是打开时的项目副本，这里必须同步，否则界面仍显示旧标题、旧路径。
      setResearchProject((current) => current && current.id === titleEditProject.id ? { ...current, ...updated } : current);
      closeTitleEdit();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "文章标题保存失败。");
    }
  };
  const switchOutlineToMarkdown = (offset: number) => {
    setOutlineModeScrollOffset(offset);
    setOutlineEditorMode("markdown");
  };
  const switchOutlineToVisual = () => {
    const textarea = outlineMarkdownSourceRef.current;
    if (textarea) setOutlineModeScrollOffset(markdownOffsetAtTextareaTop(textarea, outline?.markdown ?? ""));
    setOutlineEditorMode("visual");
  };
  const saveOutline = async (event: FormEvent) => {
    event.preventDefault(); if (!outlineProject || !outline) return;
    setSaving(true);
      try {
        await request<ContentOutline>(`/content-projects/${outlineProject.id}/outline`, { method: "PUT", body: JSON.stringify({ markdown: outline.markdown }) });
        setOutlineProject(undefined); setOutline(undefined); setOutlineHasDraft(false); await loadProjects();
      }
    catch (cause) { setError(cause instanceof Error ? cause.message : "提纲保存失败。"); }
    finally { setSaving(false); }
  };
  const saveOutlineDraft = async () => {
    if (!outlineProject || !outline?.markdown.trim()) return;
    setSaving(true);
    try { await request<ContentOutline>(`/content-projects/${outlineProject.id}/outline/draft`, { method: "PUT", body: JSON.stringify({ markdown: outline.markdown }) }); setOutlineHasDraft(true); await loadProjects(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "提纲暂存失败。"); }
    finally { setSaving(false); }
  };
  const refineOutline = async () => {
    if (!outlineProject || !outline || !outlineRefinementInstruction.trim() || outlineGenerating) return;
    const baseMarkdown = outline.markdown;
    setOutlineRefining(true); setOutlineRefinementProposal(undefined);
    setOutlineRefinementBaseMarkdown(undefined);
    try {
      const refined = await request<ContentOutline>(`/content-projects/${outlineProject.id}/outline/refine`, {
        method: "POST",
        body: JSON.stringify({ markdown: outline.markdown, instruction: outlineRefinementInstruction.trim() })
      });
      setOutlineRefinementProposal(refined.markdown);
      setOutlineRefinementBaseMarkdown(baseMarkdown);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "提纲优化失败。");
    } finally { setOutlineRefining(false); }
  };
  const suggestOutlineTitles = async () => {
    if (!outlineProject || outlineTitleSuggesting) return;
    setOutlineTitleSuggesting(true); setOutlineTitleSuggestions([]);
    try {
      const brief = await request<ContentBrief>(`/content-projects/${outlineProject.id}/brief`);
      const suggested = await request<TitleSuggestion>(`/content-projects/${outlineProject.id}/title/suggest`, {
        method: "POST",
        body: JSON.stringify({ topic: brief.topic || outlineProject.topic, objective: brief.objective, audience: brief.audience, angle: brief.angle, sourceNotes: brief.sourceNotes })
      });
      setOutlineTitleSuggestions(suggested.titles);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法推荐文章标题。");
    } finally { setOutlineTitleSuggesting(false); }
  };
  const applyOutlineTitle = (title: string) => {
    if (!outline || !title.trim()) return;
    setOutlinePreviousMarkdown(outline.markdown);
    setOutline({ ...outline, markdown: replaceLeadingOutlineTitle(outline.markdown, title.trim()) });
    setOutlineTitleSuggestions([]);
  };
  const applyOutlineRefinement = () => {
    if (!outline || !outlineRefinementProposal?.trim() || outlineRefinementBaseMarkdown === undefined || outline.markdown !== outlineRefinementBaseMarkdown) return;
    setOutlinePreviousMarkdown(outline.markdown);
    setOutline({ ...outline, markdown: outlineRefinementProposal });
    setOutlineRefinementProposal(undefined);
    setOutlineRefinementBaseMarkdown(undefined);
    setOutlineRefinementInstruction("");
  };
  const discardOutlineRefinement = () => { setOutlineRefinementProposal(undefined); setOutlineRefinementBaseMarkdown(undefined); };
  const undoOutlineRefinement = () => {
    if (!outline || outlinePreviousMarkdown === undefined) return;
    setOutline({ ...outline, markdown: outlinePreviousMarkdown });
    setOutlinePreviousMarkdown(undefined);
    setOutlineRegenerated(false);
  };
  const openDraftByWorkflow = async (project: ContentProject) => {
    setDraftProject(project); setDraft(undefined); setSaving(false); setDraftGenerationStatus("");
    setArticleWorkspacePanel("assistant");
    try {
      const previousRun = await request<{ run: { id: string } | null; events: DraftRunEvent[] }>(`/content-projects/${project.id}/draft-runs/latest`);
      setDraftRunId(previousRun.run?.id);
      setDraftRunEvents(previousRun.events);
      let opened: ContentDraft;
      if (project.draftReady) opened = await request<ContentDraft>(`/content-projects/${project.id}/draft`);
      else {
        const controller = new AbortController();
        draftAbortRef.current = controller;
        setDraftGenerating(true);
        setDraftGenerationStatus("正在准备正文生成任务…");
        setDraft({ projectId: project.id, markdown: "", generatedFromOutline: true, sourceRelativePath: project.sourceRelativePath });
        opened = await streamGeneration<ContentDraft>(`/content-projects/${project.id}/draft/generate/stream`, controller.signal, (event, data) => {
          if (event === "delta") setDraft((current) => current ? { ...current, markdown: String(data.markdown ?? "") } : current);
          if (event === "status") setDraftGenerationStatus(String(data.message ?? "AI 正在起草正文…"));
          if (event === "draft-run" && typeof data.runId === "string") { setDraftRunId(data.runId); setDraftRunEvents([]); }
          if (event === "draft-event") setDraftRunEvents((current) => appendDraftRunEvent(current, data));
        });
      }
      setDraft(opened);
      if (opened.sourceRelativePath && opened.sourceRelativePath !== project.sourceRelativePath) {
        setDraftProject({ ...project, sourceRelativePath: opened.sourceRelativePath });
      }
    }
    catch (cause) { if (!(cause instanceof Error && /已停止本次 AI 生成/.test(cause.message))) setError(cause instanceof Error ? cause.message : "无法起草正文。"); setDraftProject(undefined); }
    finally { setDraftGenerating(false); draftAbortRef.current = undefined; }
  };
  const stopDraftGeneration = async () => {
    draftAbortRef.current?.abort();
  };
  const openDraft = async (project: ContentProject) => {
    if (project.draftReady) return openDraftByWorkflow(project);
    try {
      const previous = await request<{ run: { id: string; status: string } | null; events: DraftRunEvent[];
        candidate: { markdown: string; revisionSha256: string } | null; candidateOutlineMatches: boolean;
        candidateArticleMatches: boolean; candidateReview: ContentGenerationReview | null }>(`/content-projects/${project.id}/draft-runs/latest`);
      if (previous.run && previous.candidate) {
        setDraftProject(project);
        setDraftRunId(previous.run.id);
        setDraftRunEvents(previous.events);
        setDraft({ projectId: project.id, markdown: previous.candidate.markdown, generatedFromOutline: true,
          sourceRelativePath: project.sourceRelativePath, recoveredCandidate: true,
          generationReview: previous.candidateReview,
          recoveryOutlineChanged: !previous.candidateOutlineMatches,
          recoveryArticleChanged: !previous.candidateArticleMatches });
        setDraftGenerating(false);
        setDraftGenerationStatus(previous.candidateOutlineMatches
          ? "已恢复上次未保存的候选正文；请核对评审与实践记录。"
          : "已恢复上次未保存的候选正文；提纲后来发生变化，请重新核对内容。");
        setArticleWorkspacePanel("activity");
        return;
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法检查上次的正文候选稿，请重试。");
      return;
    }
    return openDraftByWorkflow(project);
  };
  const openDraftDirectly = async (project: ContentProject) => {
    if (!project.sourceRelativePath) {
      setError("这篇文章还没有保存到本地文章库，暂时无法直接编辑。");
      return;
    }
    setSaving(true);
    setDraftProject(undefined);
    setDraft(undefined);
    setDraftGenerationStatus("");
    setArticleWorkspacePanel("assistant");
    try {
      const article = await request<ContentSourceArticle>(`/content-source/article?path=${encodeURIComponent(project.sourceRelativePath)}`);
      setDraftProject(project);
      setDraft({ projectId: project.id, markdown: article.markdown, generatedFromOutline: false, sourceRelativePath: article.relativePath });
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法打开正文编辑器。");
    } finally {
      setSaving(false);
    }
  };
  const resumeDraftCandidate = async (scopeAdjustment?: string) => {
    if (!draftProject || !draftRunId || draftGenerating) return;
    if (draft?.recoveredCandidate || scopeAdjustment) {
      const controller = new AbortController();
      draftAbortRef.current = controller;
      setDraftGenerating(true);
      setDraftGenerationStatus(scopeAdjustment ? "正在按你确认的文章范围修订并复审…" : "正在从已保存候选正文继续评审…");
      try {
        const opened = await streamGeneration<ContentDraft>(`/content-projects/${draftProject.id}/draft/generate/stream`, controller.signal, (event, data) => {
          if (event === "delta") setDraft((current) => current ? { ...current, markdown: String(data.markdown ?? "") } : current);
          if (event === "status") setDraftGenerationStatus(String(data.message ?? "正在复核候选正文…"));
          if (event === "draft-run" && typeof data.runId === "string") { setDraftRunId(data.runId); setDraftRunEvents([]); }
          if (event === "draft-event") setDraftRunEvents((current) => appendDraftRunEvent(current, data));
        }, JSON.stringify({ resumeCandidateRunId: draftRunId, ...(scopeAdjustment ? { scopeAdjustment } : {}) }));
        setDraft({ ...opened, recoveredCandidate: false, recoveryOutlineChanged: false, recoveryArticleChanged: false });
      } catch (cause) {
        if (!(cause instanceof Error && /已停止本次 AI 生成/.test(cause.message))) {
          setError(cause instanceof Error ? cause.message : "无法继续评审已恢复的候选正文。");
        }
      } finally {
        setDraftGenerating(false);
        draftAbortRef.current = undefined;
      }
      return;
    }
  };
  const continueDraftAfterPractice = async () => {
    if (!draftProject || draftGenerating) return;
    if (draft?.recoveredCandidate && draftRunId) return resumeDraftCandidate();
    await openDraftByWorkflow(draftProject);
  };
  const adjustDraftScope = async (scopeAdjustment: string) => resumeDraftCandidate(scopeAdjustment);
  const saveDraft = async (): Promise<{ success: boolean; markdown?: string; error?: string }> => {
    if (!draftProject || !draft) return { success: false, error: "没有可保存的草稿。" };
    setSaving(true);
    try {
      const saved = await request<ContentDraft>(`/content-projects/${draftProject.id}/draft`, { method: "PUT", body: JSON.stringify({ markdown: draft.markdown }) });
      setDraft((current) => current ? { ...current, markdown: saved.markdown, sourceRelativePath: saved.sourceRelativePath,
        recoveredCandidate: false, recoveryOutlineChanged: false, recoveryArticleChanged: false } : current);
      if (saved.sourceRelativePath) setDraftProject((current) => current ? { ...current, sourceRelativePath: saved.sourceRelativePath ?? current.sourceRelativePath } : current);
      await loadProjects();
      return { success: true, markdown: saved.markdown };
    }
    catch (cause) { const message = cause instanceof Error ? cause.message : "正文草稿保存失败。"; setError(message); return { success: false, error: message }; }
    finally { setSaving(false); }
  };
  const openReview = async (project: ContentProject) => {
    setReviewProject(project); setReview(undefined); setZhuqueReport(undefined);
    try { setReview(await request<ContentReview>(`/content-projects/${project.id}/review`)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "无法打开发之前优化。"); setReviewProject(undefined); }
  };
  const openZhuque = async () => {
    if (window.contentFerry) {
      await window.contentFerry.openZhuque();
      return;
    }
    window.open("https://matrix.tencent.com/ai-detect/ai_gen_txt/", "_blank", "noopener,noreferrer");
  };
  const runZhuque = async () => {
    if (!reviewProject || !review) return;
    if (!window.contentFerry) {
      setError("朱雀自动检测需要在文渡桌面应用中运行。");
      return;
    }
    setZhuqueRunning(true);
    try {
      const currentDraft = await request<ContentDraft>(`/content-projects/${reviewProject.id}/draft`);
      const result = await window.contentFerry.runZhuqueDetection(currentDraft.markdown);
      if (result.status === "completed" && result.result) {
        setReview({ ...review, aiCheckResult: result.result });
        setZhuqueReport(result.report);
        setError("");
      } else {
        setError(result.message ?? "朱雀检测需要你接管浏览器。处理完成后再次点击自动检测即可继续。");
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : "朱雀自动检测失败。"); }
    finally { setZhuqueRunning(false); }
  };
  const saveReview = async (status: ContentReview["status"]) => {
    if (!reviewProject || !review) return;
    setSaving(true);
    try { await request<ContentReview>(`/content-projects/${reviewProject.id}/review`, { method: "PUT", body: JSON.stringify({ ...review, status }) }); setReviewProject(undefined); setReview(undefined); await loadProjects(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "发布前优化结果保存失败。"); }
    finally { setSaving(false); }
  };
  const optimizeDraft = async () => {
    if (!reviewProject || !review) return;
    setSaving(true);
    try {
      const revised = await request<ContentDraft>(`/content-projects/${reviewProject.id}/draft/revise`, {
        method: "POST",
        body: JSON.stringify({ aiCheckResult: review.aiCheckResult, guidance: review.notes })
      });
      await request<ContentReview>(`/content-projects/${reviewProject.id}/review`, {
        method: "PUT",
        body: JSON.stringify({ ...review, status: "needs_revision" })
      });
      setDraftProject(reviewProject);
      setDraft(revised);
      setReviewProject(undefined);
      setReview(undefined);
      setError("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "AI 优化正文失败。"); }
    finally { setSaving(false); }
  };
  return {
    activeView,
    setActiveView,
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
    projectCreationMode,
    setProjectCreationMode,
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
    regenerateOutline,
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
    stopDraftGeneration,
    continueDraftAfterPractice,
    adjustDraftScope,
    saveDraft,
    openReview,
    openZhuque,
    runZhuque,
    saveReview,
    optimizeDraft
  };
}

export type UseWorkbenchReturn = ReturnType<typeof useWorkbench>;

function replaceLeadingOutlineTitle(markdown: string, title: string): string {
  const leadingTitle = /^\s*#\s+[^\r\n]+/;
  return leadingTitle.test(markdown)
    ? markdown.replace(leadingTitle, `# ${title}`)
    : `# ${title}\n\n${markdown.trimStart()}`;
}
