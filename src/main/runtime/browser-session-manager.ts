import { createHash, randomUUID } from "node:crypto";

export type BrowserSessionPhase = "opening" | "active" | "needs_login" | "awaiting_user" | "ready" | "cancelled" | "expired" | "closed" | "failed";
export type BrowserSessionAction = "login" | "assisted_publish" | "account_setup";

export interface BrowserSessionRequest {
  workspaceId: string;
  accountId: string;
  platform: string;
  action: BrowserSessionAction;
  url: string;
}

export interface BrowserSessionSnapshot extends BrowserSessionRequest {
  id: string;
  phase: BrowserSessionPhase;
  partitionKey: string;
  createdAt: number;
  expiresAt: number;
  message?: string;
}

export interface BrowserSessionResource {
  show(): Promise<void>;
  close(): Promise<void>;
}

/** Host-owned browser controls. The returned resource never exposes cookies or page contents to the model. */
export interface BrowserSessionDriver {
  open(request: BrowserSessionRequest & { partitionKey: string }, signal: AbortSignal): Promise<BrowserSessionResource>;
}

interface BrowserSessionRecord {
  snapshot: BrowserSessionSnapshot;
  controller: AbortController;
  resource?: BrowserSessionResource;
  expirationTimer?: ReturnType<typeof setTimeout>;
}

export interface BrowserSessionManagerOptions {
  ttlMs?: number;
  now?: () => number;
  schedule?: (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout>;
  cancelSchedule?: (timer: ReturnType<typeof setTimeout>) => void;
}

/** Account-scoped browser-session lifecycle shared by Electron and other trusted runtime hosts. */
export class BrowserSessionManager {
  private readonly records = new Map<string, BrowserSessionRecord>();
  private readonly accountSessions = new Map<string, string>();
  private readonly now: () => number;
  private readonly schedule: (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout>;
  private readonly cancelSchedule: (timer: ReturnType<typeof setTimeout>) => void;
  private readonly ttlMs: number;

  constructor(private readonly driver: BrowserSessionDriver, options: BrowserSessionManagerOptions = {}) {
    this.now = options.now ?? Date.now;
    this.schedule = options.schedule ?? setTimeout;
    this.cancelSchedule = options.cancelSchedule ?? clearTimeout;
    this.ttlMs = options.ttlMs ?? 20 * 60 * 1000;
    if (!Number.isFinite(this.ttlMs) || this.ttlMs <= 0) throw new RangeError("浏览器会话有效期必须是正数。");
  }

  async start(request: BrowserSessionRequest, signal?: AbortSignal): Promise<BrowserSessionSnapshot> {
    this.validateRequest(request);
    const accountKey = this.accountKey(request);
    const existingId = this.accountSessions.get(accountKey);
    const existing = existingId ? this.records.get(existingId) : undefined;
    if (existing && !this.isTerminal(existing.snapshot.phase) && existing.snapshot.expiresAt > this.now()) {
      return this.clone(existing.snapshot);
    }

    const now = this.now();
    const id = randomUUID();
    const controller = new AbortController();
    const abortFromCaller = () => controller.abort(signal?.reason ?? new Error("Browser session cancelled"));
    if (signal?.aborted) abortFromCaller();
    else signal?.addEventListener("abort", abortFromCaller, { once: true });
    const snapshot: BrowserSessionSnapshot = {
      ...request,
      id,
      phase: "opening",
      partitionKey: `contentferry-${createHash("sha256").update(accountKey).digest("hex").slice(0, 32)}`,
      createdAt: now,
      expiresAt: now + this.ttlMs
    };
    const record: BrowserSessionRecord = { snapshot, controller };
    this.records.set(id, record);
    this.accountSessions.set(accountKey, id);
    try {
      record.resource = await this.driver.open({ ...request, partitionKey: snapshot.partitionKey }, controller.signal);
      if (controller.signal.aborted) {
        await record.resource.close();
        snapshot.phase = "cancelled";
      } else {
        snapshot.phase = "active";
        record.expirationTimer = this.schedule(() => { void this.expire(id); }, this.ttlMs);
        if (record.expirationTimer && typeof record.expirationTimer === "object" && "unref" in record.expirationTimer) {
          record.expirationTimer.unref();
        }
      }
    } catch {
      snapshot.phase = controller.signal.aborted ? "cancelled" : "failed";
      snapshot.message = controller.signal.aborted ? "浏览器会话已取消。" : "无法启动隔离的浏览器会话，请检查运行时后重试。";
    } finally {
      signal?.removeEventListener("abort", abortFromCaller);
    }
    return this.clone(snapshot);
  }

  get(sessionId: string): BrowserSessionSnapshot | null {
    const record = this.records.get(sessionId);
    if (!record) return null;
    if (record.snapshot.expiresAt <= this.now() && !this.isTerminal(record.snapshot.phase)) void this.expire(sessionId);
    return this.clone(record.snapshot);
  }

  async takeControl(sessionId: string): Promise<BrowserSessionSnapshot> {
    const record = this.requireActive(sessionId);
    await record.resource?.show();
    record.snapshot.phase = "awaiting_user";
    record.snapshot.message = "请在打开的浏览器窗口中完成登录或必要操作。";
    return this.clone(record.snapshot);
  }

  resumeAfterUser(sessionId: string): BrowserSessionSnapshot {
    const record = this.records.get(sessionId);
    if (!record || record.snapshot.phase !== "awaiting_user") throw new Error("当前浏览器会话没有等待用户接管。");
    record.snapshot.phase = "active";
    delete record.snapshot.message;
    return this.clone(record.snapshot);
  }

  updatePhase(sessionId: string, phase: "needs_login" | "ready", message?: string): BrowserSessionSnapshot {
    const record = this.requireActive(sessionId);
    record.snapshot.phase = phase;
    if (message) record.snapshot.message = message;
    else delete record.snapshot.message;
    return this.clone(record.snapshot);
  }

  async cancel(sessionId: string): Promise<BrowserSessionSnapshot> {
    const record = this.records.get(sessionId);
    if (!record) throw new Error("找不到浏览器会话。");
    if (this.isTerminal(record.snapshot.phase)) return this.clone(record.snapshot);
    record.controller.abort(new Error("Browser session cancelled"));
    await this.closeRecord(record, "cancelled");
    return this.clone(record.snapshot);
  }

  async close(sessionId: string): Promise<BrowserSessionSnapshot> {
    const record = this.records.get(sessionId);
    if (!record) throw new Error("找不到浏览器会话。");
    if (!this.isTerminal(record.snapshot.phase)) {
      record.controller.abort(new Error("Browser session closed"));
      await this.closeRecord(record, "closed");
    }
    return this.clone(record.snapshot);
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.records.values()].map(async (record) => {
      if (!this.isTerminal(record.snapshot.phase)) {
        record.controller.abort(new Error("Browser session manager closed"));
        await this.closeRecord(record, "closed");
      }
    }));
  }

