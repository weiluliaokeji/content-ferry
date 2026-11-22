import Fastify from "fastify";
import type { AddressInfo } from "node:net";
import { randomBytes } from "node:crypto";
import { RUNTIME_HANDSHAKE_PATH, RUNTIME_BOOTSTRAP_PATH, RUNTIME_PROTOCOL_VERSION, type RuntimeHandshakeRequest, type RuntimeHandshakeResponse } from "../../shared/runtime-contracts";
import { createContentFerryRuntimeCore } from "../core/contentferry-runtime-core";
import { openRuntimeDatabaseOwner, type RuntimeDatabaseOwner } from "./runtime-database-owner";
import { registerRuntimeBootstrapRoute, registerRuntimeContentRoutes, registerRuntimeFiftyoneCtoPublishingRoutes, registerRuntimeJuejinPublishingRoutes, registerRuntimePublishingRoutes, registerRuntimeRoutes, registerRuntimeWechatPublishingRoutes } from "./runtime-routes";
import { BrowserSessionManager, type BrowserSessionDriver } from "./browser-session-manager";
import { registerRuntimeBrowserSessionRoutes } from "./runtime-browser-session-routes";
import { RuntimeSessionManager } from "./runtime-session-manager";
import { runtimeErrorResponseSchema, runtimeHandshakeResponseSchema } from "./runtime-contract-schemas";
import { readRuntimeInstanceDescriptor, removeRuntimeInstanceDescriptor, writeRuntimeInstanceDescriptor } from "./runtime-instance-descriptor";
import { WindowsDpapiCredentialVault } from "../security/windows-dpapi-credential-vault";
import type { AppDatabase } from "../db/database";

export interface StartRuntimeOptions {
  dataDirectory: string;
  runtimeVersion: string;
  port?: number;
  bootstrapCredentialTtlMs?: number;
  /** Production clients must preflight existing schema upgrades and pass explicit consent. */
  allowSchemaUpgrade?: boolean;
  browserSessionDriver?: BrowserSessionDriver;
  protectBootstrapSecret?: (secret: string) => Buffer;
  /** Host-neutral services that must share this runtime's sole database owner. */
  startAdditionalServices?: (
    database: AppDatabase,
    core: ReturnType<typeof createContentFerryRuntimeCore>
  ) => Promise<() => Promise<void> | void>;
}

export interface RunningContentFerryRuntime {
  readonly baseUrl: string;
  readonly instanceId: string;
  readonly databaseSchemaVersion: number;
  readonly bootstrapPath: typeof RUNTIME_BOOTSTRAP_PATH;
  issueBootstrapCredential(clientId: string): string;
  close(): Promise<void>;
}

function databaseSchemaVersion(database: RuntimeDatabaseOwner["database"]): number {
  const row = database.connection.prepare("SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations")
    .get() as { version: number };
  return row.version;
}

