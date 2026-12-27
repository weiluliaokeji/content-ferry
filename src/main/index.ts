import path from "node:path";
import fs from "node:fs";
import { execFile, spawn } from "node:child_process";
import { app, dialog, ipcMain, Menu, net, Notification, safeStorage, shell, type OpenDialogOptions } from "electron";
import { connectToDiscoveredRuntime, type RuntimeClient } from "./runtime/start-runtime";
import { isAllowedRendererRuntimeRequest } from "./runtime/renderer-runtime-route-policy";
import type { DatabaseUpgradePreview } from "./db/database";
import { migrateLegacyCredentials } from "./runtime/electron-credential-migration";
import { ElectronCredentialVault } from "./security/credential-vault";
import { ChromiumLegacyCredentialDecryptor } from "./security/chromium-legacy-credential-decryptor";
import { WindowsDpapiCredentialVault, WindowsDpapiExecutor } from "./security/windows-dpapi-credential-vault";
import { getDataDirectory } from "./config/paths";
import { readBuildInfo } from "./config/build-info";
import { dailyLogFilePath } from "./logging/daily-log-stream";
import {
  detectCodexBinary,
  inspectCodexStatus,
  loadAppSettings,
  markCodexBinaryMissing,
  markCodexLoginRequired,
  markCodexReady,
  markFirstRunCompleted,
  resolveAgentWorkspaceDir,
  resolveDataDir,
  saveAppSettings
} from "./config/first-run";
import type { AppSettings as AppSettingsContract } from "../shared/contracts";
import { state } from "./automation/state";
import { delay } from "./automation/delay";
import { createMainWindow, isTrustedRendererUrl, shutdownAndExit, WindowClosedDuringLoad } from "./automation/windows";
import { getOrCreateZhuqueWindow, runZhuqueDetection } from "./automation/zhuque-detection";
import { getOrCreateContentAnyWindow, runContentAnyDetection } from "./automation/content-any-detection";
import { driveCsdnBrowserPublish, logCsdnBrowserAssist } from "./automation/csdn-automation";
import { driveWechatBackendToDrafts, getOrCreateWechatBackendWindow, logWechatBrowserAssist } from "./automation/wechat-automation";
import { readCnblogsPersonalOptions } from "./automation/cnblogs-options-automation";
import { disposeMermaidRenderer, renderMermaidToDataUrl } from "./mermaid/mermaid-render";
import { configureCsdnDiagnosticsPath } from "./csdn/csdn-diagnostics";

function launchCodexOAuthWindow(binaryPath: string): Promise<number> {
  const escapedBinary = binaryPath.replace(/'/g, "''");
  const loginScript = [
    "$Host.UI.RawUI.WindowTitle = '文渡 - OpenAI Codex 登录'",
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
    `$codexBinary = '${escapedBinary}'`,
    "Write-Host '文渡正在启动 OpenAI Codex OAuth 设备授权。' -ForegroundColor Cyan",
    "Write-Host '请按照下方提示打开网页并输入设备码；授权完成后回到文渡点击“重新检测”。'",
    "Write-Host ''",
    "& $codexBinary login --device-auth",
    "Write-Host ''",
    "if ($LASTEXITCODE -eq 0) { Write-Host 'OAuth 授权完成，可以返回文渡。' -ForegroundColor Green } else { Write-Host 'OAuth 授权未完成，请检查上方错误。' -ForegroundColor Red }",
    "Read-Host '按 Enter 关闭此窗口'"
  ].join("\r\n");
  const encodedLoginScript = Buffer.from(loginScript, "utf16le").toString("base64");
  const launcherScript = [
    `$process = Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoLogo', '-NoProfile', '-EncodedCommand', '${encodedLoginScript}') -PassThru`,
    "$process.Id"
  ].join("\r\n");

  return new Promise((resolve, reject) => {
    execFile(
      "powershell.exe",
      ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", launcherScript],
      { windowsHide: true, timeout: 15_000 },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(`无法创建 Codex OAuth 授权窗口：${stderr.trim() || error.message}`));
          return;
        }
        const processId = Number.parseInt(stdout.trim(), 10);
        if (!Number.isFinite(processId) || processId <= 0) {
          reject(new Error("Windows 未返回 OAuth 授权窗口的进程 ID。"));
          return;
        }
        resolve(processId);
      }
    );
  });
}


