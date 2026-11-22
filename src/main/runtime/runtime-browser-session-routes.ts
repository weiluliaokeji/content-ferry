import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { RUNTIME_API_PREFIX, type RuntimeErrorCode } from "../../shared/runtime-contracts";
import { RuntimeSessionError, RuntimeSessionManager } from "./runtime-session-manager";
import { BrowserSessionManager } from "./browser-session-manager";
import { runtimeErrorResponseSchema } from "./runtime-contract-schemas";
import type { RuntimeRouteCore } from "./runtime-routes";

const sessionIdSchema = z.string().uuid();

function sendError(
  reply: { code(statusCode: number): { send(payload: unknown): unknown } },
  status: number,
  code: RuntimeErrorCode,
  message: string,
  retryable: boolean
): unknown {
  return reply.code(status).send(runtimeErrorResponseSchema.parse({ error: { code, message, retryable } }));
}

function authorize(
  sessions: RuntimeSessionManager,
  authorization: string | undefined
): { workspaceId: string } {
  const token = authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/u)?.[1];
  const identity = sessions.authenticate(token);
  sessions.requireCapability(identity, "browser-session:manage");
  return { workspaceId: identity.workspaceId };
}

function handleError(
  error: unknown,
  reply: { code(statusCode: number): { send(payload: unknown): unknown } }
): unknown {
  if (error instanceof RuntimeSessionError) {
    const status = error.code === "unauthorized" ? 401 : error.code === "capability_denied" ? 403 : 409;
    return sendError(reply, status, error.code, error.message, error.code === "unauthorized");
  }
  if (error instanceof BrowserSessionNotFoundError) {
    return sendError(reply, 404, "resource_not_found", error.message, false);
  }
  if (error instanceof TypeError) return sendError(reply, 400, "validation_failed", error.message, false);
  return sendError(reply, 409, "state_conflict", error instanceof Error ? error.message : "浏览器会话当前不可操作。", false);
}

/** Register workspace-authenticated, user-controlled browser-session operations. */
export function registerRuntimeBrowserSessionRoutes(
  server: FastifyInstance,
  sessions: RuntimeSessionManager,
  browserSessions: BrowserSessionManager,
  core: Pick<RuntimeRouteCore, "accounts">
): void {
  server.post(`${RUNTIME_API_PREFIX}/browser-sessions`, async (request, reply) => {
    try {
      const identity = authorize(sessions, request.headers.authorization);
      const parsed = z.object({
        accountId: z.string().uuid(),
        action: z.enum(["login", "assisted_publish", "account_setup"]),
        url: z.string().url().max(2048).refine((value) => {
          const url = new URL(value);
          return url.protocol === "https:" && !url.username && !url.password;
        }, "浏览器会话只允许使用不含凭据的 HTTPS 页面地址。")
      }).strict().safeParse(request.body);
      if (!parsed.success) return sendError(reply, 400, "validation_failed", "浏览器会话参数无效。", false);
      const account = core.accounts.listAccounts(identity.workspaceId).find(({ id }) => id === parsed.data.accountId);
      if (!account) return sendError(reply, 404, "resource_not_found", "找不到当前工作区的媒体账号。", false);
      const snapshot = await browserSessions.start({ ...parsed.data, platform: account.platform, workspaceId: identity.workspaceId });
      return reply.code(201).send(snapshot);
    } catch (error) {
      return handleError(error, reply);
    }
  });

  server.get<{ Params: { sessionId: string } }>(`${RUNTIME_API_PREFIX}/browser-sessions/:sessionId`, async (request, reply) => {
    try {
      const identity = authorize(sessions, request.headers.authorization);
      const sessionId = sessionIdSchema.safeParse(request.params.sessionId);
      if (!sessionId.success) return sendError(reply, 400, "validation_failed", "浏览器会话标识无效。", false);
      const snapshot = browserSessions.get(sessionId.data);
      const accountId = z.string().uuid().safeParse((request.query as { accountId?: unknown }).accountId);
      if (!accountId.success) return sendError(reply, 400, "validation_failed", "媒体账号标识无效。", false);
      if (!snapshot || snapshot.workspaceId !== identity.workspaceId || snapshot.accountId !== accountId.data) throw new BrowserSessionNotFoundError();
      return snapshot;
    } catch (error) {
      return handleError(error, reply);
    }
  });

  for (const action of ["take-control", "resume", "cancel", "close"] as const) {
    server.post<{ Params: { sessionId: string } }>(`${RUNTIME_API_PREFIX}/browser-sessions/:sessionId/${action}`, async (request, reply) => {
      try {
        const identity = authorize(sessions, request.headers.authorization);
        const sessionId = sessionIdSchema.safeParse(request.params.sessionId);
        if (!sessionId.success) return sendError(reply, 400, "validation_failed", "浏览器会话标识无效。", false);
        const body = z.object({ accountId: z.string().uuid() }).strict().safeParse(request.body);
        if (!body.success) return sendError(reply, 400, "validation_failed", "媒体账号标识无效。", false);
        const existing = browserSessions.get(sessionId.data);
        if (!existing || existing.workspaceId !== identity.workspaceId || existing.accountId !== body.data.accountId) throw new BrowserSessionNotFoundError();
        const snapshot = action === "take-control" ? await browserSessions.takeControl(sessionId.data)
          : action === "resume" ? browserSessions.resumeAfterUser(sessionId.data)
            : action === "cancel" ? await browserSessions.cancel(sessionId.data)
              : await browserSessions.close(sessionId.data);
        return snapshot;
      } catch (error) {
        return handleError(error, reply);
      }
    });
  }
}

class BrowserSessionNotFoundError extends Error {
  constructor() {
    super("找不到当前工作区的浏览器会话。");
  }
}