  private async expire(sessionId: string): Promise<void> {
    const record = this.records.get(sessionId);
    if (!record || this.isTerminal(record.snapshot.phase)) return;
    record.controller.abort(new Error("Browser session expired"));
    record.snapshot.phase = "expired";
    record.snapshot.message = "浏览器会话已过期，请重新启动登录或发布流程。";
    await this.closeRecord(record, "expired");
  }

  private async closeRecord(record: BrowserSessionRecord, phase: "cancelled" | "closed" | "expired"): Promise<void> {
    if (record.expirationTimer) this.cancelSchedule(record.expirationTimer);
    record.expirationTimer = undefined;
    try {
      await record.resource?.close();
    } finally {
      record.snapshot.phase = phase;
      const accountKey = this.accountKey(record.snapshot);
      if (this.accountSessions.get(accountKey) === record.snapshot.id) this.accountSessions.delete(accountKey);
    }
  }

  private requireActive(sessionId: string): BrowserSessionRecord {
    const record = this.records.get(sessionId);
    if (!record || !(record.snapshot.phase === "active" || record.snapshot.phase === "awaiting_user" || record.snapshot.phase === "needs_login" || record.snapshot.phase === "ready")) {
      throw new Error("浏览器会话当前不可操作或已过期。");
    }
    if (record.snapshot.expiresAt <= this.now()) {
      void this.expire(sessionId);
      throw new Error("浏览器会话已过期，请重新启动操作。");
    }
    return record;
  }

  private accountKey(request: Pick<BrowserSessionRequest, "workspaceId" | "accountId" | "platform">): string {
    return `${request.workspaceId}\0${request.platform}\0${request.accountId}`;
  }

  private validateRequest(request: BrowserSessionRequest): void {
    for (const [field, value] of Object.entries({ workspaceId: request.workspaceId, accountId: request.accountId, platform: request.platform })) {
      if (typeof value !== "string" || value.trim() === "" || value.length > 128) throw new TypeError(`浏览器会话 ${field} 无效。`);
    }
    const url = new URL(request.url);
    if (url.protocol !== "https:" || url.username || url.password) throw new TypeError("浏览器会话只允许使用不含凭据的 HTTPS 页面地址。");
  }

  private isTerminal(phase: BrowserSessionPhase): boolean {
    return phase === "cancelled" || phase === "expired" || phase === "closed" || phase === "failed";
  }

  private clone(snapshot: BrowserSessionSnapshot): BrowserSessionSnapshot {
    return { ...snapshot };
  }
}
