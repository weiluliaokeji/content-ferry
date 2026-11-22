export {};

type AppSettings = {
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

type CodexStatus = { ok: boolean; binaryPath: string | null; authenticated: boolean; authMethod?: string; reason?: string };

type FiftyoneCtoCategoryOption = { value: string; label: string };
type FiftyoneCtoCategoryDebug = {
  selects: Array<{ name: string; id: string; label: string; count: number; sample: FiftyoneCtoCategoryOption[] }>;
  categoryTextNodes: Array<{ tag: string; text: string }>;
};
type FiftyoneCtoCategoriesResult = {
  pidOptions: FiftyoneCtoCategoryOption[];
  cateOptions: FiftyoneCtoCategoryOption[];
  /** 按一级栏目分组的二级分类：{ "<pid>": [...] }，切换一级栏目时联动刷新二级下拉。 */
  cateOptionsByPid: Record<string, FiftyoneCtoCategoryOption[]>;
  debug?: FiftyoneCtoCategoryDebug;
};

/** 编辑器/预览实时渲染 mermaid 的结果。语法不完整时 ok=false，调用方回落到源码。 */
type MermaidRenderResult = { ok: true; dataUrl: string; width?: number; height?: number } | { ok: false; error: string };

declare global {
  interface Window {
    contentFerry?: {
      apiBaseUrl: string;
      runtimeRequest: (method: "GET" | "POST" | "PUT" | "DELETE", route: string, body?: unknown) => Promise<unknown>;
      selectDirectory: () => Promise<string | undefined>;
      selectImage: () => Promise<{ fileName: string; mimeType: string; base64: string } | undefined>;
      openZhuque: () => Promise<void>;
      openWechatBackend: (target?: { accountId?: string; title: string; declareOriginal?: boolean; enableReward?: boolean; isAiGenerated?: boolean; collectionName?: string }) => Promise<void>;
      openContentAny: () => Promise<void>;
      openCsdnPublisher: (jobId: string) => Promise<void>;
      readCnblogsPersonalOptions: (accountId: string) => Promise<{ categories: string[]; tags: string[] }>;
      readFiftyoneCtoCategories: (accountId: string) => Promise<FiftyoneCtoCategoriesResult>;
      renderMermaid: (source: string) => Promise<MermaidRenderResult>;
      openUserGuide: () => Promise<void>;
      showLogFile: (date?: string) => Promise<void>;
      runZhuqueDetection: (markdown: string) => Promise<{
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
      }>;
      runContentAnyDetection: (markdown: string) => Promise<{
        status: "completed" | "needs_user";
        result?: string;
        reference?: { label: string; score: string | null; summary: string; detail: string };
        message?: string;
      }>;
      app: {
        notifyAttention: (title: string, body: string) => Promise<boolean>;
        getVersion: () => Promise<string>;
        getSettings: () => Promise<AppSettings>;
        chooseDataDir: () => Promise<string | undefined>;
        chooseAgentWorkspaceDir: () => Promise<string | undefined>;
        setDataDir: (target: string) => Promise<AppSettings>;
        detectCodex: () => Promise<CodexStatus>;
        openCodexLogin: () => Promise<{ ok: boolean; message?: string }>;
        completeFirstRun: (dataDir: string) => Promise<AppSettings>;
        updateSettings: (patch: Partial<AppSettings>) => Promise<AppSettings>;
        relaunch: () => Promise<void>;
      };
    };
  }
}