async function registerAppSettingsIpcHandlers(): Promise<void> {
  ipcMain.handle("app:get-version", async () => app.isPackaged ? readBuildInfo(app.getAppPath(), app.getVersion()).buildId : app.getVersion());
  ipcMain.handle("app:notify-attention", async (event, input: unknown) => {
    if (!state.mainWindow || state.mainWindow.isDestroyed() || event.sender !== state.mainWindow.webContents) return false;
    if (typeof input !== "object" || input === null) return false;
    const { title, body } = input as { title?: unknown; body?: unknown };
    if (typeof title !== "string" || typeof body !== "string" || !title.trim() || !body.trim()) return false;
    const safeTitle = title.trim().slice(0, 80);
    const safeBody = body.trim().slice(0, 240);
    try { shell.beep(); } catch { /* Keep the Windows notification even if the system beep is unavailable. */ }
    if (Notification.isSupported()) {
      try {
        const notification = new Notification({ title: safeTitle, body: safeBody, silent: true, icon: path.join(app.getAppPath(), "assets", "wendu-icon.png") });
        notification.on("click", () => {
          if (!state.mainWindow || state.mainWindow.isDestroyed()) return;
          if (state.mainWindow.isMinimized()) state.mainWindow.restore();
          state.mainWindow.show();
          state.mainWindow.focus();
        });
        notification.show();
      } catch (error) {
        state.runtimeInfoLogger?.({ error: error instanceof Error ? error.message : String(error) }, "显示阿文待处理系统通知失败");
      }
    }
    return true;
  });
  ipcMain.handle("app:get-settings", async () => loadAppSettings());
  ipcMain.handle("app:update-settings", async (_event, patch: unknown) => {
    if (typeof patch !== "object" || patch === null) {
      throw new Error("设置更新参数无效。");
    }
    const nextPatch = { ...(patch as Partial<AppSettingsContract>) };
    if (nextPatch.agentWorkspaceDir !== undefined) {
      const resolved = resolveAgentWorkspaceDir(nextPatch.agentWorkspaceDir);
      if (!resolved.ok) throw new Error(resolved.reason ?? "阿文工作区不可用。");
      nextPatch.agentWorkspaceDir = resolved.path;
    }
    return saveAppSettings(nextPatch);
  });
  ipcMain.handle("app:choose-data-dir", async () => {
    const result = state.mainWindow
      ? await dialog.showOpenDialog(state.mainWindow, {
          title: "选择文渡的内容数据目录",
          properties: ["openDirectory", "createDirectory"]
        })
      : await dialog.showOpenDialog({
          title: "选择文渡的内容数据目录",
          properties: ["openDirectory", "createDirectory"]
        });
    if (result.canceled) return undefined;
    const chosen = result.filePaths[0];
    const resolved = resolveDataDir(chosen);
    if (!resolved.ok) {
      throw new Error(resolved.reason ?? "无法使用所选目录。");
    }
    return resolved.path;
  });
  ipcMain.handle("app:set-data-dir", async (_event, target: unknown) => {
    if (typeof target !== "string" || target.trim().length === 0) {
      throw new Error("数据目录路径无效。");
    }
    const resolved = resolveDataDir(target);
    if (!resolved.ok) {
      throw new Error(resolved.reason ?? "无法使用所选目录。");
    }
    return saveAppSettings({ dataDir: resolved.path });
  });
  ipcMain.handle("app:choose-agent-workspace-dir", async () => {
    const result = state.mainWindow
      ? await dialog.showOpenDialog(state.mainWindow, {
          title: "选择阿文专属工作区",
          properties: ["openDirectory", "createDirectory"]
        })
      : await dialog.showOpenDialog({
          title: "选择阿文专属工作区",
          properties: ["openDirectory", "createDirectory"]
        });
    if (result.canceled) return undefined;
    const resolved = resolveAgentWorkspaceDir(result.filePaths[0]);
    if (!resolved.ok) throw new Error(resolved.reason ?? "无法使用所选工作区。");
    return resolved.path;
  });
  ipcMain.handle("app:detect-codex", async () => {
    const status = await inspectCodexStatus();
    if (status.ok && status.binaryPath && status.authenticated) {
      markCodexReady(status.binaryPath);
    } else if (status.ok && status.binaryPath) {
      markCodexLoginRequired();
    } else {
      markCodexBinaryMissing();
    }
    return status;
  });
  ipcMain.handle("app:open-codex-login", async () => {
    const status = detectCodexBinary();
    if (!status.ok || !status.binaryPath) {
      markCodexBinaryMissing();
      return { ok: false, message: status.reason ?? "codex 二进制缺失" };
    }
    markCodexLoginRequired();
    const processId = await launchCodexOAuthWindow(status.binaryPath);
    return {
      ok: true,
      message: `已启动 OpenAI Codex OAuth 设备授权窗口（进程 ${processId}）。请按窗口提示完成授权，然后点击“重新检测”。`
    };
  });
  ipcMain.handle("app:complete-first-run", async (_event, target: unknown) => {
    if (typeof target !== "string" || target.trim().length === 0) {
      throw new Error("数据目录路径无效。");
    }
    const settings = markFirstRunCompleted(target);
    await ensureRuntimeBootstrapped(true);
    return settings;
  });
  ipcMain.handle("app:relaunch", async () => {
    app.relaunch();
    await shutdownAndExit();
  });
}

