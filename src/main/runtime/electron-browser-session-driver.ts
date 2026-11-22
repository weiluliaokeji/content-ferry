import { BrowserWindow, type BrowserWindowConstructorOptions } from "electron";
import type { BrowserSessionDriver, BrowserSessionRequest, BrowserSessionResource } from "./browser-session-manager";

export interface ElectronBrowserWindowPort {
  loadURL(url: string): Promise<void>;
  show(): void;
  close(): void;
  isDestroyed(): boolean;
}

export type ElectronBrowserWindowFactory = (options: BrowserWindowConstructorOptions) => ElectronBrowserWindowPort;

/** Electron host adapter. Every workspace/account pair receives its own persistent Chromium partition. */
export class ElectronBrowserSessionDriver implements BrowserSessionDriver {
  constructor(private readonly createWindow: ElectronBrowserWindowFactory = (options) => new BrowserWindow(options)) {}

  async open(
    request: BrowserSessionRequest & { partitionKey: string },
    signal: AbortSignal
  ): Promise<BrowserSessionResource> {
    if (signal.aborted) throw signal.reason;
    const window = this.createWindow({
      width: 1180,
      height: 820,
      show: false,
      autoHideMenuBar: true,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        partition: `persist:${request.partitionKey}`
      }
    });
    let abortListener: (() => void) | undefined;
    try {
      await Promise.race([
        window.loadURL(request.url),
        new Promise<never>((_resolve, reject) => {
          abortListener = () => reject(signal.reason ?? new Error("Browser session cancelled"));
          signal.addEventListener("abort", abortListener, { once: true });
        })
      ]);
      if (signal.aborted) throw signal.reason;
    } catch (error) {
      if (!window.isDestroyed()) window.close();
      throw error;
    } finally {
      if (abortListener) signal.removeEventListener("abort", abortListener);
    }
    let closed = false;
    return {
      async show() {
        if (!closed && !window.isDestroyed()) window.show();
      },
      async close() {
        if (closed) return;
        closed = true;
        if (!window.isDestroyed()) window.close();
      }
    };
  }
}

export function createElectronBrowserSessionDriver(): ElectronBrowserSessionDriver {
  return new ElectronBrowserSessionDriver();
}
