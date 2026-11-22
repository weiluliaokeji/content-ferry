import { contextBridge, ipcRenderer } from "electron";

type ZhuqueDetectionResponse = {
  status: "completed" | "needs_user";
  result?: string;
  report?: {
    verdict: string;
    humanPercent: number | null;
    uncertainPercent: number | null;
    aiPercent: number | null;
    ratioSource: "official" | "segments";
    segments: Array<{ text: string; kind: "human" | "uncertain" | "ai" }>;
  };
  message?: string;
};

type AppSettingsContract = {
  schemaVersion: 1;
  dataDir: string;
  agentWorkspaceDir: string;
  firstRunCompleted: boolean;
  aiInitStatus: "not_initialized" | "ready" | "login_required" | "binary_missing";
  codexBinaryPath: string | null;
  auditAiCalls: boolean;
  imageReviewMode: "disabled" | "current" | "specific";
  imageReviewProvider: string | null;
  createdAt: string;
  updatedAt: string;
};

type CodexStatusContract = { ok: boolean; binaryPath: string | null; authenticated: boolean; authMethod?: string; reason?: string };

type MermaidRenderContract = { ok: true; dataUrl: string; width?: number; height?: number } | { ok: false; error: string };

type FiftyoneCtoCategoryOption = { value: string; label: string };
type FiftyoneCtoCategoryDebug = {
  selects: Array<{ name: string; id: string; label: string; count: number; sample: FiftyoneCtoCategoryOption[] }>;
  categoryTextNodes: Array<{ tag: string; text: string }>;
};
type FiftyoneCtoCategoriesContract = {
  pidOptions: FiftyoneCtoCategoryOption[];
  cateOptions: FiftyoneCtoCategoryOption[];
  /** 按一级栏目分组的二级分类：{ "<pid>": [...]}，用于切换一级栏目时联动刷新二级下拉。 */
  cateOptionsByPid: Record<string, FiftyoneCtoCategoryOption[]>;
  debug?: FiftyoneCtoCategoryDebug;
};

contextBridge.exposeInMainWorld("contentFerry", {
  apiBaseUrl: "http://127.0.0.1:4317",
  runtimeRequest: (method: "GET" | "POST" | "PUT" | "DELETE", route: string, body?: unknown): Promise<unknown> =>
    ipcRenderer.invoke("contentferry:runtime-request", { method, route, body }) as Promise<unknown>,
  selectDirectory: (): Promise<string | undefined> => ipcRenderer.invoke("contentferry:select-directory") as Promise<string | undefined>,
  selectImage: (): Promise<{ fileName: string; mimeType: string; base64: string } | undefined> =>
    ipcRenderer.invoke("contentferry:select-image") as Promise<{ fileName: string; mimeType: string; base64: string } | undefined>,
  openZhuque: (): Promise<void> => ipcRenderer.invoke("contentferry:open-zhuque") as Promise<void>,
  openWechatBackend: (target?: { accountId?: string; title: string; declareOriginal?: boolean; enableReward?: boolean; isAiGenerated?: boolean; collectionName?: string }): Promise<void> => ipcRenderer.invoke("contentferry:open-wechat-backend", target) as Promise<void>,
  openContentAny: (): Promise<void> => ipcRenderer.invoke("contentferry:open-contentany") as Promise<void>,
  openCsdnPublisher: (jobId: string): Promise<void> => ipcRenderer.invoke("contentferry:open-csdn-publisher", jobId) as Promise<void>,
  readCnblogsPersonalOptions: (accountId: string): Promise<{ categories: string[]; tags: string[] }> =>
    ipcRenderer.invoke("contentferry:read-cnblogs-personal-options", accountId) as Promise<{ categories: string[]; tags: string[] }>,
  readFiftyoneCtoCategories: (accountId: string): Promise<FiftyoneCtoCategoriesContract> =>
    ipcRenderer.invoke("contentferry:read-fiftyone-cto-categories", accountId) as Promise<FiftyoneCtoCategoriesContract>,
  renderMermaid: (source: string): Promise<MermaidRenderContract> =>
    ipcRenderer.invoke("contentferry:render-mermaid", source) as Promise<MermaidRenderContract>,
  openUserGuide: (): Promise<void> => ipcRenderer.invoke("contentferry:open-user-guide") as Promise<void>,
  showLogFile: (date?: string): Promise<void> => ipcRenderer.invoke("contentferry:show-log-file", date) as Promise<void>,
  runZhuqueDetection: (markdown: string): Promise<ZhuqueDetectionResponse> =>
    ipcRenderer.invoke("contentferry:run-zhuque", markdown) as Promise<ZhuqueDetectionResponse>,
  runContentAnyDetection: (markdown: string): Promise<{ status: "completed" | "needs_user"; result?: string; reference?: { label: string; score: string | null; summary: string; detail: string }; message?: string }> =>
    ipcRenderer.invoke("contentferry:run-contentany", markdown) as Promise<{ status: "completed" | "needs_user"; result?: string; reference?: { label: string; score: string | null; summary: string; detail: string }; message?: string }>,
  app: {
    notifyAttention: (title: string, body: string): Promise<boolean> =>
      ipcRenderer.invoke("app:notify-attention", { title, body }) as Promise<boolean>,
    getVersion: (): Promise<string> =>
      ipcRenderer.invoke("app:get-version") as Promise<string>,
    getSettings: (): Promise<AppSettingsContract> =>
      ipcRenderer.invoke("app:get-settings") as Promise<AppSettingsContract>,
    chooseDataDir: (): Promise<string | undefined> =>
      ipcRenderer.invoke("app:choose-data-dir") as Promise<string | undefined>,
    chooseAgentWorkspaceDir: (): Promise<string | undefined> =>
      ipcRenderer.invoke("app:choose-agent-workspace-dir") as Promise<string | undefined>,
    setDataDir: (target: string): Promise<AppSettingsContract> =>
      ipcRenderer.invoke("app:set-data-dir", target) as Promise<AppSettingsContract>,
    detectCodex: (): Promise<CodexStatusContract> =>
      ipcRenderer.invoke("app:detect-codex") as Promise<CodexStatusContract>,
    openCodexLogin: (): Promise<{ ok: boolean; message?: string }> =>
      ipcRenderer.invoke("app:open-codex-login") as Promise<{ ok: boolean; message?: string }>,
    completeFirstRun: (dataDir: string): Promise<AppSettingsContract> =>
      ipcRenderer.invoke("app:complete-first-run", dataDir) as Promise<AppSettingsContract>,
    updateSettings: (patch: Partial<AppSettingsContract>): Promise<AppSettingsContract> =>
      ipcRenderer.invoke("app:update-settings", patch) as Promise<AppSettingsContract>,
    relaunch: (): Promise<void> => ipcRenderer.invoke("app:relaunch") as Promise<void>
  }
});