/** Start a host-neutral local runtime that is the sole owner of its data directory. */
export async function startContentFerryRuntime(options: StartRuntimeOptions): Promise<RunningContentFerryRuntime> {
  let owner: RuntimeDatabaseOwner | undefined;
  let server: ReturnType<typeof Fastify> | undefined;
  let browserSessions: BrowserSessionManager | undefined;
  let descriptorWritten = false;
  let runtimeInstanceId: string | undefined;
  let closeAdditionalServices: (() => Promise<void> | void) | undefined;
  let core: ReturnType<typeof createContentFerryRuntimeCore> | undefined;
  try {
    owner = openRuntimeDatabaseOwner(options.dataDirectory, { allowSchemaUpgrade: options.allowSchemaUpgrade ?? true });
    runtimeInstanceId = owner.instanceId;
    const database = owner.database;
    core = createContentFerryRuntimeCore(database.connection, options.dataDirectory);
    const routeCore = { ...core, credentialVault: new WindowsDpapiCredentialVault() };
    const workspace = core.accounts.getOrCreateDefaultWorkspace();
    const schemaVersion = databaseSchemaVersion(database);
    closeAdditionalServices = await options.startAdditionalServices?.(database, core);
    const sessions = new RuntimeSessionManager({
      runtimeVersion: options.runtimeVersion,
      runtimeInstanceId: owner.instanceId,
      databaseSchemaVersion: schemaVersion,
      bootstrapCredentialTtlMs: options.bootstrapCredentialTtlMs,
      workspaceExists: (workspaceId) => Boolean(core!.accounts.getWorkspaceById(workspaceId)),
      capabilitiesForClient: (clientKind) => [
        "workspace:read",
        "workspace:manage",
        "content:read",
        "content:write",
        ...(clientKind === "electron" ? ["research:read" as const, "research:run" as const] : []),
        "accounts:read",
        "accounts:manage",
        "publishing:read",
        "publishing:prepare",
        "publishing:confirm",
        ...(options.browserSessionDriver ? ["browser-session:manage" as const] : [])
      ]
    });
    if (options.browserSessionDriver) browserSessions = new BrowserSessionManager(options.browserSessionDriver);
    const bootstrapSecret = randomBytes(32).toString("base64url");
    server = Fastify({ logger: { level: "info", redact: ["req.headers.authorization", "req.body.bootstrapCredential", "req.body.bootstrapSecret", "req.body.secret"] } });
    registerRuntimeRoutes(server, sessions);
    registerRuntimeBootstrapRoute(server, sessions, bootstrapSecret);
    registerRuntimeContentRoutes(server, sessions, routeCore);
    registerRuntimePublishingRoutes(server, sessions, routeCore);
    registerRuntimeJuejinPublishingRoutes(server, sessions, routeCore);
    registerRuntimeWechatPublishingRoutes(server, sessions, routeCore);
    registerRuntimeFiftyoneCtoPublishingRoutes(server, sessions, routeCore);
    if (browserSessions) registerRuntimeBrowserSessionRoutes(server, sessions, browserSessions, core);
    // A Harness-only process can recover the API-only CNBlogs and Juejin adapters itself.
    // If the Electron compatibility API is present, it owns the full recovery gate and
    // waits for legacy safeStorage credentials to be migrated first.
    if (!options.startAdditionalServices && core.credentialMigration?.listLegacyCiphertexts().length === 0) {
      await core.publishingServices.publishTasks.recover(["cnblogs", "juejin"]);
    }
    await server.listen({ host: "127.0.0.1", port: options.port ?? 4318 });
    const address = server.server.address() as AddressInfo | null;
    if (!address || typeof address === "string") throw new Error("文渡运行时没有取得有效的本地监听地址。");
    const protectBootstrapSecret = options.protectBootstrapSecret ?? ((secret: string) => new WindowsDpapiCredentialVault().encrypt(secret));
    writeRuntimeInstanceDescriptor(options.dataDirectory, {
      version: 1,
      baseUrl: `http://127.0.0.1:${address.port}`,
      instanceId: owner.instanceId,
      protocolVersion: RUNTIME_PROTOCOL_VERSION,
      databaseSchemaVersion: schemaVersion,
      protectedBootstrapSecret: protectBootstrapSecret(bootstrapSecret).toString("base64")
    });
    descriptorWritten = true;

    let closing: Promise<void> | undefined;
    return {
      baseUrl: `http://127.0.0.1:${address.port}`,
      instanceId: owner.instanceId,
      databaseSchemaVersion: schemaVersion,
      bootstrapPath: RUNTIME_BOOTSTRAP_PATH,
      issueBootstrapCredential: (clientId) => sessions.issueBootstrapCredential(clientId),
      close() {
        if (!closing) {
          closing = (async () => {
            try {
              await closeAdditionalServices?.();
            } finally {
              try {
                await core?.publishingServices.publishTasks.stop();
              } finally {
                try {
                  await browserSessions?.closeAll();
                } finally {
                  try {
                    await server?.close();
                  } finally {
                    try {
                      if (descriptorWritten && runtimeInstanceId) removeRuntimeInstanceDescriptor(options.dataDirectory, runtimeInstanceId);
                    } finally {
                      try { owner?.close(); } finally { owner = undefined; }
                    }
                  }
                }
              }
            }
          })();
        }
        return closing;
      }
    };
  } catch (error) {
    try {
      await closeAdditionalServices?.();
    } finally {
      try {
        await core?.publishingServices.publishTasks.stop();
      } finally {
        try {
          await browserSessions?.closeAll();
        } finally {
          try {
            if (server?.server.listening) await server.close();
          } finally {
            try {
              if (descriptorWritten && runtimeInstanceId) removeRuntimeInstanceDescriptor(options.dataDirectory, runtimeInstanceId);
            } finally {
              try { owner?.close(); } finally { owner = undefined; }
            }
          }
        }
      }
    }
    throw error;
  }
}

export interface RuntimeClient {
  readonly handshake: RuntimeHandshakeResponse;
  request<T>(method: "GET" | "POST" | "PUT" | "DELETE", route: string, body?: unknown, signal?: AbortSignal): Promise<T>;
}