async function bootstrap(): Promise<void> {
  Menu.setApplicationMenu(null);
  await registerAppSettingsIpcHandlers();
  const settings = loadAppSettings();
  if (!settings.firstRunCompleted) {
    // The first-run wizard uses only preload IPC and must be visible before
    // the local content service exists. Hiding this window made a clean
    // portable install appear briefly and then leave the user with no UI.
    await createMainWindow();
    return;
  }
  await ensureRuntimeBootstrapped(false);
}

function ensureRuntimeBootstrapped(reuseExistingWindow: boolean): Promise<void> {
  if (!state.runtimeBootstrapPromise) {
    state.runtimeBootstrapPromise = fullBootstrap(reuseExistingWindow).catch((error: unknown) => {
      state.runtimeBootstrapPromise = undefined;
      throw error;
    });
  }
  return state.runtimeBootstrapPromise;
}

async function startOrConnectSharedRuntime(dataDirectory: string): Promise<RuntimeClient> {
  const request = {
    client: { id: "contentferry-electron", kind: "electron" as const, version: app.getVersion(), protocol: { minimum: 1, maximum: 1 } },
    workspaceId: "local-default"
  };
  const connect = () => connectToDiscoveredRuntime(dataDirectory, request);
  try {
    const existing = await connect();
    if (existing) return existing;
  } catch {
    // A descriptor can be published while its listener is still becoming ready.
  }

  const entryPath = path.join(app.getAppPath(), "dist", "main", "main", "runtime", "standalone-runtime-process.js");
  if (!fs.existsSync(entryPath)) throw new Error(`缺少共享运行时启动文件：${entryPath}`);
  const databaseUpgrade = await inspectSharedRuntimeDatabaseUpgrade(entryPath, dataDirectory).catch(async (error: unknown) => {
    // Another client may have acquired the owner lock and still be publishing its descriptor.
    const retryDeadline = Date.now() + 5_000;
    while (Date.now() < retryDeadline) {
      try {
        const connected = await connect();
        if (connected) return { connected } as const;
      } catch {
        // Keep retrying while the existing runtime completes its startup handshake.
      }
      await delay(250);
    }
    throw error;
  });
  if ("connected" in databaseUpgrade) return databaseUpgrade.connected;
  if (databaseUpgrade.unsupportedFutureSchema) {
    throw new Error(`现有文渡数据库版本 v${databaseUpgrade.currentSchemaVersion} 高于此程序支持的 v${databaseUpgrade.targetSchemaVersion}。文渡未修改该数据库，请使用匹配版本或从备份恢复。`);
  }
  let allowSchemaUpgrade = false;
  if (databaseUpgrade.requiresUpgrade) {
    const { response } = await dialog.showMessageBox({
      type: "question",
      title: "确认升级文渡内部数据",
      message: `检测到内部数据库需要从 schema v${databaseUpgrade.currentSchemaVersion} 升级到 v${databaseUpgrade.targetSchemaVersion}。`,
      detail: "继续后，文渡会先创建包含 WAL 已提交内容的一致性数据库备份，再执行结构迁移并校验数据。迁移完成前运行时不会开放业务服务；如果选择暂缓，原数据库保持不变，本次启动停止。需要回退时先关闭文渡，再按用户指南从该备份恢复。",
      buttons: ["备份并升级", "暂缓"],
      defaultId: 0,
      cancelId: 1,
      noLink: true
    });
    if (response !== 0) throw new Error("你选择暂缓升级；原有内部数据未改动，文渡尚未启动。下次启动仍可重新确认。");
    allowSchemaUpgrade = true;
  }
  const development = !app.isPackaged && Boolean(process.env.CONTENTFERRY_DEV_SERVER_URL);
  const processLogPath = path.join(dataDirectory, "logs", "runtime-process.log");
  fs.mkdirSync(path.dirname(processLogPath), { recursive: true });
  const logFd = fs.openSync(processLogPath, "a");
  try {
    const child = spawn(process.execPath, [entryPath], {
      cwd: app.isPackaged ? process.resourcesPath : app.getAppPath(),
      detached: true,
      windowsHide: true,
      stdio: development ? ["ignore", logFd, logFd, "ipc"] : ["ignore", logFd, logFd],
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: "1",
        CONTENTFERRY_RUNTIME_DATA_DIRECTORY: dataDirectory,
        CONTENTFERRY_RUNTIME_SETTINGS_PATH: path.join(app.getPath("userData"), "app-settings.json"),
        CONTENTFERRY_ENABLE_LEGACY_API: "1",
        CONTENTFERRY_DEV_RUNTIME: development ? "1" : "0",
        CONTENTFERRY_ALLOW_SCHEMA_UPGRADE: allowSchemaUpgrade ? "1" : "0",
        CONTENTFERRY_RUNTIME_PORT: "0",
        CONTENTFERRY_RUNTIME_VERSION: app.getVersion()
      }
    });
    child.once("error", (error) => {
      state.runtimeInfoLogger?.({ error: error.message }, "启动文渡共享运行时进程失败");
    });
    if (development) {
      // Only this launch owns the pipe. Never stop a discovered Harness service.
      // Electron may not emit "close" after explicit IPC disconnection.
      // "exit" observes OS process termination regardless of the pipe state.
      const exited = new Promise<void>((resolve) => {
        child.once("exit", () => resolve());
        child.once("error", () => { if (!child.pid) resolve(); });
      });
      state.runtimeShutdown = async () => {
        if (child.connected) child.disconnect();
        const timer = setTimeout(() => {
          console.warn("开发运行时未在 15 秒内关闭，终止本次启动的子进程。");
          child.kill();
        }, 15_000);
        try { await exited; } finally { clearTimeout(timer); }
      };
    } else {
      child.unref();
    }
  } finally {
    fs.closeSync(logFd);
  }

  const deadline = Date.now() + 30_000;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      const client = await connect();
      if (client) return client;
    } catch (error) {
      lastError = error;
    }
    await delay(250);
  }
  throw new Error(`共享运行时未能在 30 秒内启动。日志：${processLogPath}${lastError instanceof Error ? `；最近错误：${lastError.message}` : ""}`);
}

