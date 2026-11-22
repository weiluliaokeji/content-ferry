import type { WorkspaceId } from "./contracts";

/** Major version of the local ContentFerry runtime/client protocol. */
export const RUNTIME_PROTOCOL_VERSION = 1 as const;

/** Versioned prefix for runtime-owned client endpoints. */
export const RUNTIME_API_PREFIX = "/api/runtime/v1" as const;
export const RUNTIME_BOOTSTRAP_PATH = `${RUNTIME_API_PREFIX}/bootstrap` as const;
export const RUNTIME_HANDSHAKE_PATH = `${RUNTIME_API_PREFIX}/handshake` as const;

export type RuntimeClientKind = "electron" | "deepseek-harness-plugin";

export interface RuntimeProtocolRange {
  minimum: number;
  maximum: number;
}

export type RuntimeProtocolNegotiation =
  | { compatible: true; protocolVersion: typeof RUNTIME_PROTOCOL_VERSION }
  | { compatible: false; reason: "protocol_mismatch" };

/** Resolve a client's supported range against this runtime's single protocol major. */
export function negotiateRuntimeProtocol(range: RuntimeProtocolRange): RuntimeProtocolNegotiation {
  if (
    !Number.isInteger(range.minimum) ||
    !Number.isInteger(range.maximum) ||
    range.minimum < 1 ||
    range.maximum < range.minimum ||
    RUNTIME_PROTOCOL_VERSION < range.minimum ||
    RUNTIME_PROTOCOL_VERSION > range.maximum
  ) {
    return { compatible: false, reason: "protocol_mismatch" };
  }
  return { compatible: true, protocolVersion: RUNTIME_PROTOCOL_VERSION };
}

export interface RuntimeHandshakeRequest {
  client: {
    id: string;
    kind: RuntimeClientKind;
    version: string;
    protocol: RuntimeProtocolRange;
  };
  workspaceId: WorkspaceId;
  /** One-time local startup credential; never include it in logs or model context. */
  bootstrapCredential: string;
}

export const RUNTIME_CAPABILITIES = [
  "workspace:read",
  "workspace:manage",
  "content:read",
  "content:write",
  "research:read",
  "research:run",
  "accounts:read",
  "accounts:manage",
  "browser-session:manage",
  "publishing:read",
  "publishing:prepare",
  "publishing:confirm"
] as const;

export type RuntimeCapability = typeof RUNTIME_CAPABILITIES[number];

export interface RuntimeHandshakeResponse {
  protocolVersion: typeof RUNTIME_PROTOCOL_VERSION;
  runtimeVersion: string;
  runtimeInstanceId: string;
  databaseSchemaVersion: number;
  workspaceId: WorkspaceId;
  capabilities: RuntimeCapability[];
  /** Workspace-scoped session credential; never include it in logs or model context. */
  sessionToken: string;
}

export const RUNTIME_ERROR_CODES = [
  "unauthorized",
  "protocol_mismatch",
  "workspace_not_found",
  "workspace_mismatch",
  "capability_denied",
  "schema_unsupported",
  "version_conflict",
  "validation_failed",
  "resource_not_found",
  "state_conflict",
  "operation_uncertain",
  "internal_error"
] as const;

export type RuntimeErrorCode = typeof RUNTIME_ERROR_CODES[number];

export interface RuntimeErrorResponse {
  error: {
    code: RuntimeErrorCode;
    message: string;
    retryable: boolean;
  };
}

export interface RuntimeCompatibilityReport {
  runtimeVersion: string;
  runtimeProtocolVersion: typeof RUNTIME_PROTOCOL_VERSION;
  databaseSchemaVersion: number;
  protocolCompatible: boolean;
  databaseSchemaCompatible: boolean;
  compatible: boolean;
}
