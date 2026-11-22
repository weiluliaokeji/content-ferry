import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { negotiateRuntimeProtocol, RUNTIME_PROTOCOL_VERSION } from "../../shared/runtime-contracts";
import {
  runtimeErrorResponseSchema,
  runtimeHandshakeRequestSchema,
  runtimeHandshakeResponseSchema
} from "./runtime-contract-schemas";

const fixturePath = path.join(__dirname, "fixtures", "runtime-handshake-v1.json");

describe("ContentFerry runtime protocol v1 contract", () => {
  it("accepts the shared harness handshake fixture", () => {
    const fixture: unknown = JSON.parse(fs.readFileSync(fixturePath, "utf8"));
    expect(runtimeHandshakeRequestSchema.safeParse(fixture).success).toBe(true);
  });

  it("rejects malformed ranges and credentials at the wire boundary", () => {
    expect(runtimeHandshakeRequestSchema.safeParse({
      client: { id: "", kind: "deepseek-harness-plugin", version: "0.1.0", protocol: { minimum: 2, maximum: 1 } },
      workspaceId: "fixture-workspace-id",
      bootstrapCredential: "short"
    }).success).toBe(false);
  });

  it("negotiates only the supported protocol major", () => {
    expect(negotiateRuntimeProtocol({ minimum: 1, maximum: 1 })).toEqual({
      compatible: true,
      protocolVersion: RUNTIME_PROTOCOL_VERSION
    });
    expect(negotiateRuntimeProtocol({ minimum: 2, maximum: 3 })).toEqual({
      compatible: false,
      reason: "protocol_mismatch"
    });
  });

  it("validates handshake responses and structured errors", () => {
    expect(runtimeHandshakeResponseSchema.safeParse({
      protocolVersion: RUNTIME_PROTOCOL_VERSION,
      runtimeVersion: "0.1.0",
      runtimeInstanceId: "5e27ec8e-82ba-4efb-9bb8-90bbce37a226",
      databaseSchemaVersion: 1,
      workspaceId: "fixture-workspace-id",
      capabilities: ["content:read", "publishing:confirm"],
      sessionToken: "fixture-session-token-not-a-secret-value"
    }).success).toBe(true);
    expect(runtimeErrorResponseSchema.safeParse({
      error: { code: "operation_uncertain", message: "需要人工核对。", retryable: false }
    }).success).toBe(true);
  });
});
