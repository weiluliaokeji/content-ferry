import { z } from "zod";
import {
  RUNTIME_CAPABILITIES,
  RUNTIME_ERROR_CODES,
  RUNTIME_PROTOCOL_VERSION,
  type RuntimeHandshakeRequest,
  type RuntimeHandshakeResponse,
  type RuntimeErrorResponse,
  type RuntimeCompatibilityReport
} from "../../shared/runtime-contracts";

const protocolRangeSchema = z.object({
  minimum: z.number().int().min(1),
  maximum: z.number().int().min(1)
}).refine((range) => range.maximum >= range.minimum, {
  message: "maximum protocol version must be greater than or equal to minimum"
});

export const runtimeHandshakeRequestSchema: z.ZodType<RuntimeHandshakeRequest> = z.object({
  client: z.object({
    id: z.string().trim().min(1).max(128),
    kind: z.enum(["electron", "deepseek-harness-plugin"]),
    version: z.string().trim().min(1).max(64),
    protocol: protocolRangeSchema
  }),
  workspaceId: z.string().trim().min(1).max(128),
  bootstrapCredential: z.string().min(32).max(512)
});

export const runtimeHandshakeResponseSchema: z.ZodType<RuntimeHandshakeResponse> = z.object({
  protocolVersion: z.literal(RUNTIME_PROTOCOL_VERSION),
  runtimeVersion: z.string().min(1).max(64),
  runtimeInstanceId: z.string().uuid(),
  databaseSchemaVersion: z.number().int().min(0),
  workspaceId: z.string().min(1).max(128),
  capabilities: z.array(z.enum(RUNTIME_CAPABILITIES)),
  sessionToken: z.string().min(32).max(512)
});

export const runtimeErrorResponseSchema: z.ZodType<RuntimeErrorResponse> = z.object({
  error: z.object({
    code: z.enum(RUNTIME_ERROR_CODES),
    message: z.string().min(1).max(500),
    retryable: z.boolean()
  })
});

export const runtimeCompatibilityReportSchema: z.ZodType<RuntimeCompatibilityReport> = z.object({
  runtimeVersion: z.string().min(1).max(64),
  runtimeProtocolVersion: z.literal(RUNTIME_PROTOCOL_VERSION),
  databaseSchemaVersion: z.number().int().min(0),
  protocolCompatible: z.boolean(),
  databaseSchemaCompatible: z.boolean(),
  compatible: z.boolean()
});
