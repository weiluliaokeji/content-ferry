import { describe, expect, it, vi } from "vitest";
import { ElectronBrowserSessionDriver, type ElectronBrowserWindowPort } from "./electron-browser-session-driver";

describe("ElectronBrowserSessionDriver", () => {
  it("creates a hidden, isolated Chromium window and exposes only user control and close", async () => {
    let options: Record<string, unknown> | undefined;
    const window: ElectronBrowserWindowPort = {
      loadURL: vi.fn(async () => undefined),
      show: vi.fn(),
      close: vi.fn(),
      isDestroyed: () => false
    };
    const driver = new ElectronBrowserSessionDriver((value) => {
      options = value as unknown as Record<string, unknown>;
      return window;
    });
    const resource = await driver.open({
      workspaceId: "workspace-a", accountId: "account-a", platform: "csdn", action: "login",
      url: "https://www.csdn.net/", partitionKey: "contentferry-account-partition"
    }, new AbortController().signal);

    expect(options?.show).toBe(false);
    expect(options?.webPreferences).toMatchObject({
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      partition: "persist:contentferry-account-partition"
    });
    await resource.show();
    await resource.close();
    await resource.close();
    expect(window.show).toHaveBeenCalledOnce();
    expect(window.close).toHaveBeenCalledOnce();
  });

  it("closes the window when startup is cancelled", async () => {
    let releaseLoad: (() => void) | undefined;
    const window: ElectronBrowserWindowPort = {
      loadURL: () => new Promise((resolve) => { releaseLoad = resolve; }),
      show: vi.fn(),
      close: vi.fn(),
      isDestroyed: () => false
    };
    const driver = new ElectronBrowserSessionDriver(() => window);
    const controller = new AbortController();
    const opening = driver.open({
      workspaceId: "workspace-a", accountId: "account-a", platform: "csdn", action: "login",
      url: "https://www.csdn.net/", partitionKey: "contentferry-account-partition"
    }, controller.signal);
    controller.abort();
    await expect(opening).rejects.toBeDefined();
    expect(window.close).toHaveBeenCalledOnce();
    releaseLoad?.();
  });
});
