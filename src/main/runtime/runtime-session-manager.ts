import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type {
  RuntimeCapability,
  RuntimeClientKind,
  RuntimeHandshakeRequest,
  RuntimeHandshakeResponse
} from "../../shared/runtime-contracts";
import { negotiateRuntimeProtocol, RUNTIME_PROTOCOL_VERSION } from "../../shared/runtime-contracts";

export interface RuntimeSessionManagerOptions {
  runtimeVersion: string;
  runtimeInstanceId: string;
  databaseSchemaVersion: number;
  bootstrapCredentialTtlMs?: number;
  sessionTtlMs?: number;
  workspaceExists: (workspaceId: string) => boolean;
  capabilitiesForClient?: (kind: RuntimeClientKind) => readonly RuntimeCapability[];
  now?: () => number;
}

export interface RuntimeSessionIdentity {
  clientId: string;
  clientKind: RuntimeClientKind;
  workspaceId: string;
  capabilities: readonly RuntimeCapability[];
}

interface BootstrapCredentialRecord {
  clientId: string;
  expiresAt: number;
}

interface SessionRecord extends RuntimeSessionIdentity {
  expiresAt: number;
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

function matchesSecret(candidate: string, expectedDigest: Buffer): boolean {
  const candidateDigest = digest(candidate);
  return timingSafeEqual(candidateDigest, expectedDigest);
}

/** In-memory, expiring client credentials for the loopback runtime protocol. */
export class RuntimeSessionManager {
  private readonly bootstrapCredentials = new Map<string, BootstrapCredentialRecord>();
  private readonly sessions = new Map<string, SessionRecord>();
  private readonly now: () => number;
  private readonly bootstrapCredentialTtlMs: number;
  private readonly sessionTtlMs: number;

  constructor(private readonly options: RuntimeSessionManagerOptions) {
    this.now = options.now ?? Date.now;
    this.bootstrapCredentialTtlMs = options.bootstrapCredentialTtlMs ?? 60_000;
    this.sessionTtlMs = options.sessionTtlMs ?? 8 * 60 * 60 * 1000;
  }

  /** Issue an opaque, one-use startup credential bound to one client identity. */
  issueBootstrapCredential(clientId: string): string {
    const normalizedClientId = clientId.trim();
    if (!normalizedClientId || normalizedClientId.length > 128) {
      throw new TypeError("clientId must contain 1 to 128 characters");
    }
    this.removeExpired();
    const credential = randomBytes(32).toString("base64url");
    this.bootstrapCredentials.set(digest(credential).toString("hex"), {
      clientId: normalizedClientId,
      expiresAt: this.now() + this.bootstrapCredentialTtlMs
    });
    return credential;
  }

  handshake(request: RuntimeHandshakeRequest): RuntimeHandshakeResponse {
    this.removeExpired();
    const protocol = negotiateRuntimeProtocol(request.client.protocol);
    if (!protocol.compatible) throw new RuntimeSessionError("protocol_mismatch");
    if (!this.options.workspaceExists(request.workspaceId)) throw new RuntimeSessionError("workspace_not_found");

    const credentialKey = digest(request.bootstrapCredential).toString("hex");
    const credential = this.bootstrapCredentials.get(credentialKey);
    if (!credential || credential.clientId !== request.client.id || !matchesSecret(request.bootstrapCredential, Buffer.from(credentialKey, "hex"))) {
      throw new RuntimeSessionError("unauthorized");
    }
    this.bootstrapCredentials.delete(credentialKey);

    const granted = this.options.capabilitiesForClient?.(request.client.kind) ?? [];
    const sessionToken = randomBytes(32).toString("base64url");
    const identity: RuntimeSessionIdentity = {
      clientId: request.client.id,
      clientKind: request.client.kind,
      workspaceId: request.workspaceId,
      capabilities: [...new Set(granted)]
    };
    this.sessions.set(digest(sessionToken).toString("hex"), {
      ...identity,
      expiresAt: this.now() + this.sessionTtlMs
    });

    return {
      protocolVersion: RUNTIME_PROTOCOL_VERSION,
      runtimeVersion: this.options.runtimeVersion,
      runtimeInstanceId: this.options.runtimeInstanceId,
      databaseSchemaVersion: this.options.databaseSchemaVersion,
      workspaceId: request.workspaceId,
      capabilities: [...identity.capabilities],
      sessionToken
    };
  }

  authenticate(sessionToken: string | undefined): RuntimeSessionIdentity {
    this.removeExpired();
    if (!sessionToken || sessionToken.length > 512) throw new RuntimeSessionError("unauthorized");
    const tokenDigest = digest(sessionToken);
    for (const [storedDigest, session] of this.sessions) {
      if (!timingSafeEqual(tokenDigest, Buffer.from(storedDigest, "hex"))) continue;
      return {
        clientId: session.clientId,
        clientKind: session.clientKind,
        workspaceId: session.workspaceId,
        capabilities: [...session.capabilities]
      };
    }
    throw new RuntimeSessionError("unauthorized");
  }

  runtimeInfo(): { runtimeVersion: string; runtimeInstanceId: string; databaseSchemaVersion: number } {
    return {
      runtimeVersion: this.options.runtimeVersion,
      runtimeInstanceId: this.options.runtimeInstanceId,
      databaseSchemaVersion: this.options.databaseSchemaVersion
    };
  }

  requireCapability(identity: RuntimeSessionIdentity, capability: RuntimeCapability): void {
    if (!identity.capabilities.includes(capability)) throw new RuntimeSessionError("capability_denied");
  }

  revokeClient(clientId: string): void {
    for (const [key, session] of this.sessions) {
      if (session.clientId === clientId) this.sessions.delete(key);
    }
    for (const [key, credential] of this.bootstrapCredentials) {
      if (credential.clientId === clientId) this.bootstrapCredentials.delete(key);
    }
  }

  private removeExpired(): void {
    const now = this.now();
    for (const [key, credential] of this.bootstrapCredentials) {
      if (credential.expiresAt <= now) this.bootstrapCredentials.delete(key);
    }
    for (const [key, session] of this.sessions) {
      if (session.expiresAt <= now) this.sessions.delete(key);
    }
  }
}

export type RuntimeSessionErrorCode = "unauthorized" | "protocol_mismatch" | "workspace_not_found" | "capability_denied";

export class RuntimeSessionError extends Error {
  constructor(readonly code: RuntimeSessionErrorCode) {
    const messages: Record<RuntimeSessionErrorCode, string> = {
      unauthorized: "运行时客户端凭据无效或已过期，请重新连接。",
      protocol_mismatch: "插件与文渡运行时协议版本不兼容，请更新其中一方。",
      workspace_not_found: "所选文渡工作区不存在或不可用。",
      capability_denied: "当前客户端没有执行此操作的权限。"
    };
    super(messages[code]);
    this.name = "RuntimeSessionError";
  }
}
