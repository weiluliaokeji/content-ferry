import { describe, expect, it } from "vitest";
import { RuntimeSessionError, RuntimeSessionManager } from "./runtime-session-manager";

const requestFor = (bootstrapCredential: string, workspaceId = "workspace-a") => ({
  client: {
    id: "client-a",
    kind: "deepseek-harness-plugin" as const,
    version: "0.1.0",
    protocol: { minimum: 1, maximum: 1 }
  },
  workspaceId,
  bootstrapCredential
});

describe("RuntimeSessionManager", () => {
  it("consumes a client-bound bootstrap credential and scopes the session to one workspace", () => {
    let now = 10_000;
    const manager = new RuntimeSessionManager({
      runtimeVersion: "0.4.0",
      runtimeInstanceId: "5e27ec8e-82ba-4efb-9bb8-90bbce37a226",
      databaseSchemaVersion: 4,
      workspaceExists: (id) => id === "workspace-a" || id === "workspace-b",
      capabilitiesForClient: () => ["workspace:read", "content:read", "content:write"],
      now: () => now
    });
    const bootstrapCredential = manager.issueBootstrapCredential("client-a");
    const handshake = manager.handshake(requestFor(bootstrapCredential));

    expect(handshake.workspaceId).toBe("workspace-a");
    expect(manager.authenticate(handshake.sessionToken)).toMatchObject({
      clientId: "client-a",
      workspaceId: "workspace-a",
      capabilities: ["workspace:read", "content:read", "content:write"]
    });
    expect(() => manager.handshake(requestFor(bootstrapCredential))).toThrowError(RuntimeSessionError);
    expect(() => manager.requireCapability(manager.authenticate(handshake.sessionToken), "publishing:confirm"))
      .toThrowError(/没有执行此操作的权限/);

    now += 8 * 60 * 60 * 1000;
    expect(() => manager.authenticate(handshake.sessionToken)).toThrowError(/重新连接/);
  });

  it("rejects client identity mismatch, unsupported protocol, and missing workspaces", () => {
    const manager = new RuntimeSessionManager({
      runtimeVersion: "0.4.0",
      runtimeInstanceId: "5e27ec8e-82ba-4efb-9bb8-90bbce37a226",
      databaseSchemaVersion: 4,
      workspaceExists: (id) => id === "workspace-a",
      now: () => 10_000
    });
    const credential = manager.issueBootstrapCredential("client-a");
    expect(() => manager.handshake({ ...requestFor(credential), client: { ...requestFor(credential).client, id: "client-b" } }))
      .toThrowError(/无效或已过期/);

    const incompatibleCredential = manager.issueBootstrapCredential("client-a");
    expect(() => manager.handshake({
      ...requestFor(incompatibleCredential),
      client: { ...requestFor(incompatibleCredential).client, protocol: { minimum: 2, maximum: 3 } }
    })).toThrowError(/协议版本不兼容/);

    const missingWorkspaceCredential = manager.issueBootstrapCredential("client-a");
    expect(() => manager.handshake(requestFor(missingWorkspaceCredential, "missing")))
      .toThrowError(/工作区不存在/);
  });

  it("revokes active sessions and expires unused startup credentials", () => {
    let now = 10_000;
    const manager = new RuntimeSessionManager({
      runtimeVersion: "0.4.0",
      runtimeInstanceId: "5e27ec8e-82ba-4efb-9bb8-90bbce37a226",
      databaseSchemaVersion: 4,
      workspaceExists: () => true,
      bootstrapCredentialTtlMs: 100,
      now: () => now
    });
    const expiredCredential = manager.issueBootstrapCredential("client-a");
    now += 100;
    expect(() => manager.handshake(requestFor(expiredCredential))).toThrowError(RuntimeSessionError);

    const activeCredential = manager.issueBootstrapCredential("client-a");
    const session = manager.handshake(requestFor(activeCredential));
    manager.revokeClient("client-a");
    expect(() => manager.authenticate(session.sessionToken)).toThrowError(RuntimeSessionError);
  });
});