/** Connect to a loopback runtime and retain the workspace-scoped token in memory. */
export async function connectRuntimeClient(
  baseUrl: string,
  request: RuntimeHandshakeRequest,
  fetcher: typeof fetch = fetch
): Promise<RuntimeClient> {
  const base = new URL(baseUrl);
  if (base.protocol !== "http:" || base.hostname !== "127.0.0.1" || base.username || base.password || base.search || base.hash) {
    throw new TypeError("文渡运行时只能通过无凭据的 127.0.0.1 HTTP 地址连接。");
  }
  const normalizedBase = base.toString().replace(/\/$/u, "");
  const handshakeResponse = await fetcher(`${normalizedBase}${RUNTIME_HANDSHAKE_PATH}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request)
  });
  if (!handshakeResponse.ok) {
    const parsedError = runtimeErrorResponseSchema.safeParse(await handshakeResponse.json().catch(() => undefined));
    throw new RuntimeConnectionError(handshakeResponse.status, parsedError.success ? parsedError.data.error.code : "internal_error");
  }
  const handshake = runtimeHandshakeResponseSchema.parse(await handshakeResponse.json());

  return {
    handshake,
    async request<T>(
      method: "GET" | "POST" | "PUT" | "DELETE",
      route: string,
      body?: unknown,
      signal?: AbortSignal
    ): Promise<T> {
      if (!route.startsWith("/api/runtime/v1/") || route.startsWith("//")) {
        throw new TypeError("文渡运行时客户端只允许访问版本化的本地 API 路径。");
      }
      const response = await fetcher(`${normalizedBase}${route}`, {
        method,
        headers: {
          authorization: `Bearer ${handshake.sessionToken}`,
          ...(body === undefined ? {} : { "content-type": "application/json" })
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        ...(signal ? { signal } : {})
      });
      const payload: unknown = await response.json().catch(() => undefined);
      if (!response.ok) {
        const parsedError = runtimeErrorResponseSchema.safeParse(payload);
        throw new RuntimeConnectionError(response.status, parsedError.success ? parsedError.data.error.code : "internal_error");
      }
      return payload as T;
    }
  };
}

/** Discover the resident runtime, unlock its DPAPI-protected bootstrap secret, and perform the normal client handshake. */
export async function connectToDiscoveredRuntime(
  dataDirectory: string,
  request: Omit<RuntimeHandshakeRequest, "bootstrapCredential">,
  fetcher: typeof fetch = fetch,
  unprotectBootstrapSecret: (cipherText: Buffer) => string = (cipherText) => new WindowsDpapiCredentialVault().decrypt(cipherText)
): Promise<RuntimeClient | undefined> {
  const descriptor = readRuntimeInstanceDescriptor(dataDirectory);
  if (!descriptor) return undefined;
  const protectedSecret = Buffer.from(descriptor.protectedBootstrapSecret, "base64");
  if (protectedSecret.length === 0) throw new RuntimeConnectionError(409, "runtime_descriptor_invalid");
  let bootstrapSecret: string;
  try {
    bootstrapSecret = unprotectBootstrapSecret(protectedSecret);
  } catch {
    throw new RuntimeConnectionError(409, "runtime_bootstrap_unavailable");
  }
  const bootstrapResponse = await fetcher(`${descriptor.baseUrl}${RUNTIME_BOOTSTRAP_PATH}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ clientId: request.client.id, bootstrapSecret })
  });
  bootstrapSecret = "";
  const bootstrapPayload: unknown = await bootstrapResponse.json().catch(() => undefined);
  if (!bootstrapResponse.ok) {
    const parsedError = runtimeErrorResponseSchema.safeParse(bootstrapPayload);
    throw new RuntimeConnectionError(bootstrapResponse.status, parsedError.success ? parsedError.data.error.code : "internal_error");
  }
  const bootstrapCredential = bootstrapPayload && typeof bootstrapPayload === "object" && "bootstrapCredential" in bootstrapPayload
    ? (bootstrapPayload as { bootstrapCredential?: unknown }).bootstrapCredential
    : undefined;
  if (typeof bootstrapCredential !== "string" || bootstrapCredential.length < 32 || bootstrapCredential.length > 256) {
    throw new RuntimeConnectionError(502, "runtime_bootstrap_invalid");
  }
  const client = await connectRuntimeClient(descriptor.baseUrl, { ...request, bootstrapCredential }, fetcher);
  if (client.handshake.runtimeInstanceId !== descriptor.instanceId || client.handshake.databaseSchemaVersion !== descriptor.databaseSchemaVersion) {
    throw new RuntimeConnectionError(409, "runtime_descriptor_stale");
  }
  return client;
}

export class RuntimeConnectionError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(`文渡运行时请求失败（${code}，HTTP ${status}）。`);
    this.name = "RuntimeConnectionError";
  }
}
