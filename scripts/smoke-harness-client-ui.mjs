#!/usr/bin/env node
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv) {
  const result = {};
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    const value = argv[index + 1];
    if ((key === "--harness-root" || key === "--plugin") && value) {
      result[key === "--harness-root" ? "harnessRoot" : "plugin"] = path.resolve(value);
      index += 1;
    }
  }
  return result;
}

function requiredPath(candidate, label) {
  if (!candidate) throw new Error(`缺少 ${label}。`);
  return candidate;
}

const args = parseArgs(process.argv.slice(2));
const harnessRoot = requiredPath(args.harnessRoot, "--harness-root（本地 deepseek harness checkout）");
const pluginRoot = path.resolve(args.plugin ?? path.join(projectRoot, "integrations", "deepseek-harness"));
const vitestEntry = path.join(harnessRoot, "node_modules", "vitest", "vitest.mjs");
const scratchDirectory = path.join(projectRoot, ".cache", "harness-client-ui-smoke");
const testPath = path.join(scratchDirectory, "client-ui.smoke.test.mjs");
const configPath = path.join(scratchDirectory, "vitest.config.mjs");

mkdirSync(scratchDirectory, { recursive: true });
const tempDirectory = path.join(scratchDirectory, "tmp");
mkdirSync(tempDirectory, { recursive: true });
writeFileSync(configPath, `export default {
  root: ${JSON.stringify(projectRoot)},
  test: {
    include: [${JSON.stringify(path.relative(projectRoot, testPath).replaceAll("\\", "/"))}],
    environment: "node",
    globals: true,
    fileParallelism: false,
  },
};\n`);