function inspectSharedRuntimeDatabaseUpgrade(entryPath: string, dataDirectory: string): Promise<DatabaseUpgradePreview> {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [entryPath, "--inspect-database-upgrade"], {
      cwd: app.isPackaged ? process.resourcesPath : app.getAppPath(),
      windowsHide: true,
      maxBuffer: 16 * 1024,
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: "1",
        CONTENTFERRY_RUNTIME_DATA_DIRECTORY: dataDirectory
      }
    }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(stderr.trim() || `无法检查内部数据库迁移状态：${error.message}`));
        return;
      }
      try {
        const parsed: unknown = JSON.parse(stdout.trim());
        if (typeof parsed !== "object" || parsed === null || !("requiresUpgrade" in parsed) || !("unsupportedFutureSchema" in parsed)) {
          throw new Error("数据库迁移预览结果格式无效。");
        }
        resolve(parsed as DatabaseUpgradePreview);
      } catch (parseError) {
        reject(parseError instanceof Error ? parseError : new Error("无法解析数据库迁移预览结果。"));
      }
    });
  });
}

async function fullBootstrap(reuseExistingWindow: boolean): Promise<void> {
  const appSettings: AppSettingsContract = loadAppSettings();
  // The data directory is sourced from app-settings.json once the wizard
  // has run; before that we still rely on getDataDirectory() which respects
  // CONTENTFERRY_DATA_DIR for development overrides.
  const dataDirectory = appSettings.dataDir && appSettings.dataDir.length > 0
    ? appSettings.dataDir
    : getDataDirectory();
  const logDirectory = path.join(dataDirectory, "logs");
  fs.mkdirSync(logDirectory, { recursive: true });
  configureCsdnDiagnosticsPath(path.join(app.getPath("userData"), "csdn-assist-diagnostics.log"));
  const logFilePath = dailyLogFilePath(logDirectory);
  const runtimeClient = await startOrConnectSharedRuntime(dataDirectory);
  state.runtimeClient = runtimeClient;
  ipcMain.removeHandler("contentferry:runtime-request");
  ipcMain.handle("contentferry:runtime-request", async (event, input: unknown) => {
    const senderFrame = event.senderFrame;
    if (!state.mainWindow || state.mainWindow.isDestroyed() || event.sender !== state.mainWindow.webContents ||
        !senderFrame || senderFrame !== event.sender.mainFrame || !isTrustedRendererUrl(senderFrame.url) ||
        senderFrame.url !== state.mainWindow.webContents.getURL()) {
      throw new Error("当前窗口无权访问文渡运行时。");
    }
    if (typeof input !== "object" || input === null) throw new Error("运行时请求参数无效。");
    const { method, route, body } = input as { method?: unknown; route?: unknown; body?: unknown };
    if ((method !== "GET" && method !== "POST" && method !== "PUT" && method !== "DELETE") || typeof route !== "string" || route.length > 2200) {
      throw new Error("运行时请求参数无效。");
    }
    if (!isAllowedRendererRuntimeRequest(method, route)) throw new Error("此运行时操作尚未开放给文渡界面。");
    if (body !== undefined && Buffer.byteLength(JSON.stringify(body), "utf8") > 2_100_000) throw new Error("运行时请求内容过大。");
    return runtimeClient.request(method, route, body);
  });
  state.runtimeInfoLogger = (details, message) => console.info(message, details);
  const legacyCredentialDecryptor = new ChromiumLegacyCredentialDecryptor(
    path.join(app.getPath("userData"), "Local State"),
    new WindowsDpapiExecutor()
  );
  const credentialMigrationOutcome = await migrateLegacyCredentials(
    runtimeClient,
    new ElectronCredentialVault(safeStorage, legacyCredentialDecryptor.decrypt.bind(legacyCredentialDecryptor)),
    new WindowsDpapiCredentialVault(),
    async (credentialCount) => {
    const { response } = await dialog.showMessageBox({
      type: "question",
      title: "确认迁移旧账号凭据",
      message: `检测到 ${credentialCount} 项使用旧版 Electron 加密的账号或应用凭据。`,
      detail: "文渡会先备份内部数据库，再由本机运行时将凭据重新保护为当前 Windows 用户的 DPAPI 密文。明文只在迁移过程中短暂存在于文渡内存中，不会写入文件或发送给模型。选择“暂缓”会保留原凭据，但依赖这些凭据的后台发布和研究任务会继续暂停；你可以在下次启动时再次确认。",
      buttons: ["备份并迁移", "暂缓"],
      defaultId: 0,
      cancelId: 1,
      noLink: true
    });
    return response === 0;
    },
    (error, message) => state.runtimeInfoLogger?.({ error: error instanceof Error ? error.message : "unknown" }, message)
  );
  const stopOwnedRuntime = state.runtimeShutdown;
  state.runtimeShutdown = async () => {
    if (state.runtimeClient === runtimeClient) state.runtimeClient = undefined;
    state.runtimeInfoLogger = undefined;
    await stopOwnedRuntime?.();
  };

  ipcMain.handle("contentferry:select-directory", async () => {
    const options: OpenDialogOptions = {
      title: "选择 VitePress 的 docs 文章库文件夹",
      properties: ["openDirectory", "createDirectory"]
    };
    const result = state.mainWindow ? await dialog.showOpenDialog(state.mainWindow, options) : await dialog.showOpenDialog(options);
    return result.canceled ? undefined : result.filePaths[0];
  });
  ipcMain.handle("contentferry:select-image", async () => {
    const result = state.mainWindow ? await dialog.showOpenDialog(state.mainWindow, {
      title: "选择文章封面",
      properties: ["openFile"],
      filters: [{ name: "图片", extensions: ["jpg", "jpeg", "png", "gif", "webp"] }]
    }) : await dialog.showOpenDialog({
      title: "选择文章封面",
      properties: ["openFile"],
      filters: [{ name: "图片", extensions: ["jpg", "jpeg", "png", "gif", "webp"] }]
    });
    if (result.canceled || !result.filePaths[0]) return undefined;
    const filePath = result.filePaths[0];
    const bytes = fs.readFileSync(filePath);
    if (bytes.length > 15 * 1024 * 1024) throw new Error("封面图片必须小于 15 MB。");
    const extension = path.extname(filePath).toLowerCase();
    const mimeType = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".gif": "image/gif", ".webp": "image/webp" }[extension];
    if (!mimeType) throw new Error("不支持这种图片格式。");
    return { fileName: path.basename(filePath), mimeType, base64: bytes.toString("base64") };
  });
  ipcMain.handle("contentferry:open-zhuque", async () => {
    const window = await getOrCreateZhuqueWindow();
    window.show();
    window.focus();
  });
  ipcMain.handle("contentferry:open-wechat-backend", async (_event, target?: { accountId?: unknown; title?: unknown; declareOriginal?: unknown; enableReward?: unknown; isAiGenerated?: unknown; collectionName?: unknown }) => {
    const requestedTitle = typeof target?.title === "string" ? target.title.trim() : "";
    if (requestedTitle) {
      const accountId = typeof target?.accountId === "string" ? target.accountId.trim() : "";
      state.wechatBackendTarget = {
        accountId: /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(accountId) ? accountId : "",
        title: requestedTitle.slice(0, 200),
        declareOriginal: target?.declareOriginal === true,
        enableReward: target?.enableReward === true,
        isAiGenerated: target?.isAiGenerated === true,
        collectionName: typeof target?.collectionName === "string" ? target.collectionName.trim().slice(0, 80) : ""
      };
      logWechatBrowserAssist("requested", {
        title: state.wechatBackendTarget.title,
        accountId: state.wechatBackendTarget.accountId || undefined,
        declareOriginal: state.wechatBackendTarget.declareOriginal,
        enableReward: state.wechatBackendTarget.enableReward,
        isAiGenerated: state.wechatBackendTarget.isAiGenerated,
        hasCollection: Boolean(state.wechatBackendTarget.collectionName)
      });
    } else {
      state.wechatBackendTarget = undefined;
    }
    const existingWindow = state.wechatBackendWindow && !state.wechatBackendWindow.isDestroyed()
      ? state.wechatBackendWindow
      : undefined;
    if (existingWindow) {
      await existingWindow.webContents.executeJavaScript("sessionStorage.removeItem('contentferry-wechat-draft-target'); window.__contentFerryWechatDraftTarget = undefined;", true);
    }
    // Set the target before the first navigation finishes. Otherwise the
    // did-finish-load driver starts without a target and the first visible
    // backend page can spend a full render cycle doing nothing.
    const window = await getOrCreateWechatBackendWindow();
    window.show();
    window.focus();
    await driveWechatBackendToDrafts(window, state.wechatBackendTarget);
  });
  ipcMain.handle("contentferry:open-csdn-publisher", async (_event, jobId?: unknown) => {
    if (typeof jobId !== "string" || !/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(jobId)) throw new Error("缺少有效的 CSDN 发布任务标识。");
    logCsdnBrowserAssist("requested", { jobId });
    await driveCsdnBrowserPublish(jobId);
  });
  ipcMain.handle("contentferry:read-cnblogs-personal-options", async (_event, accountId?: unknown) => {
    const options = await readCnblogsPersonalOptions();
    // 读取成功后按账号持久化，弹窗再次打开时直接复用，无需重复抓取。
    if (typeof accountId === "string" && /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(accountId)) {
      try {
        const response = await net.fetch(`http://127.0.0.1:4317/api/media-accounts/${accountId}/cnblogs-options`, {
          method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(options)
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
      } catch (error) {
        state.runtimeInfoLogger?.({ accountId, error: error instanceof Error ? error.message : String(error) }, "保存博客园个人分类/Tag 失败");
      }
    }
    return options;
  });
  ipcMain.handle("contentferry:render-mermaid", async (_event, source?: unknown) => {
    if (typeof source !== "string") return { ok: false, error: "缺少 mermaid 源码。" };
    // 编辑器一边打字一边请求，语法不完整是常态，所以这里返回结构化的失败
    // 而不是抛错——调用方据此显示源码，而不是弹错误。
    return renderMermaidToDataUrl(source);
  });
  ipcMain.handle("contentferry:read-fiftyone-cto-categories", async (_event, accountId?: unknown) => {
    if (typeof accountId !== "string" || !/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(accountId)) throw new Error("缺少有效的 51CTO 账号标识。");
    throw new Error("51CTO 分类抓取尚未迁移到共享运行时，请暂时在文渡桌面端的 51CTO 发布设置中重试。");
  });
  ipcMain.handle("contentferry:open-contentany", async () => {
    const window = await getOrCreateContentAnyWindow();
    window.show();
    window.focus();
  });
  ipcMain.handle("contentferry:open-user-guide", async () => {
    const userGuidePath = app.isPackaged
      ? path.join(process.resourcesPath, "docs", "USER-GUIDE.md")
      : path.join(app.getAppPath(), "docs", "USER-GUIDE.md");
    if (!fs.existsSync(userGuidePath)) throw new Error("安装包中缺少完整使用说明。");
    const error = await shell.openPath(userGuidePath);
    if (error) throw new Error(`无法打开完整使用说明：${error}`);
  });
  ipcMain.handle("contentferry:show-log-file", async (_event, requestedDate: unknown) => {
    const date = typeof requestedDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate) ? new Date(`${requestedDate}T12:00:00`) : new Date();
    const selectedLogFilePath = dailyLogFilePath(logDirectory, date);
    if (fs.existsSync(selectedLogFilePath)) {
      shell.showItemInFolder(selectedLogFilePath);
      return;
    }
    await shell.openPath(logDirectory);
  });
  ipcMain.handle("contentferry:run-zhuque", async (_event, markdown: unknown) => {
    if (typeof markdown !== "string" || markdown.length === 0 || markdown.length > 100_000) {
      throw new Error("待检测正文为空或过长。");
    }
    return runZhuqueDetection(markdown);
  });
  ipcMain.handle("contentferry:run-contentany", async (_event, markdown: unknown) => {
    if (typeof markdown !== "string" || markdown.length === 0 || markdown.length > 100_000) {
      throw new Error("待检测正文为空或过长。");
    }
    return runContentAnyDetection(markdown);
  });

  if (!reuseExistingWindow || !state.mainWindow || state.mainWindow.isDestroyed()) {
    await createMainWindow();
  }
  if ((credentialMigrationOutcome.failedCredentials.length > 0 || credentialMigrationOutcome.retryRequired || credentialMigrationOutcome.deferred) && state.mainWindow && !state.mainWindow.isDestroyed()) {
    const affectedAccounts = [...new Set(credentialMigrationOutcome.failedCredentials.flatMap(({ accountReferences }) => accountReferences.map(({ accountId, kind }) => `${accountId}（${kind}）`)))];
    const migrationFailed = credentialMigrationOutcome.retryRequired;
    await dialog.showMessageBox(state.mainWindow, {
      type: "warning",
      title: credentialMigrationOutcome.deferred ? "凭据迁移已暂缓" : migrationFailed ? "凭据迁移尚未完成" : "部分账号需要重新连接",
      message: migrationFailed
        ? "文渡已正常启动，但暂时无法确认所有旧凭据均已完成安全迁移。文章和其他账号数据未受影响。"
        : credentialMigrationOutcome.deferred
          ? "文渡已正常启动，旧凭据仍保持原样；依赖这些凭据的后台任务暂不恢复。"
        : "有部分旧账号凭据无法安全迁移，其他文章和账号数据未受影响。",
      detail: migrationFailed
        ? `${affectedAccounts.length ? `涉及凭据：${affectedAccounts.join("、")}。` : ""}迁移失败时原凭据会保留；请重启文渡重试。若仍失败，再打开账号管理或相应设置重新连接账号。`
        : credentialMigrationOutcome.deferred
          ? "请在下次启动文渡时选择“备份并迁移”。若不再使用旧账号，也可以在账号管理中明确重新连接。"
        : `${affectedAccounts.length ? `受影响凭据：${affectedAccounts.join("、")}` : "部分应用级凭据"}\n请打开账号管理或相应设置，明确重新连接这些账号。原凭据保持不变。`,
      buttons: ["知道了"],
      noLink: true
    });
  }

}

