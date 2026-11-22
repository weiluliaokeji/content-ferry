import { describe, expect, it, vi } from "vitest";
import { BrowserSessionManager, type BrowserSessionDriver } from "./browser-session-manager";

function request(accountId: string) {
  return { workspaceId: "workspace-a", accountId, platform: "csdn", action: "login" as const, url: "https://www.csdn.net/" };
}

describe("account-scoped browser session lifecycle", () => {
  it("isolates sessions by account and supports explicit user handoff and resume", async () => {
    const show = vi.fn(async () => undefined);
    const close = vi.fn(async () => undefined);
    const driver: BrowserSessionDriver = { open: async () => ({ show, close }) };
    const manager = new BrowserSessionManager(driver);

    const first = await manager.start(request("account-a"));
    const duplicate = await manager.start(request("account-a"));
    const second = await manager.start(request("account-b"));
    expect(first.id).toBe(duplicate.id);
    expect(first.partitionKey).not.toBe(second.partitionKey);
    expect((await manager.takeControl(first.id)).phase).toBe("awaiting_user");
    expect(manager.resumeAfterUser(first.id).phase).toBe("active");
    expect(show).toHaveBeenCalledOnce();

    await manager.cancel(first.id);
    expect(close).toHaveBeenCalledOnce();
    expect(manager.get(first.id)?.phase).toBe("cancelled");
    await manager.closeAll();
  });

  it("keeps browser partitions isolated across workspaces, accounts, and platforms", async () => {
    const opened: Array<{ workspaceId: string; accountId: string; platform: string; partitionKey: string }> = [];
    const driver: BrowserSessionDriver = {
      open: async ({ workspaceId, accountId, platform, partitionKey }) => {
        opened.push({ workspaceId, accountId, platform, partitionKey });
        return { show: async () => undefined, close: async () => undefined };
      }
    };
    const manager = new BrowserSessionManager(driver);
    try {
      await manager.start(request("same-account"));
      await manager.start({ ...request("same-account"), workspaceId: "workspace-b" });
      await manager.start({ ...request("same-account"), platform: "juejin" });

      expect(new Set(opened.map(({ partitionKey }) => partitionKey)).size).toBe(3);
      expect(opened.map(({ workspaceId, accountId, platform }) => ({ workspaceId, accountId, platform }))).toEqual([
        { workspaceId: "workspace-a", accountId: "same-account", platform: "csdn" },
        { workspaceId: "workspace-b", accountId: "same-account", platform: "csdn" },
        { workspaceId: "workspace-a", accountId: "same-account", platform: "juejin" }
      ]);
    } finally {
      await manager.closeAll();
    }
  });

  it("allows the user to resolve a login requirement through visible browser control", async () => {
    const driver: BrowserSessionDriver = { open: async () => ({ show: async () => undefined, close: async () => undefined }) };
    const manager = new BrowserSessionManager(driver);
    const session = await manager.start(request("account-a"));
    expect(manager.updatePhase(session.id, "needs_login").phase).toBe("needs_login");
    expect((await manager.takeControl(session.id)).phase).toBe("awaiting_user");
    expect(manager.resumeAfterUser(session.id).phase).toBe("active");
    await manager.closeAll();
  });

  it("expires sessions, cancels in-flight startup, and rejects unsafe URLs", async () => {
    vi.useFakeTimers();
    const close = vi.fn(async () => undefined);
    const driver: BrowserSessionDriver = { open: async () => ({ show: async () => undefined, close }) };
    const manager = new BrowserSessionManager(driver, { ttlMs: 1000 });
    try {
      const session = await manager.start(request("account-a"));
      await vi.advanceTimersByTimeAsync(1000);
      expect(manager.get(session.id)?.phase).toBe("expired");
      expect(close).toHaveBeenCalledOnce();
      await expect(manager.start({ ...request("account-b"), url: "http://example.com/" })).rejects.toThrow(/HTTPS/u);

      const pendingDriver: BrowserSessionDriver = {
        open: (_request, signal) => new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
        })
      };
      const pendingManager = new BrowserSessionManager(pendingDriver);
      const controller = new AbortController();
      const started = pendingManager.start(request("account-c"), controller.signal);
      controller.abort();
      expect((await started).phase).toBe("cancelled");
    } finally {
      vi.useRealTimers();
    }
  });
});