writeFileSync(testPath, `import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { expect, test } from "vitest";

const harnessRoot = ${JSON.stringify(harnessRoot)};
const pluginRoot = ${JSON.stringify(pluginRoot)};
const requireHarness = createRequire(path.join(harnessRoot, "package.json"));
const requireClientRuntime = createRequire(path.join(harnessRoot, "packages", "test-support", "client-runtime", "package.json"));
const { JSDOM } = requireHarness("jsdom");
const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost" });
dom.window.document.documentElement.lang = "zh-CN";
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.HTMLElement = dom.window.HTMLElement;
globalThis.Node = dom.window.Node;
Object.defineProperty(globalThis, "navigator", { configurable: true, value: dom.window.navigator });
const React = requireClientRuntime("react");
const { render, fireEvent, screen, cleanup, waitFor, within } = requireClientRuntime("@testing-library/react");

function makePluginContext() {
  const dictionaries = new Map();
  const registrations = new Map();
  let snapshot = {
    status: "ready",
    value: { dataDirectory: "C:/ContentFerry/data", workspaceId: "local-default", contentSourceDirectory: "C:/Articles", contentSourceType: "vitepress" },
    revision: 4,
    writable: true,
  };
  const listeners = new Set();
  const mutate = async (...args) => makePluginContext.mutateHandler(...args);
  const scope = {
    getSnapshot: () => snapshot,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    mutate,
  };
  const useWorkspaceSettings = (selector) => selector(React.useSyncExternalStore(
    (listener) => scope.subscribe(listener), scope.getSnapshot, scope.getSnapshot,
  ));
  const credentials = { set: async (...args) => makePluginContext.credentialHandler(...args) };
  const workspaceCalls = [];
  const writingHandoffCalls = [];
  const channelReads = { fail: false };
  const workspaceRemote = {
    async execute(action, payloadJson) {
      const payload = JSON.parse(payloadJson);
      workspaceCalls.push({ action, payload });
      if (channelReads.fail && action.startsWith("list_cnblogs_")) return { ok: false, error: { message: "运行时读取渠道任务失败。" } };
      if (action === "preview_content_source") return { ok: true, value: JSON.stringify({ articleCount: 1, sitePageCount: 2, items: [{ relativePath: "posts/test.md", title: "测试文章" }], warnings: [] }) };
      if (action === "connect_content_source") return { ok: true, value: JSON.stringify({ connected: true, articleCount: 1, sitePageCount: 2 }) };
      if (action === "list_articles") return { ok: true, value: JSON.stringify({ items: [{ relativePath: "posts/test.md", title: "测试文章", archived: false }] }) };
      if (action === "list_projects") return { ok: true, value: JSON.stringify({ projects: [{ id: "project-1", topic: "测试项目" }] }) };
      if (action === "list_accounts") return { ok: true, value: JSON.stringify({ accounts: [
        { id: "account-1", platform: "cnblogs", displayName: "博客园测试账号", credentialsConfigured: true, cnblogsCategories: ["技术"] },
        { id: "account-csdn", platform: "csdn", displayName: "保留的 CSDN 账号", credentialsConfigured: true },
      ] }) };
      if (action === "list_cnblogs_drafts") return { ok: true, value: JSON.stringify({ drafts: [{ id: "draft-1", accountId: "account-1", title: "渠道稿测试", markdown: "# 渠道稿测试\\n\\n正文", status: "draft" }] }) };
      if (action === "list_cnblogs_publish_jobs") return { ok: true, value: JSON.stringify({ jobs: [{ id: "job-1", accountId: "account-1", title: "已提交任务", status: "needs_manual_reconciliation", errorMessage: "等待人工核对", receipt: { code: "pending" } }] }) };
      if (action === "read_article") return { ok: true, value: JSON.stringify({ relativePath: payload.path, title: "测试文章", markdown: "# 测试文章\\n\\n正文", version: "v1" }) };
      if (action === "create_article") return { ok: true, value: JSON.stringify({ relativePath: "posts/new-article.md", title: payload.title, markdown: payload.markdown, version: "v1" }) };
      if (action === "create_project") return { ok: true, value: JSON.stringify({ id: "project-new", topic: payload.topic }) };
      if (action === "get_project_context") return { ok: true, value: JSON.stringify({ summary: "测试上下文" }) };
      if (action === "get_project_brief") return { ok: true, value: JSON.stringify({ objective: "测试目标", audience: "测试读者", angle: "测试角度", sourceNotes: "用户备注" }) };
      if (action === "get_project_outline") return { ok: true, value: JSON.stringify({ markdown: "## 提纲" }) };
      if (action === "save_article") return { ok: false, error: { message: "文章在其他客户端或编辑器中发生了修改。请重新读取并合并后再保存。" } };
      return { ok: true, value: JSON.stringify({}) };
    },
  };
  const slots = {
    inject(_name, register) { register(); },
    register(options, component) { registrations.set(options.name, { options, component }); },
  };
  const locale = {
    register(namespace, dictionariesForLocale) { dictionaries.set(namespace, dictionariesForLocale); },
    bind(namespace) { return (key) => dictionaries.get(namespace)?.zh?.[key] ?? dictionaries.get(namespace)?.en?.[key] ?? key; },
  };
  const ctx = {
    effect(effect) { effect(); return () => undefined; },
    locale,
    configForms: { get: () => scope },
    remote: { credentials, $mount: async contribution => { makePluginContext.mountedContribution = contribution; return async () => undefined; }, contentferryWorkspace: workspaceRemote },
    uiWorkspace: { startSession: async (...args) => { writingHandoffCalls.push(args); return { sessionId: "session-1" }; } },
    slots,
  };
  return {
    ctx,
    registrations,
    mutate,
    credentials,
    workspaceCalls,
    writingHandoffCalls,
    channelReads,
    getMountedContribution: () => makePluginContext.mountedContribution,
    useWorkspaceSettings,
    publish(next) { snapshot = { ...snapshot, ...next }; for (const listener of [...listeners]) listener(); },
  };
}

test("installed Harness Client extension activates its settings slot and supports recovery", async () => {
  let clientPlugin;
  window.__ModuleLoader__ = {
    load({ factory }) {
      clientPlugin = factory((specifier) => {
        if (specifier !== "react") throw new Error("Unexpected Harness Client dependency: " + specifier);
        return React;
      });
    },
  };
  await import(pathToFileURL(path.join(pluginRoot, "client.js")).href + "?client-ui-smoke=" + Date.now());
  expect(clientPlugin).toBeDefined();
  expect(clientPlugin.inject).toContain("remote.credentials");
  expect(clientPlugin.inject).toContain("uiWorkspace");

  const fixture = makePluginContext();
  clientPlugin.apply(fixture.ctx);
  expect([...fixture.registrations.keys()]).toEqual(["plugins.bundle.config", "conversation.composer.dock"]);
  expect(fixture.getMountedContribution().descriptors[0]).toMatchObject({ namespace: "contentferryWorkspace", method: "execute", service: "contentferryWorkspaceRemote" });

  makePluginContext.mutateHandler = async (operations, revision) => {
    fixture.mutateCall = { operations, revision };
    return true;
  };
  makePluginContext.credentialHandler = async (reference, value) => {
    fixture.credentialCall = { reference, value };
    return { ok: true };
  };
  const entry = fixture.registrations.get("plugins.bundle.config");
  const props = {
    t: fixture.ctx.locale.bind("contentferry.plugin"),
    useWorkspaceSettings: fixture.useWorkspaceSettings,
    mutate: fixture.mutate,
    credentials: fixture.credentials,
    handoffWriting: prompt => fixture.ctx.uiWorkspace.startSession(undefined, { prompt }),
    workspace: async (action, payload = {}) => {
      const result = await fixture.ctx.remote.contentferryWorkspace.execute(action, JSON.stringify(payload));
      if (!result.ok) throw new Error(result.error.message);
      return JSON.parse(result.value);
    },
  };
  const view = render(React.createElement(entry.component, props));
  window.confirm = () => { throw new Error("The client UI must not use a blocking browser confirmation."); };
  expect(screen.getByText("文章工作区")).toBeTruthy();
  const articleRow = await screen.findByRole("button", { name: "测试文章" });
  await waitFor(() => expect(articleRow.disabled).toBe(false));
  fireEvent.click(articleRow);
  await waitFor(() => expect(screen.getByRole("textbox").value).toBe("# 测试文章\\n\\n正文"));
  fireEvent.click(screen.getByRole("button", { name: "保存文章" }));
  expect(await screen.findByText(/文章已被其他客户端或编辑器修改/u)).toBeTruthy();
  expect(screen.getByRole("button", { name: "重新读取" }).disabled).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "重新读取" }));
  await waitFor(() => expect(fixture.workspaceCalls.filter(call => call.action === "read_article")).toHaveLength(2));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "# 测试文章\\n\\n尚未保存的编辑" } });
  fireEvent.click(screen.getByRole("button", { name: "项目" }));
  fireEvent.click(await screen.findByRole("button", { name: "测试项目" }));
  fireEvent.click(await screen.findByRole("button", { name: "整理 Harness 写作上下文" }));
  await waitFor(() => expect(fixture.writingHandoffCalls).toHaveLength(1));
  expect(fixture.writingHandoffCalls[0][1].prompt).toContain("测试目标");
  expect(fixture.writingHandoffCalls[0][1].prompt).toContain("## 提纲");
  expect(fixture.writingHandoffCalls[0][1].prompt).toContain("尚未保存的编辑");
  expect(fixture.workspaceCalls.some(call => call.action === "save_article" && call.payload.expectedVersion === "v1")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "渠道与发布" }));
  fireEvent.change(screen.getByLabelText("发布账号"), { target: { value: "account-1" } });
  expect(await screen.findByText("此渠道尚未完成 Harness 与平台组合验收，写入和发布操作暂未开放。" )).toBeTruthy();
  expect(await screen.findByText("渠道稿测试")).toBeTruthy();
  expect(await screen.findByText("等待人工核对")).toBeTruthy();
  expect(screen.getByRole("button", { name: "为当前文章创建渠道稿" }).disabled).toBe(true);
  expect(screen.getByRole("button", { name: "审核渠道稿" }).disabled).toBe(true);
  expect(screen.getByText("查看渠道稿内容")).toBeTruthy();
  fixture.channelReads.fail = true;
  fireEvent.click(screen.getAllByRole("button", { name: "刷新" })[1]);
  expect(await screen.findByText("运行时读取渠道任务失败。" )).toBeTruthy();
  expect(screen.getByText("已提交任务")).toBeTruthy();
  expect(screen.getByRole("button", { name: "人工核对并校正任务" }).disabled).toBe(true);
  expect(screen.getByText("等待人工核对")).toBeTruthy();
  expect(screen.getAllByText(/博客园测试账号/u).length).toBeGreaterThan(1);
  fireEvent.change(screen.getByLabelText("发布账号"), { target: { value: "account-csdn" } });
  expect(await screen.findByText("暂无渠道稿。" )).toBeTruthy();
  expect(screen.queryByText("渠道稿测试")).toBeNull();
  await waitFor(() => expect(screen.getByRole("button", { name: "插件设置" }).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "插件设置" }));
  const field = (label) => screen.getByText(label).closest("label").querySelector("input, select");

  fireEvent.click(screen.getByRole("button", { name: "预览文章目录" }));
  expect(await screen.findByText("找到 1 篇文章和 2 个其它 Markdown 页面。" )).toBeTruthy();
  expect(screen.getByText("测试文章 · posts/test.md")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "确认并接入目录" }));
  const connectDialog = await screen.findByRole("alertdialog", { name: "确认并接入目录" });
  expect(fixture.workspaceCalls.some(call => call.action === "connect_content_source")).toBe(false);
  fireEvent.click(within(connectDialog).getByRole("button", { name: "取消" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "确认并接入目录" }));
  const confirmedConnectDialog = await screen.findByRole("alertdialog", { name: "确认并接入目录" });
  fireEvent.click(within(confirmedConnectDialog).getByRole("button", { name: "确认并接入目录" }));
  await waitFor(() => expect(fixture.workspaceCalls.some(call => call.action === "connect_content_source" && call.payload.confirmed === true)).toBe(true));
  expect(screen.getByText("文章工作区")).toBeTruthy();
  await waitFor(() => expect(screen.getByRole("button", { name: "插件设置" }).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "插件设置" }));

  fireEvent.change(field("运行时数据目录"), { target: { value: "C:/Isolated/contentferry" } });
  fireEvent.click(screen.getByRole("button", { name: "保存设置" }));
  expect(await screen.findByText("设置已保存。" )).toBeTruthy();
  expect(fixture.mutateCall.revision).toBe(4);
  expect(fixture.mutateCall.operations).toContainEqual({ op: "set", path: ["dataDirectory"], value: "C:/Isolated/contentferry" });

  fireEvent.change(field("文渡账号 ID"), { target: { value: "74f74898-a1c3-4ed0-ab71-782cbe14cc19" } });
  fireEvent.change(field("凭据类型"), { target: { value: "app_secret" } });
  fireEvent.change(field("凭据内容"), { target: { value: "secret-test-value" } });
  expect(field("凭据内容").getAttribute("type")).toBe("password");
  fireEvent.click(screen.getByRole("button", { name: "安全暂存待导入" }));
  expect(await screen.findByText("已安全暂存。请让智能体导入该账号凭据。" )).toBeTruthy();
  expect(fixture.credentialCall).toEqual({
    reference: "CONTENTFERRY_74F74898A1C34ED0AB71782CBE14CC19_APP_SECRET",
    value: "secret-test-value",
  });
  expect(field("凭据内容").value).toBe("");

  makePluginContext.mutateHandler = async () => false;
  fireEvent.click(screen.getByRole("button", { name: "保存设置" }));
  expect(await screen.findByText("无法保存设置，请检查当前 Harness 配置是否可写。" )).toBeTruthy();
  expect(screen.getByRole("button", { name: "保存设置" }).disabled).toBe(false);

  fixture.publish({ status: "ready", writable: false });
  expect(await screen.findByText("设置尚未就绪，或当前 profile 为只读。" )).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "文章工作区" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "新建文章" }).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "新建文章" }));
  const createDialog = screen.getByRole("dialog");
  fireEvent.change(createDialog.querySelector("input"), { target: { value: "Harness 验收文章" } });
  fireEvent.click(screen.getByRole("button", { name: "创建" }));
  await waitFor(() => expect(fixture.workspaceCalls.some(call => call.action === "create_article" && call.payload.title === "Harness 验收文章")).toBe(true));
  await waitFor(() => expect(fixture.workspaceCalls.some(call => call.action === "read_article" && call.payload.path === "posts/new-article.md")).toBe(true));
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "项目" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "新建项目" }).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "新建项目" }));
  const projectDialog = screen.getByRole("dialog");
  fireEvent.change(projectDialog.querySelector("input"), { target: { value: "Harness 验收项目" } });
  fireEvent.click(screen.getByRole("button", { name: "创建" }));
  await waitFor(() => expect(fixture.workspaceCalls.some(call => call.action === "create_project" && call.payload.topic === "Harness 验收项目")).toBe(true));
  expect(fixture.workspaceCalls.find(call => call.action === "create_project" && call.payload.topic === "Harness 验收项目").payload).toEqual({ topic: "Harness 验收项目" });
  await waitFor(() => expect(fixture.workspaceCalls.some(call => call.action === "get_project_context" && call.payload.projectId === "project-new")).toBe(true));

  view.unmount();
  cleanup();
});

`);

const child = spawn(process.execPath, [
  vitestEntry,
  "run",
  "--config",
  configPath,
  "--configLoader",
  "runner",
  testPath,
], {
  cwd: projectRoot,
  env: {
    ...process.env,
    DSH_HARNESS_ROOT: harnessRoot,
    TEMP: tempDirectory,
    TMP: tempDirectory,
  },
  stdio: "inherit",
});

child.on("error", (error) => {
  console.error(`无法启动 Harness Client UI 验收：${error.message}`);
  process.exitCode = 1;
});
child.on("exit", (code, signal) => {
  if (signal) {
    console.error(`Harness Client UI 验收被信号 ${signal} 终止。`);
    process.exitCode = 1;
  } else {
    process.exitCode = code ?? 1;
  }
});