app.whenReady().then(async () => {
  if (process.platform === "win32") app.setAppUserModelId("com.contentferry.app");
  await bootstrap();
  // The packaged boot verifier opts in to this marker so it can distinguish a
  // healthy startup from an error dialog that leaves the Electron process alive.
  const bootProbeFile = process.env.CONTENTFERRY_BOOT_PROBE_FILE;
  if (bootProbeFile) {
    const markerPath = path.resolve(bootProbeFile);
    const userDataPath = path.resolve(app.getPath("userData"));
    const relativeMarkerPath = path.relative(userDataPath, markerPath);
    if (relativeMarkerPath && !relativeMarkerPath.startsWith(`..${path.sep}`) && relativeMarkerPath !== ".." && !path.isAbsolute(relativeMarkerPath)) {
      fs.writeFileSync(markerPath, "ready", { flag: "wx" });
    }
  }
}).catch((error: unknown) => {
  // Closing during loadURL/loadFile cancels navigation. A synchronous error
  // dialog here would block the pending runtime shutdown and child exit event.
  if (error instanceof WindowClosedDuringLoad || state.shutdownPromise) return state.shutdownPromise;
  console.error("ContentFerry failed to start", error);
  // 打包环境没有控制台，启动失败过去只表现为「窗口白闪一下就没」，用户无从排查。
  // 这里显式弹窗把原因交给用户再退出，避免同类问题再次变成"起来不来"的黑盒。
  dialog.showErrorBox(
    "文渡启动失败",
    `文渡没能完成启动：${error instanceof Error ? error.message : String(error)}\n\n` +
      "请把此提示截图反馈给开发者；日志位于内容数据目录（「设置 → 数据目录」所示路径）下的 logs 文件夹。"
  );
  void shutdownAndExit(1);
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") void shutdownAndExit();
});

app.on("before-quit", (event) => {
  // 关闭前销毁共享的 mermaid 渲染窗口，避免隐藏窗口泄漏。
  disposeMermaidRenderer();
  if (!state.shutdownPromise && state.runtimeShutdown) {
    event.preventDefault();
    void shutdownAndExit();
  }
});
