import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import type { AccountRepository } from "../accounts/account-repository";
import type { LocalAssetStore } from "../content/local-asset-store";
import type { ContentSourceService } from "../content/content-source-service";
import type { CredentialVault } from "../security/credential-vault";
import { appendArticleSignature } from "../publishing/article-signature";
import { rasterizeSvgToPng } from "../../shared/svg-rasterize";
import { convertHighlightInline } from "../../shared/markdown-highlight";
import { renderMermaidBlocks } from "../publishing/mermaid-markdown";
import type { MermaidRenderer } from "../publishing/mermaid-markdown";
import type { PublishLifecycleStatus } from "../publishing/publish-lifecycle";

type FetchLike = typeof fetch;
type PublishMode = "publish" | "mass";

interface WechatResponse {
  errcode?: number;
  errmsg?: string;
  access_token?: string;
  expires_in?: number;
  media_id?: string;
  publish_id?: string;
  msg_id?: string | number;
  msg_data_id?: string | number;
  url?: string;
  item?: Array<{ media_id: string; name: string; update_time: number; url?: string }>;
  total_count?: number;
  item_count?: number;
}

export class WechatApiError extends Error {
  constructor(message: string, readonly errcode?: number, readonly outcomeUncertain = false) {
    super(message);
    this.name = "WechatApiError";
  }
}

export class WechatPublishingService {
  private readonly tokens = new Map<string, { value: string; expiresAt: number }>();
  private readonly tokenRequests = new Map<string, Promise<string>>();
  private readonly activeDraftCreationJobs = new Set<string>();

  constructor(
    private readonly db: Database.Database,
    private readonly accounts: AccountRepository,
    private readonly vault: CredentialVault,
    private readonly assets?: LocalAssetStore,
    private readonly contentSources?: ContentSourceService,
    private readonly fetcher: FetchLike = fetch,
    private readonly mermaidRenderer?: MermaidRenderer
  ) {
    this.reconcileInterruptedDraftCreations();
  }

  async testConnection(accountId: string): Promise<{ connected: true; expiresAt: string }> {
    await this.getAccessToken(accountId, true);
    const token = this.tokens.get(accountId)!;
    return { connected: true, expiresAt: new Date(token.expiresAt).toISOString() };
  }

  async createProjectDraft(input: {
    accountId: string;
    projectId: string;
    author?: string;
    digest?: string;
    thumbMediaId?: string;
    coverSource?: string;
    needOpenComment?: boolean;
    onlyFansCanComment?: boolean;
    declareOriginal?: boolean;
    enableReward?: boolean;
    isAiGenerated?: boolean;
    collectionName?: string;
  }): Promise<WechatPublishJob> {
    const account = this.accounts.requireAccount(input.accountId);
    if (account.platform !== "wechat_official") throw new WechatApiError("所选账号不是微信公众号。");
    const row = this.db.prepare(`SELECT p.workspace_id, p.topic, p.source_relative_path, d.markdown
      FROM content_projects p JOIN content_drafts d ON d.project_id = p.id
      WHERE p.id = ?`).get(input.projectId) as { workspace_id: string; topic: string; source_relative_path: string | null; markdown: string } | undefined;
    if (!row) throw new WechatApiError("找不到已保存的正文，请先完成并保存文章。");
    if (account.workspaceId !== row.workspace_id) throw new WechatApiError("文章与公众号不属于同一个工作区。");
    const unresolved = this.db.prepare(`SELECT id FROM wechat_publish_jobs
      WHERE account_id = ? AND project_id = ? AND status IN ('draft_creating', 'needs_manual_reconciliation') LIMIT 1`)
      .get(account.id, input.projectId) as { id: string } | undefined;
    if (unresolved) throw new WechatApiError("该项目已有微信草稿创建结果待核实的任务，请先核对草稿箱并人工校正。");

    const now = new Date().toISOString();
    const id = randomUUID();
    this.db.transaction(() => {
      this.db.prepare(`INSERT INTO wechat_publish_jobs
        (id, workspace_id, account_id, project_id, source_relative_path, mode, title, draft_media_id, status, declare_original, enable_reward, is_ai_generated, collection_name, created_at, updated_at)
        VALUES (?, ?, ?, ?, (SELECT source_relative_path FROM content_projects WHERE id = ?), 'draft', ?, NULL, 'draft_creating', ?, ?, ?, ?, ?, ?)`)
        .run(id, account.workspaceId, account.id, input.projectId, input.projectId, row.topic,
          input.declareOriginal ? 1 : 0, input.enableReward ? 1 : 0, input.isAiGenerated ? 1 : 0, input.collectionName?.trim().slice(0, 80) || "", now, now);
      insertWechatEvent(this.db, id, "", "draft_creating", "system", "正在创建微信公众号草稿", now);
    })();
    this.activeDraftCreationJobs.add(id);
    let draftAddDispatched = false;
    try {
      const sourceArticle = row.source_relative_path && this.contentSources
        ? this.contentSources.getArticle(row.workspace_id, row.source_relative_path)
        : undefined;
      const articleMarkdown = appendArticleSignature(removeDuplicateLeadingTitle(sourceArticle?.markdown ?? row.markdown, row.topic), account.profile.articleSignature);
      const prepared = await this.prepareWechatArticle(input.accountId, articleMarkdown, input.thumbMediaId, input.coverSource, async (source) => {
        const local = parseContentFerryAsset(source);
        if (local && this.assets) {
          const asset = this.assets.readBytes(local.contextId, local.fileName);
          return { ...asset, fileName: local.fileName };
        }
        if (sourceArticle && this.contentSources && !/^https?:\/\//i.test(source)) {
          const asset = this.contentSources.readArticleResource(row.workspace_id, sourceArticle.relativePath, source);
          return {
            bytes: await readStream(asset.stream),
            mimeType: asset.mimeType,
            fileName: source.split(/[\\/]/).at(-1)?.split(/[?#]/, 1)[0] || "article-image.png"
          };
        }
        return null;
      });
      draftAddDispatched = true;
      const result = await this.call(input.accountId, "/cgi-bin/draft/add", {
        articles: [{
          title: row.topic.slice(0, 64),
          author: input.author?.trim().slice(0, 16) || "",
          digest: input.digest?.trim().slice(0, 120) || "",
          content: prepared.html,
          thumb_media_id: prepared.thumbMediaId,
          need_open_comment: input.needOpenComment === false ? 0 : 1,
          only_fans_can_comment: input.needOpenComment === false || !input.onlyFansCanComment ? 0 : 1
        }]
      });
      if (!result.media_id) throw new WechatApiError("微信没有返回草稿 media_id，请先核对微信草稿箱。", undefined, true);
      const completedAt = new Date().toISOString();
      this.db.transaction(() => {
        this.db.prepare(`UPDATE wechat_publish_jobs SET draft_media_id = ?, status = 'draft_ready', status_note = NULL, error_message = NULL, updated_at = ? WHERE id = ?`)
          .run(result.media_id, completedAt, id);
        insertWechatEvent(this.db, id, "draft_creating", "draft_ready", "system", "创建微信公众号草稿", completedAt);
      })();
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      const uncertain = draftAddDispatched && (!(error instanceof WechatApiError) || error.outcomeUncertain);
      const status = uncertain ? "needs_manual_reconciliation" : "failed";
      const completedAt = new Date().toISOString();
      this.db.transaction(() => {
        this.db.prepare("UPDATE wechat_publish_jobs SET status = ?, error_message = ?, status_note = ?, updated_at = ? WHERE id = ?")
          .run(status, uncertain ? null : reason, uncertain ? `微信草稿创建结果不确定，请先核对草稿箱：${reason}` : null, completedAt, id);
        insertWechatEvent(this.db, id, "draft_creating", status, "system", uncertain ? `草稿创建结果不确定：${reason}` : `草稿创建失败：${reason}`, completedAt);
      })();
      throw error;
    } finally {
      this.activeDraftCreationJobs.delete(id);
    }
    return this.requireJob(id);
  }

  async createSourceDraft(input: {
    accountId: string;
    relativePath: string;
    author?: string;
    digest?: string;
    thumbMediaId?: string;
    coverSource?: string;
    needOpenComment?: boolean;
    onlyFansCanComment?: boolean;
    declareOriginal?: boolean;
    enableReward?: boolean;
    isAiGenerated?: boolean;
    collectionName?: string;
  }): Promise<WechatPublishJob> {
    const account = this.accounts.requireAccount(input.accountId);
    if (account.platform !== "wechat_official") throw new WechatApiError("所选账号不是微信公众号。");
    if (!this.contentSources) throw new WechatApiError("VitePress 文章库尚未启用。");
    const article = this.contentSources.getArticle(account.workspaceId, input.relativePath);
    const unresolved = this.db.prepare(`SELECT id FROM wechat_publish_jobs
      WHERE account_id = ? AND source_relative_path = ? AND status IN ('draft_creating', 'needs_manual_reconciliation') LIMIT 1`)
      .get(account.id, article.relativePath) as { id: string } | undefined;
    if (unresolved) throw new WechatApiError("该文章已有微信草稿创建结果待核实的任务，请先核对草稿箱并人工校正。");
    const fullTitle = article.title || article.relativePath.split("/").at(-2) || "未命名文章";
    const title = fullTitle.slice(0, 64);
    const now = new Date().toISOString();
    const id = randomUUID();
    this.db.transaction(() => {
      this.db.prepare(`INSERT INTO wechat_publish_jobs
        (id, workspace_id, account_id, project_id, source_relative_path, mode, title, draft_media_id, status, declare_original, enable_reward, is_ai_generated, collection_name, created_at, updated_at)
        VALUES (?, ?, ?, NULL, ?, 'draft', ?, NULL, 'draft_creating', ?, ?, ?, ?, ?, ?)`)
        .run(id, account.workspaceId, account.id, article.relativePath, title,
          input.declareOriginal ? 1 : 0, input.enableReward ? 1 : 0, input.isAiGenerated ? 1 : 0, input.collectionName?.trim().slice(0, 80) || "", now, now);
      insertWechatEvent(this.db, id, "", "draft_creating", "system", "正在创建微信公众号草稿", now);
    })();
    this.activeDraftCreationJobs.add(id);
    let draftAddDispatched = false;
    try {
      const prepared = await this.prepareWechatArticle(input.accountId, appendArticleSignature(removeDuplicateLeadingTitle(article.markdown, fullTitle), account.profile.articleSignature), input.thumbMediaId, input.coverSource, async (source) => {
        if (/^https?:\/\//i.test(source)) return null;
        const asset = this.contentSources!.readArticleResource(account.workspaceId, article.relativePath, source);
        return {
          bytes: await readStream(asset.stream),
          mimeType: asset.mimeType,
          fileName: source.split(/[\\/]/).at(-1)?.split(/[?#]/, 1)[0] || "article-image.png"
        };
      });
      draftAddDispatched = true;
      const result = await this.call(input.accountId, "/cgi-bin/draft/add", {
        articles: [{
          title,
          author: input.author?.trim().slice(0, 16) || "",
          digest: input.digest?.trim().slice(0, 120) || "",
          content: prepared.html,
          thumb_media_id: prepared.thumbMediaId,
          need_open_comment: input.needOpenComment === false ? 0 : 1,
          only_fans_can_comment: input.needOpenComment === false || !input.onlyFansCanComment ? 0 : 1
        }]
      });
      if (!result.media_id) throw new WechatApiError("微信没有返回草稿 media_id，请先核对微信草稿箱。", undefined, true);
      const completedAt = new Date().toISOString();
      this.db.transaction(() => {
        this.db.prepare(`UPDATE wechat_publish_jobs SET draft_media_id = ?, status = 'draft_ready', status_note = NULL, error_message = NULL, updated_at = ? WHERE id = ?`)
          .run(result.media_id, completedAt, id);
        insertWechatEvent(this.db, id, "draft_creating", "draft_ready", "system", "创建微信公众号草稿", completedAt);
      })();
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      const uncertain = draftAddDispatched && (!(error instanceof WechatApiError) || error.outcomeUncertain);
      const status = uncertain ? "needs_manual_reconciliation" : "failed";
      const completedAt = new Date().toISOString();
      this.db.transaction(() => {
        this.db.prepare("UPDATE wechat_publish_jobs SET status = ?, error_message = ?, status_note = ?, updated_at = ? WHERE id = ?")
          .run(status, uncertain ? null : reason, uncertain ? `微信草稿创建结果不确定，请先核对草稿箱：${reason}` : null, completedAt, id);
        insertWechatEvent(this.db, id, "draft_creating", status, "system", uncertain ? `草稿创建结果不确定：${reason}` : `草稿创建失败：${reason}`, completedAt);
      })();
      throw error;
    } finally {
      this.activeDraftCreationJobs.delete(id);
    }
    return this.requireJob(id);
  }

  async submit(jobId: string, mode: PublishMode): Promise<WechatPublishJob> {
    let job = this.requireJob(jobId);
    if (!job.draftMediaId) throw new WechatApiError("该任务没有可提交的微信草稿。");
    if (job.status !== "draft_ready" && job.status !== "failed") {
      throw new WechatApiError("该草稿已提交，请勿重复操作。");
    }
    const dispatchTime = new Date().toISOString();
    this.db.transaction(() => {
      this.db.prepare(`UPDATE wechat_publish_jobs SET status = 'needs_manual_reconciliation', error_message = NULL,
        status_source = 'system', status_note = '微信提交请求正在处理，请勿重复提交；如客户端中断，请先核对微信后台。', updated_at = ? WHERE id = ?`)
        .run(dispatchTime, jobId);
      insertWechatEvent(this.db, jobId, job.status, "needs_manual_reconciliation", "system", "提交请求已发送，等待微信确认", dispatchTime);
    })();
    job = this.requireJob(jobId);
    try {
      const result = mode === "publish"
        ? await this.call(job.accountId, "/cgi-bin/freepublish/submit", { media_id: job.draftMediaId })
        : await this.call(job.accountId, "/cgi-bin/message/mass/sendall", {
            filter: { is_to_all: true },
            mpnews: { media_id: job.draftMediaId },
            msgtype: "mpnews",
            send_ignore_reprint: 0
          });
      const now = new Date().toISOString();
      this.db.transaction(() => {
        this.db.prepare(`UPDATE wechat_publish_jobs SET mode = ?, publish_id = ?, message_id = ?,
          status = 'submitted', error_message = NULL, status_source = 'system', status_note = NULL, updated_at = ? WHERE id = ?`)
          .run(mode, result.publish_id ?? null, result.msg_id == null ? null : String(result.msg_id), now, jobId);
        insertWechatEvent(this.db, jobId, job.status, "submitted", "system", "微信公众号提交任务已接受，等待最终回执", now);
      })();
      return this.requireJob(jobId);
    } catch (error) {
      const now = new Date().toISOString();
      const reason = error instanceof Error ? error.message : String(error);
      const uncertain = !(error instanceof WechatApiError) || error.outcomeUncertain;
      this.db.transaction(() => {
        this.db.prepare("UPDATE wechat_publish_jobs SET mode = ?, status = ?, error_message = ?, status_source = 'system', status_note = ?, updated_at = ? WHERE id = ?")
          .run(mode, uncertain ? "needs_manual_reconciliation" : "failed", uncertain ? null : reason,
            uncertain ? `提交请求未能确认是否被微信接受：${reason}` : null, now, jobId);
        insertWechatEvent(this.db, jobId, job.status, uncertain ? "needs_manual_reconciliation" : "failed", "system",
          uncertain ? `微信公众号提交结果不确定：${reason}` : `微信公众号提交失败：${reason}`, now);
      })();
      throw error;
    }
  }

  list(workspaceId: string): WechatPublishJob[] {
    const rows = this.db.prepare("SELECT * FROM wechat_publish_jobs WHERE workspace_id = ? ORDER BY updated_at DESC LIMIT 100")
      .all(workspaceId) as Array<Record<string, string | null>>;
    return rows.map(mapJob);
  }

  getJob(jobId: string): WechatPublishJob {
    return this.requireJob(jobId);
  }

  findJob(jobId: string): WechatPublishJob | null {
    const row = this.db.prepare("SELECT * FROM wechat_publish_jobs WHERE id = ?").get(jobId) as Record<string, string | null> | undefined;
    return row ? mapJob(row) : null;
  }

  listEvents(jobId: string, limit = 100): WechatPublishLifecycleEvent[] {
    const job = this.requireJob(jobId);
    const safeLimit = Number.isFinite(limit) ? Math.min(100, Math.max(1, Math.trunc(limit))) : 100;
    const rows = this.db.prepare(`SELECT id, job_id, previous_status, new_status, source, reason, created_at
      FROM wechat_publish_job_events WHERE job_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?`)
      .all(jobId, safeLimit) as Array<Record<string, string | null>>;
    const events = rows.map(mapWechatEvent);
    if (events.length === 0) {
      events.push({
        id: `legacy-${job.id}`,
        jobId: job.id,
        previousStatus: "",
        newStatus: toWechatLifecycleStatus(job.status),
        source: "legacy_sync",
        reason: "兼容旧版微信公众号发布任务的当前状态",
        createdAt: job.createdAt
      });
    } else if (!rows.some((row) => !row.previous_status)) {
      events.push({
        id: `legacy-${job.id}`,
        jobId: job.id,
        previousStatus: "",
        newStatus: toWechatLifecycleStatus(rows.at(-1)?.previous_status ?? job.status),
        source: "legacy_sync",
        reason: "兼容旧版微信公众号发布事件记录",
        createdAt: job.createdAt
      });
    }
    return events.slice(0, safeLimit);
  }

  deleteJob(jobId: string): void {
    this.requireJob(jobId);
    this.db.transaction(() => {
      this.db.prepare("DELETE FROM wechat_publish_job_events WHERE job_id = ?").run(jobId);
      this.db.prepare("DELETE FROM wechat_publish_jobs WHERE id = ?").run(jobId);
    })();
  }

  startBrowserAssistedPublishing(jobId: string): WechatPublishJob {
    const job = this.requireJob(jobId);
    const failedSubmissionWithDraft = job.status === "failed" && Boolean(job.draftMediaId);
    if (job.status !== "draft_ready" && job.status !== "browser_editing" && !failedSubmissionWithDraft) {
      throw new WechatApiError("只有已创建的微信草稿可以进入微信后台人工完善流程。");
    }
    const now = new Date().toISOString();
    const requestedSettings = [
      job.isAiGenerated ? "创作来源：内容由AI生成" : "",
      job.declareOriginal ? "申请原创" : "",
      job.enableReward ? "开启赞赏" : "",
      job.collectionName ? `加入合集「${job.collectionName}」` : ""
    ].filter(Boolean);
    const statusNote = requestedSettings.length > 0
      ? `已打开微信后台，将尝试${requestedSettings.join("、")}；请最后预览并点击发布。`
      : "已打开微信后台并定位草稿；请最后预览并点击发布。";
    this.db.transaction(() => {
      this.db.prepare(`UPDATE wechat_publish_jobs
        SET status = 'browser_editing', error_message = NULL, status_source = 'browser',
          status_note = ?, updated_at = ?
        WHERE id = ?`).run(statusNote, now, jobId);
      this.db.prepare(`INSERT INTO wechat_publish_job_events
        (id, job_id, previous_status, new_status, source, reason, created_at)
        VALUES (?, ?, ?, 'browser_editing', 'browser', ?, ?)`)
        .run(randomUUID(), jobId, job.status, "启动可见浏览器后台完善流程", now);
    })();
    return this.requireJob(jobId);
  }

  correctStatus(jobId: string, status: "draft_ready" | "published" | "failed" | "cancelled", reason: string, draftMediaId?: string): WechatPublishJob {
    const job = this.requireJob(jobId);
    if (this.activeDraftCreationJobs.has(jobId)) {
      throw new WechatApiError("微信草稿创建请求仍在当前运行时处理中。请等待请求结束后再核对，避免重复创建草稿。");
    }
    if (job.status !== "draft_creating" && job.status !== "draft_ready" && job.status !== "browser_editing" && job.status !== "submitted" && job.status !== "failed" && job.status !== "needs_manual_reconciliation") {
      throw new WechatApiError("只有微信草稿、等待微信回执或失败的任务可以人工校正状态。");
    }
    const normalizedReason = reason.trim();
    if (normalizedReason.length > 500) {
      throw new WechatApiError("核实依据不能超过 500 个字。");
    }
    const recoveringDraft = status === "draft_ready";
    const normalizedMediaId = draftMediaId?.trim();
    if (recoveringDraft && (job.draftMediaId || !normalizedMediaId || normalizedMediaId.length > 256 || !normalizedReason)) {
      throw new WechatApiError("恢复微信草稿需要提供已核实的草稿 media_id 和核实依据。请勿填写其他草稿的标识。");
    }
    if (recoveringDraft && job.status !== "draft_creating" && job.status !== "needs_manual_reconciliation") {
      throw new WechatApiError("只有创建结果待核实且尚未关联草稿的任务可以恢复微信草稿。");
    }
    if (!job.draftMediaId && (job.status === "draft_creating" || job.status === "needs_manual_reconciliation") && !normalizedReason) {
      throw new WechatApiError("校正微信草稿创建结果需要填写核实依据。");
    }
    if ((job.status === "draft_creating" || (job.status === "needs_manual_reconciliation" && !job.draftMediaId)) && status === "published") {
      throw new WechatApiError("该任务尚未关联可发布的微信草稿，不能校正为已发布。");
    }
    const now = new Date().toISOString();
    const transaction = this.db.transaction(() => {
      this.db.prepare(`UPDATE wechat_publish_jobs
        SET status = ?, draft_media_id = COALESCE(?, draft_media_id), error_message = ?, status_source = 'manual', status_note = ?, updated_at = ?
        WHERE id = ?`)
        .run(status, recoveringDraft ? normalizedMediaId : null, status === "failed" ? `人工确认发布失败：${normalizedReason}` : status === "cancelled" ? `人工确认取消发布：${normalizedReason}` : null, normalizedReason, now, jobId);
      this.db.prepare(`INSERT INTO wechat_publish_job_events
        (id, job_id, previous_status, new_status, source, reason, created_at)
        VALUES (?, ?, ?, ?, 'manual', ?, ?)`)
        .run(randomUUID(), jobId, job.status, status, normalizedReason, now);
    });
    transaction();
    return this.requireJob(jobId);
  }

  async listImageMaterials(accountId: string, offset = 0, count = 20) {
    const result = await this.call(accountId, "/cgi-bin/material/batchget_material", {
      type: "image", offset, count: Math.min(20, Math.max(1, count))
    });
    return {
      totalCount: result.total_count ?? 0,
      items: (result.item ?? []).map((item) => ({
        mediaId: item.media_id,
        name: item.name,
        updatedAt: new Date(item.update_time * 1000).toISOString(),
        url: item.url ?? null
      }))
    };
  }

  async getImageMaterial(accountId: string, mediaId: string): Promise<{ bytes: Buffer; mimeType: string }> {
    const account = this.accounts.requireAccount(accountId);
    if (account.platform !== "wechat_official") throw new WechatApiError("所选账号不是微信公众号。");
    const accessToken = await this.getAccessToken(accountId);
    const response = await this.fetcher(`https://api.weixin.qq.com/cgi-bin/material/get_material?access_token=${encodeURIComponent(accessToken)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ media_id: mediaId })
    });
    const mimeType = response.headers.get("content-type") ?? "";
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!response.ok) throw new WechatApiError(`读取微信素材失败（HTTP ${response.status}）。`);
    if (mimeType.includes("application/json") || mimeType.includes("text/plain")) {
      const payload = JSON.parse(bytes.toString("utf8")) as WechatResponse;
      throw new WechatApiError(`读取微信素材失败：${payload.errmsg ?? "微信返回未知错误"}`, payload.errcode);
    }
    return { bytes, mimeType: mimeType.split(";")[0] || "image/jpeg" };
  }

  private async prepareWechatArticle(
    accountId: string,
    markdown: string,
    suppliedThumbMediaId: string | undefined,
    coverSource: string | undefined,
    resolveLocalImage: (source: string) => Promise<{ bytes: Buffer; mimeType: string; fileName: string } | null>
  ) {
    let thumbMediaId = suppliedThumbMediaId?.trim() || "";
    // 先把 mermaid 代码块渲染成图片并上传到微信图床，下游解析器把它当普通图片处理。
    const mermaidMarkdown = await renderMermaidBlocks(markdown, {
      uploadImage: (png, name) => this.uploadMultipart(accountId, "/cgi-bin/media/uploadimg", png, "image/png", name, "url"),
      renderer: this.mermaidRenderer,
      onError: (source, error) => {
        // 渲染失败时不阻断发布：保留原始 mermaid 块，但必须把原因写进日志，
        // 否则用户只会看到公众号里一堆未转换的源码而毫无头绪。
        const reason = error instanceof Error ? error.message : typeof error === "object" && error !== null ? JSON.stringify(error, Object.getOwnPropertyNames(error)) : String(error);
        console.error(`[wechat] mermaid 渲染失败，已保留原始代码块：${reason}\n源码前 120 字：${source.slice(0, 120)}`);
      }
    });
    const uploaded = new Map<string, string>();
    const imagePattern = /!\[([^\]]*)]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g;
    // 代码示例中的 ![](...) 只是文本，不能作为要上传的正文图片处理。
    const matches = [...withoutFencedCodeBlocks(mermaidMarkdown).matchAll(imagePattern)];
    for (const match of matches) {
      const source = match[2];
      if (/^https?:\/\//i.test(source)) continue;
      let local = await resolveLocalImage(source);
      if (!local) {
        throw new WechatApiError(`正文图片“${source}”尚未进入 ContentFerry 素材库，无法上传到微信。`);
      }
      local = this.ensureWechatCompatibleImage(local);
      const wechatUrl = await this.uploadMultipart(accountId, "/cgi-bin/media/uploadimg", local.bytes, local.mimeType, local.fileName, "url");
      uploaded.set(source, wechatUrl);
    }
    if (!thumbMediaId && coverSource) {
      let cover = await resolveLocalImage(coverSource);
      if (!cover) throw new WechatApiError("找不到所选封面图片，请重新选择。");
      cover = this.ensureWechatCompatibleImage(cover);
      thumbMediaId = await this.uploadMultipart(accountId, "/cgi-bin/material/add_material?type=image", cover.bytes, cover.mimeType, cover.fileName, "media_id");
    }
    if (!thumbMediaId) {
      throw new WechatApiError("微信公众号草稿必须有封面。请先选择本地图片、生成封面或从微信素材库选择。");
    }
    const html = markdownToWechatHtml(mermaidMarkdown, uploaded);
    const codeSnippetCount = (html.match(/class="code-snippet__/g) ?? []).length;
    // eslint-disable-next-line no-console
    console.log(`[wechat] prepareWechatArticle done: ${uploaded.size} inline images, ${codeSnippetCount} code snippets`);
    return { html, thumbMediaId };
  }

  /**
   * 微信的素材接口仅支持 jpg/jpeg/png/gif/bmp，不接受 SVG。
   * 当本地图片是 SVG 时，用 resvg 栅格化为 PNG 再上传，保证编辑器里能看到的
   * 图表在公众号文章里也能正常呈现。
   */
  private ensureWechatCompatibleImage(asset: { bytes: Buffer; mimeType: string; fileName: string }): { bytes: Buffer; mimeType: string; fileName: string } {
    if (asset.mimeType !== "image/svg+xml" && !asset.fileName.toLowerCase().endsWith(".svg")) return asset;
    const pngBytes = rasterizeSvgToPng(asset.bytes);
    const pngName = asset.fileName.replace(/\.svg$/i, ".png");
    return { bytes: pngBytes, mimeType: "image/png", fileName: pngName || "article-image.png" };
  }

  private async getAccessToken(accountId: string, forceRefresh = false): Promise<string> {
    const cached = this.tokens.get(accountId);
    if (!forceRefresh && cached && Date.now() < cached.expiresAt - 5 * 60_000) return cached.value;
    const pending = this.tokenRequests.get(accountId);
    if (pending) return pending;
    const request = (async () => {
      let appId: string;
      let appSecret: string;
      try {
        appId = this.accounts.getCredential(accountId, "app_id", this.vault);
        appSecret = this.accounts.getCredential(accountId, "app_secret", this.vault);
      } catch {
        throw new WechatApiError("该公众号尚未完整配置 AppID 和 AppSecret，请先到账号页连接微信。");
      }
      const response = await this.fetcher("https://api.weixin.qq.com/cgi-bin/stable_token", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ grant_type: "client_credential", appid: appId, secret: appSecret, force_refresh: forceRefresh })
      });
      const result = await response.json() as WechatResponse;
      ensureWechatSuccess(response, result, "获取 access_token");
      if (!result.access_token) throw new WechatApiError("微信没有返回 access_token。");
      this.tokens.set(accountId, {
        value: result.access_token,
        expiresAt: Date.now() + Math.max(300, result.expires_in ?? 7200) * 1000
      });
      return result.access_token;
    })().finally(() => this.tokenRequests.delete(accountId));
    this.tokenRequests.set(accountId, request);
    return request;
  }

  private async call(accountId: string, apiPath: string, body: unknown, retry = true): Promise<WechatResponse> {
    const token = await this.getAccessToken(accountId);
    const separator = apiPath.includes("?") ? "&" : "?";
    const response = await this.fetcher(`https://api.weixin.qq.com${apiPath}${separator}access_token=${encodeURIComponent(token)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body)
    });
    const result = await response.json() as WechatResponse;
    if (retry && (result.errcode === 40001 || result.errcode === 40014 || result.errcode === 42001)) {
      await this.getAccessToken(accountId, true);
      return this.call(accountId, apiPath, body, false);
    }
    ensureWechatSuccess(response, result, apiPath);
    return result;
  }

  private async uploadMultipart(
    accountId: string,
    apiPath: string,
    bytes: Buffer,
    mimeType: string,
    fileName: string,
    resultField: "url" | "media_id"
  ): Promise<string> {
    const token = await this.getAccessToken(accountId);
    const separator = apiPath.includes("?") ? "&" : "?";
    const form = new FormData();
    form.append("media", new Blob([new Uint8Array(bytes)], { type: mimeType }), fileName);
    const response = await this.fetcher(`https://api.weixin.qq.com${apiPath}${separator}access_token=${encodeURIComponent(token)}`, {
      method: "POST",
      body: form
    });
    const result = await response.json() as WechatResponse;
    ensureWechatSuccess(response, result, apiPath);
    const value = result[resultField];
    if (!value) throw new WechatApiError(`微信没有返回 ${resultField}。`);
    return value;
  }

  private requireJob(id: string): WechatPublishJob {
    const row = this.db.prepare("SELECT * FROM wechat_publish_jobs WHERE id = ?").get(id) as Record<string, string | null> | undefined;
    if (!row) throw new WechatApiError("找不到微信发布任务。");
    return mapJob(row);
  }

  private reconcileInterruptedDraftCreations(): void {
    const interrupted = this.db.prepare("SELECT id FROM wechat_publish_jobs WHERE status = 'draft_creating'")
      .all() as Array<{ id: string }>;
    if (interrupted.length === 0) return;
    const now = new Date().toISOString();
    this.db.transaction(() => {
      for (const { id } of interrupted) {
        this.db.prepare(`UPDATE wechat_publish_jobs
          SET status = 'needs_manual_reconciliation', error_message = NULL,
            status_source = 'system', status_note = '运行时在草稿创建完成前中断，请先核对微信草稿箱；确认已有草稿时可恢复原任务。', updated_at = ?
          WHERE id = ? AND status = 'draft_creating'`).run(now, id);
        insertWechatEvent(this.db, id, "draft_creating", "needs_manual_reconciliation", "system", "运行时重启后发现未完成的微信草稿创建，等待人工核对", now);
      }
    })();
  }
}

export interface WechatPublishJob {
  id: string;
  workspaceId: string;
  accountId: string;
  projectId: string | null;
  sourceRelativePath: string | null;
  mode: "draft" | PublishMode;
  title: string;
  draftMediaId: string | null;
  publishId: string | null;
  messageId: string | null;
  status: "draft_creating" | "draft_ready" | "browser_editing" | "submitted" | "published" | "failed" | "needs_manual_reconciliation" | "cancelled";
  errorMessage: string | null;
  statusSource: "system" | "wechat" | "browser" | "manual";
  statusNote: string | null;
  declareOriginal: boolean;
  enableReward: boolean;
  isAiGenerated: boolean;
  collectionName: string;
  createdAt: string;
  updatedAt: string;
}

export interface WechatPublishLifecycleEvent {
  id: string;
  jobId: string;
  previousStatus: PublishLifecycleStatus | "";
  newStatus: PublishLifecycleStatus;
  source: "system" | "manual" | "platform" | "legacy_sync";
  reason: string;
  createdAt: string;
}

function insertWechatEvent(
  db: Database.Database,
  jobId: string,
  previousStatus: string,
  newStatus: string,
  source: "system" | "manual" | "browser" | "wechat",
  reason: string,
  createdAt: string
): void {
  db.prepare(`INSERT INTO wechat_publish_job_events
    (id, job_id, previous_status, new_status, source, reason, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(randomUUID(), jobId, previousStatus, newStatus, source, reason, createdAt);
}

function toWechatLifecycleStatus(status: string): PublishLifecycleStatus {
  switch (status) {
    case "draft_creating": return "preparing";
    case "draft_ready": return "ready";
    case "browser_editing": return "waiting_user";
    case "submitted": return "submitting";
    case "needs_manual_reconciliation": return "needs_manual_reconciliation";
    case "published": return "published";
    case "failed": return "failed";
    case "cancelled": return "cancelled";
    default: return "failed";
  }
}

function mapWechatEvent(row: Record<string, string | null>): WechatPublishLifecycleEvent {
  return {
    id: row.id ?? "",
    jobId: row.job_id ?? "",
    previousStatus: row.previous_status ? toWechatLifecycleStatus(row.previous_status) : "",
    newStatus: toWechatLifecycleStatus(row.new_status ?? "failed"),
    source: row.source === "manual" ? "manual" : row.source === "wechat" ? "platform" : row.source === "legacy_sync" ? "legacy_sync" : "system",
    reason: row.reason ?? "",
    createdAt: row.created_at ?? ""
  };
}

function mapJob(row: Record<string, string | null>): WechatPublishJob {
  return {
    id: row.id!, workspaceId: row.workspace_id!, accountId: row.account_id!, projectId: row.project_id,
    sourceRelativePath: row.source_relative_path,
    mode: row.mode as WechatPublishJob["mode"], title: row.title!, draftMediaId: row.draft_media_id,
    publishId: row.publish_id, messageId: row.message_id, status: row.status as WechatPublishJob["status"],
    errorMessage: row.error_message,
    statusSource: (row.status_source ?? "system") as WechatPublishJob["statusSource"],
    statusNote: row.status_note,
    declareOriginal: Number(row.declare_original ?? 0) === 1,
    enableReward: Number(row.enable_reward ?? 0) === 1,
    isAiGenerated: Number(row.is_ai_generated ?? 0) === 1,
    collectionName: row.collection_name ?? "",
    createdAt: row.created_at!, updatedAt: row.updated_at!
  };
}

function ensureWechatSuccess(response: Response, result: WechatResponse, action: string): void {
  if (!response.ok) throw new WechatApiError(`微信接口 ${action} 请求失败（HTTP ${response.status}）。`, undefined, response.status >= 500);
  if (result.errcode != null && result.errcode !== 0) {
    throw new WechatApiError(`微信接口 ${action} 失败：${result.errmsg ?? "未知错误"}（${result.errcode}）`, result.errcode);
  }
}

function parseContentFerryAsset(source: string): { contextId: string; fileName: string } | null {
  const match = /^contentferry-asset:\/\/([A-Za-z0-9_-]{1,100})\/([A-Fa-f0-9-]{36}\.(?:jpg|png|gif|webp))$/i.exec(source);
  return match ? { contextId: match[1], fileName: match[2] } : null;
}

/**
 * Render an SVG to PNG using resvg. WeChat's material/uploadimg endpoints reject
 * SVG (`invalid file type hint`, errcode 40005), so any inline SVG image must be
 * rasterized before upload. The output width is taken from the SVG's intrinsic
 * width/viewBox, capped to avoid accidentally generating enormous images.
 */
/**
 * Render an SVG to PNG using resvg. WeChat's material/uploadimg endpoints reject
 * `image/svg+xml`, and the local editor's preview can fail to resolve web-font
 * `@import`s inside the SVG document. Rasterizing once at the wire boundary
 * removes both failure modes.
 *
 * Implementation lives in `src/shared/svg-rasterize.ts` so the editor preview
 * endpoint can reuse it.
 */
export { rasterizeSvgToPng };

export function markdownToWechatHtml(markdown: string, uploadedImages: Map<string, string> = new Map()): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const html: string[] = [];
  let codeLines: string[] | null = null;
  let codeLang = "";
  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index];
    const line = rawLine.trim();
    if (/^```/.test(line)) {
      if (codeLines) {
        html.push(renderWechatCodeBlock(codeLines, codeLang));
        codeLines = null;
        codeLang = "";
      } else {
        codeLines = [];
        codeLang = line.replace(/^```/, "").trim();
      }
      continue;
    }
    if (codeLines) { codeLines.push(rawLine); continue; }
    if (!line) continue;
    // Horizontal rules: `---`, `***` and `___`. Render as a styled separator
    // because bare <hr/> may be rewritten inconsistently by WeChat.
    if (/^(?:---+|___+|\*\*\*+)\s*$/.test(line)) {
      html.push('<section style="border-top:1px solid #d8dee8;margin:1.5em 0;"></section>');
      continue;
    }
    if (isTableRow(line) && isTableDelimiter(lines[index + 1]?.trim() ?? "")) {
      const header = splitTableRow(line);
      index += 2;
      const rows: string[][] = [];
      while (index < lines.length && isTableRow(lines[index].trim())) {
        rows.push(splitTableRow(lines[index].trim()));
        index += 1;
      }
      index -= 1;
      // WeChat's draft editor only keeps flat table markup: thead/tbody and
      // other grouping tags are stripped during sanitization, and the DOM
      // rebuild can drop <a> links nested inside the removed groups. Emit a
      // flat table > tr > th/td structure with inline styles so cell links
      // survive in the published article.
      html.push(`<table style="width:100%;border-collapse:collapse;margin:1em 0;font-size:14px;"><tr>${header.map((cell) => `<th style="padding:8px;border:1px solid #d8dee8;background:#f6f8fa;text-align:left;">${inlineMarkdown(cell, uploadedImages, true)}</th>`).join("")}</tr>${rows.map((row) => `<tr>${header.map((_cell, cellIndex) => `<td style="padding:8px;border:1px solid #d8dee8;vertical-align:top;">${inlineMarkdown(row[cellIndex] ?? "", uploadedImages, true)}</td>`).join("")}</tr>`).join("")}</table>`);
      continue;
    }
    const heading = /^(#{1,4})\s+(.+)$/.exec(line);
    if (heading) {
      const sourceLevel = heading[1].length;
      const fontSize = [22, 20, 18, 17][sourceLevel - 1];
      const topMargin = sourceLevel === 1 ? "1.6em" : "1.4em";
      // WeChat applies its own typography to native h2/h3/h4 elements and
      // can make them smaller than the 17px article body. A neutral section
      // with explicit inline styles keeps the hierarchy stable in drafts and
      // published articles.
      html.push(`<section style="margin:${topMargin} 0 .65em;font-size:${fontSize}px;font-weight:700;line-height:1.45;color:#1f2329;">${inlineMarkdown(heading[2], uploadedImages)}</section>`);
      continue;
    }
    // Some Markdown editors leave bare list markers behind after deleting
    // an item's text (for example `- ` or `* `). Sending those markers as
    // ordinary paragraphs lets the WeChat editor auto-convert them into
    // empty bullet items, which produces the large blank gaps seen in draft
    // previews. They carry no content, so omit them from the channel HTML.
    if (/^[-*+]\s*$/.test(line) || /^\d+[.)]\s*$/.test(line)) {
      continue;
    }
    const list = /^[-*+]\s+(.+)$/.exec(line);
    const orderedList = /^(\d+)[.)](?:\s+(.*))?$/.exec(line);
    if (list) {
      // Avoid native <ul>/<li>: the WeChat draft editor may normalize
      // adjacent or loose Markdown lists into extra empty list items.
      // An explicit bullet preserves the visual list without giving WeChat
      // any structural list nodes to rewrite.
      html.push(`<p style="display:flex;margin:.55em 0;font-size:17px;line-height:1.8;"><span style="flex:0 0 1.4em;font-weight:600;">•</span><span style="min-width:0;">${inlineMarkdown(list[1], uploadedImages)}</span></p>`);
      continue;
    }
    if (orderedList) {
      // WeChat sanitizes <ol>/<li> inconsistently when a list item contains
      // indented paragraphs or images. Render the source number explicitly so
      // preview, draft editor and the published article keep the same sequence.
      html.push(`<p style="display:flex;margin:.55em 0;font-size:17px;line-height:1.8;"><span style="flex:0 0 2em;font-weight:600;">${orderedList[1]}.</span><span style="min-width:0;">${inlineMarkdown(orderedList[2] ?? "", uploadedImages)}</span></p>`);
      continue;
    }
    if (line.startsWith(">")) {
      html.push(`<blockquote style="margin:1em 0;padding:.6em 1em;border-left:3px solid #07c160;font-size:17px;line-height:1.8;color:#57606a;background:#f6f8fa;">${inlineMarkdown(line.replace(/^>\s?/, ""), uploadedImages)}</blockquote>`);
    } else if (/^<[\w!/]/.test(line)) {
      html.push(rawLine);
    } else {
      html.push(`<p style="margin:.8em 0;font-size:17px;line-height:1.9;">${inlineMarkdown(line, uploadedImages)}</p>`);
    }
  }
  if (codeLines) html.push(renderWechatCodeBlock(codeLines, codeLang));
  return html.join("\n");
}

function wechatCodeLang(lang: string): string {
  const l = lang.toLowerCase().trim();
  if (l === "js" || l === "javascript" || l === "ts" || l === "typescript" || l === "jsx" || l === "tsx") return "js";
  if (l === "php") return "php";
  if (l === "python" || l === "py") return "python";
  if (l === "java") return "java";
  if (l === "go" || l === "golang") return "go";
  if (l === "c" || l === "cpp" || l === "c++" || l === "c#" || l === "cs") return "c";
  if (l === "bash" || l === "sh" || l === "shell" || l === "zsh") return "bash";
  if (l === "json") return "json";
  if (l === "sql") return "sql";
  if (l === "html" || l === "xml" || l === "vue") return "html";
  if (l === "css") return "css";
  if (l === "ruby" || l === "rb") return "ruby";
  if (l === "rust" || l === "rs") return "rust";
  // Unknown or no language — fall back to a class WeChat knows so it still
  // renders a styled block instead of plain justified text.
  return "js";
}

function renderWechatCodeBlock(lines: string[], lang: string): string {
  // WeChat's draft editor only renders a *real* code block when it sees its
  // own markup: <section class="code-snippet__*"> wrapping a
  // <pre class="code-snippet code-snippet_nowrap">, with each source line as
  // its own <code><span leaf="">...</span></code> pair.  Inline-styled
  // <section>/<p> blocks are accepted, but rendered as ordinary paragraphs —
  // justified, no background, monospace dropped.  A single <code> with \n
  // line breaks is accepted too, but WeChat collapses text-node newlines and
  // the whole block ends up on one line.  So we emit the exact native markup
  // WeChat itself produces, with one <code> per line so the line break is
  // structural and cannot be collapsed.
  // WeChat's public-API sanitizer only reliably keeps the `code-snippet__js`
  // class; other language classes (e.g. `code-snippet__python`) get stripped on
  // ingest, leaving the block unstyled. So the styling class is hardcoded to
  // `code-snippet__js` and the real language is preserved in `data-lang`.
  const langClass = wechatCodeLang(lang);
  const lineHtml = lines
    .map((line) => {
      const text = line === "" ? " " : escapeHtml(line);
      return `<code><span leaf="">${text}</span></code>`;
    })
    .join("");
  return (
    `<section class="code-snippet__js">` +
    `<pre class="code-snippet__js code-snippet code-snippet_nowrap" data-lang="${langClass}" ` +
    `style="background-color:#f7f7f7;padding:1em;border-radius:4px;font-size:14px;line-height:1.6;color:#333333;white-space:pre-wrap;word-break:break-word;">` +
    `${lineHtml}` +
    `</pre></section>`
  );
}

export function removeDuplicateLeadingTitle(markdown: string, title: string): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const firstContentLine = lines.findIndex((line) => line.trim().length > 0);
  if (firstContentLine < 0) return markdown;
  const heading = /^#\s+(.+?)\s*#*\s*$/.exec(lines[firstContentLine].trim());
  if (!heading || normalizeTitleText(heading[1]) !== normalizeTitleText(title)) return markdown;
  lines.splice(firstContentLine, 1);
  while (firstContentLine < lines.length && lines[firstContentLine].trim() === "") {
    lines.splice(firstContentLine, 1);
  }
  return lines.join("\n");
}

function normalizeTitleText(value: string): string {
  return value
    .replace(/\[([^\]]+)]\([^)]+\)/g, "$1")
    .replace(/[*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function withoutFencedCodeBlocks(markdown: string): string {
  return markdown.replace(/(^|\n)(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n\2(?=\n|$)/g, "$1");
}

function isTableRow(line: string): boolean {
  return line.includes("|") && /^\|?.+\|.+\|?$/.test(line);
}

function isTableDelimiter(line: string): boolean {
  // Some Markdown sources use two dashes (`--`) in the delimiter row.  Keep
  // the match strict enough to avoid list-item dashes (`- item`) but accept
  // any delimiter that looks like a real table separator (`--` or more).
  return /^\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?$/.test(line);
}

function splitTableRow(line: string): string[] {
  // A cell may contain a Markdown link whose URL holds a literal pipe
  // (e.g. query params joined with `|`). Splitting on every bare `|` would
  // shred the link, so protect `[text](url)` spans before splitting and
  // restore them afterwards.
  const links: string[] = [];
  const protectedLine = line.replace(/\[[^\]]*]\([^)]*\)/g, (match) => {
    links.push(match);
    return `\u0000L${links.length - 1}\u0000`;
  });
  return protectedLine
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim().replace(/\u0000L(\d+)\u0000/g, (_whole, index: string) => links[Number(index)] ?? ""));
}

function inlineMarkdown(value: string, uploadedImages: Map<string, string>, inTableCell = false): string {
  const images: string[] = [];
  let text = value.replace(/!\[([^\]]*)]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g, (_whole, alt: string, source: string) => {
    const url = uploadedImages.get(source) ?? source;
    const token = `\u0000IMG${images.length}\u0000`;
    images.push(`<img src="${escapeHtml(url)}" alt="${escapeHtml(alt)}" style="display:block;max-width:100%;height:auto;margin:1em auto;" />`);
    return token;
  });
  // 高亮必须在 escapeHtml 之后（否则 <mark> 会被转义成字面文本）、在行内代码
  // 替换之前（转换内部会先把 `...` 摘成占位符，保证代码里的 == 不被改写）。
  // 微信清洗器会剥掉 <mark> 语义标签，只保留内联 style，因此用带背景色的 span。
  text = convertHighlightInline(escapeHtml(unescapeMarkdownEscapes(text)), "wechat")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>")
    .replace(/`([^`]+)`/g, '<code style="padding:.15em .35em;background:#f2f3f5;border-radius:3px;">$1</code>')
    .replace(/\[([^\]]+)]\((https?:\/\/[^)]+)\)/g, inTableCell
      // WeChat's editor strips <a> inside table cells (unlike ordinary
      // paragraphs). Keep the full URL as visible cell text as well, so the
      // link survives as copyable/clickable text even when the anchor is
      // removed during draft sanitization.
      ? '<a href="$2">$1（$2）</a>'
      : '<a href="$2">$1</a>');
  return text.replace(/\u0000IMG(\d+)\u0000/g, (_whole, index: string) => images[Number(index)] ?? "");
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
}

function unescapeMarkdownEscapes(value: string): string {
  // Markdown allows a backslash to escape punctuation characters so they are
  // treated as literal text (e.g. CREDIT\_REPORT). Inline-code spans (text
  // inside backticks) are literal and must keep their backslashes untouched.
  const parts = value.split("`");
  return parts
    .map((part, index) => {
      if (index % 2 === 1) return part;
      return part.replace(/\\([\\`*_{}[\]()#+\-.!~|>"'])/g, "$1");
    })
    .join("`");
}

async function readStream(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
}
