import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire, registerHooks } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

assert.ok(
  process.versions.electron === undefined || process.env.CONTENTFERRY_SMOKE_ELECTRON_HOST === "1",
  "Harness Host smoke must run in Node, or opt in to the desktop Host's Electron Node ABI",
);

const [harnessRootArg, installedPluginRootArg, sourcePluginRootArg] = process.argv.slice(2);
if (!harnessRootArg || !installedPluginRootArg || !sourcePluginRootArg) {
  throw new Error("用法：node scripts/smoke-harness-tool-runtime.mjs <DeepSeek Harness checkout> <profile 中已安装的插件目录> <ContentFerry 插件源码目录>");
}

const harnessRoot = path.resolve(harnessRootArg);
const installedPluginRoot = path.resolve(installedPluginRootArg);
const sourcePluginRoot = path.resolve(sourcePluginRootArg);
const harnessRequire = createRequire(path.join(harnessRoot, "packages", "core", "tools", "package.json"));
const harnessAppRequire = createRequire(path.join(harnessRoot, "apps", "cli", "package.json"));
const importHarnessPackage = async (name) => {
  let resolved;
  try {
    resolved = harnessRequire.resolve(name);
  } catch {
    resolved = harnessAppRequire.resolve(name);
  }
  return import(pathToFileURL(resolved).href);
};
const importHarnessFile = (relativePath) => import(pathToFileURL(path.join(harnessRoot, relativePath)).href);
const smokeParent = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".cache", "harness-tool-runtime-smoke");
let ctx;
let runtime;
let root;
let dataDirectory;
let contentSourceDirectory;

async function invoke(action, args = {}) {
  const result = await ctx.tools.execute({
    signal: new AbortController().signal,
    callId: `contentferry-smoke-${Math.random().toString(16).slice(2)}`,
    name: "contentferry",
    arguments: { action, ...args },
  });
  if (result.isError) {
    const detail = result.content.map((block) => block.type === "text" ? block.text : "").join("\n");
    const logPath = path.join(dataDirectory, "runtime-process.log");
    const runtimeLog = fs.existsSync(logPath) ? fs.readFileSync(logPath, "utf8").slice(-4000) : "";
    return { error: [detail, runtimeLog].filter(Boolean).join("\n") };
  }
  assert.equal(typeof result.value, "string", `${action} must return a structured JSON value`);
  return JSON.parse(result.value);
}

function toolCallResponse(ToolCallId, callId, name, args) {
  const argumentsJson = JSON.stringify(args)
  return [
    { type: "block-start", index: 0, blockType: "tool-call" },
    { type: "tool-call-delta", index: 0, id: ToolCallId(callId), name, argumentsDelta: argumentsJson },
    { type: "block-end", index: 0, block: { type: "tool-call", id: ToolCallId(callId), name, arguments: argumentsJson } },
    { type: "usage", usage: { inputTokens: 10, outputTokens: 5 } },
    { type: "finish", reason: { kind: "tool-calls" } },
  ]
}

function textResponse(text) {
  return [
    { type: "block-start", index: 0, blockType: "text" },
    { type: "text-delta", index: 0, text },
    { type: "block-end", index: 0, block: { type: "text", text } },
    { type: "usage", usage: { inputTokens: 10, outputTokens: text.length } },
    { type: "finish", reason: { kind: "stop" } },
  ]
}

class ScriptedHarnessAdapter {
  constructor(LlmAdapter, script) {
    this.adapter = new (class extends LlmAdapter {
      async resolveModel(provider, model) {
        return { provider, id: model, name: model }
      }

      async *stream(options) {
        this.requests.push(options)
        const response = this.script.shift()
        if (!response) throw new Error("Harness smoke adapter ran out of scripted responses")
        for (const chunk of response) {
          if (options.signal?.aborted) throw new Error("Harness smoke agent was aborted")
          yield chunk
        }
      }
    })()
    this.adapter.requests = []
    this.adapter.script = script
  }
}

try {
  fs.mkdirSync(smokeParent, { recursive: true });
  root = fs.mkdtempSync(path.join(smokeParent, "run-"));
  dataDirectory = path.join(root, "data");
  contentSourceDirectory = path.join(root, "articles");
  fs.mkdirSync(contentSourceDirectory, { recursive: true });

  const installedManifest = JSON.parse(fs.readFileSync(path.join(installedPluginRoot, "package.json"), "utf8"));
  const sourceManifest = JSON.parse(fs.readFileSync(path.join(sourcePluginRoot, "package.json"), "utf8"));
  assert.equal(installedManifest.name, sourceManifest.name, "the installed plugin name must match the built source package");
  assert.equal(installedManifest.version, sourceManifest.version, "the installed plugin version must match the built source package");
  for (const relativePath of ["index.js", "client.js", "runtime-lib/main/runtime/start-runtime.js", "runtime-lib/main/runtime/runtime-routes.js"]) {
    assert.equal(
      fs.readFileSync(path.join(installedPluginRoot, relativePath), "utf8"),
      fs.readFileSync(path.join(sourcePluginRoot, relativePath), "utf8"),
      `the installed tarball must contain the current ${relativePath}`,
    );
  }

  const pluginEntry = pathToFileURL(path.join(installedPluginRoot, "index.js")).href;
  const pluginEntryPaths = new Set([installedPluginRoot, sourcePluginRoot]
    .map((pluginRoot) => path.resolve(pluginRoot, "index.js").toLowerCase()));
  const loadedRequire = createRequire(path.join(installedPluginRoot, "package.json"));
  const runtimeApi = loadedRequire(path.join(installedPluginRoot, "runtime-lib", "main", "runtime", "start-runtime.js"));
  const { startContentFerryRuntime } = runtimeApi;
  const hostPackageEntries = new Map([
    ["@deepseek-ai/dsh-tools", path.join(harnessRoot, "packages", "core", "tools", "lib", "index.js")],
    ["@deepseek-ai/dsh-typert-protocol", path.join(harnessRoot, "packages", "typert", "protocol", "lib", "index.js")],
    ["@deepseek-ai/schemastery", path.join(harnessRoot, "vendor", "schemastery", "lib", "index.mjs")],
  ]);
  registerHooks({
    resolve(specifier, context, nextResolve) {
      const parentPath = context.parentURL?.startsWith("file:")
        ? path.resolve(fileURLToPath(context.parentURL)).toLowerCase()
        : undefined;
      const target = parentPath && pluginEntryPaths.has(parentPath) ? hostPackageEntries.get(specifier) : undefined;
      if (target) return { url: pathToFileURL(target).href, shortCircuit: true };
      return nextResolve(specifier, context);
    },
  });

  const config = {
    dataDirectory: { get: () => dataDirectory },
    workspaceId: { get: () => "local-default" },
    contentSourceDirectory: { get: () => contentSourceDirectory },
    contentSourceType: { get: () => "plain" },
  };
  const [
    { Context }, { default: ToolRuntime }, { default: SystemPrompt }, { default: LlmRuntime },
    { default: SessionStore, SessionId }, { createUserMessage, ToolCallId, LlmAdapter },
    { default: SessionProjectionRegistry }, { default: AgentRegistry }, { default: AgentLoop },
    { default: TypertRegistry }, plugin
  ] = await Promise.all([
    importHarnessPackage("@deepseek-ai/cordis"),
    importHarnessPackage("@deepseek-ai/dsh-tools"),
    importHarnessPackage("@deepseek-ai/dsh-system-prompt"),
    importHarnessPackage("@deepseek-ai/dsh-llm"),
    importHarnessPackage("@deepseek-ai/dsh-session"),
    importHarnessPackage("@deepseek-ai/dsh-llm"),
    importHarnessPackage("@deepseek-ai/dsh-session-projection"),
    importHarnessPackage("@deepseek-ai/dsh-agent"),
    importHarnessPackage("@deepseek-ai/dsh-agent-loop"),
    importHarnessFile(path.join("packages", "typert", "registry", "lib", "index.js")),
    import(pluginEntry),
  ]);
  runtime = await startContentFerryRuntime({
    dataDirectory,
    runtimeVersion: "0.4.0-harness-tool-smoke",
    port: 0,
  });
  const discovered = await runtimeApi.connectToDiscoveredRuntime(dataDirectory, {
    client: { id: "contentferry-deepseek-harness-plugin", kind: "deepseek-harness-plugin", version: "0.1.0", protocol: { minimum: 1, maximum: 1 } },
    workspaceId: "local-default",
  });
  assert.ok(discovered, "the installed plugin runtime client must discover and authenticate to the runtime");
  const electronClient = await runtimeApi.connectToDiscoveredRuntime(dataDirectory, {
    client: { id: "contentferry-electron-smoke", kind: "electron", version: "0.4.0-smoke", protocol: { minimum: 1, maximum: 1 } },
    workspaceId: "local-default",
  });
  assert.ok(electronClient, "the Electron runtime client must discover and authenticate to the same runtime");
  assert.equal(electronClient.handshake.runtimeInstanceId, discovered.handshake.runtimeInstanceId);
  ctx = new Context();
  await ctx.plugin(TypertRegistry);
  await ctx.plugin(LlmRuntime);
  await ctx.plugin(SessionStore);
  await ctx.plugin(SessionProjectionRegistry);
  await ctx.plugin(SystemPrompt);
  await ctx.plugin(ToolRuntime);
  await ctx.plugin(AgentRegistry);
  await ctx.plugin(AgentLoop, { agents: [] });
  const scriptedAdapter = new ScriptedHarnessAdapter(LlmAdapter, [
    toolCallResponse(ToolCallId, "project-context", "contentferry", { action: "get_project_context", projectId: "pending" }),
    toolCallResponse(ToolCallId, "native-write", "contentferry", { action: "create_article", title: "Harness Native Agent Smoke", markdown: "# Harness Native Agent Smoke\\n\\nCreated by the Harness native agent loop." }),
    textResponse("已结合项目上下文创建并保存文章。"),
  ]);
  ctx.llm.registerAdapter(["contentferry-harness-smoke"], scriptedAdapter.adapter);
  ctx.provide("settings", { configure: () => undefined });
  await ctx.plugin((hostContext) => plugin.apply(hostContext, config));

  const tool = ctx.tools.schemas().find((schema) => schema.name === "contentferry");
  assert.ok(tool, "the installed plugin must register its ContentFerry tool in Harness ToolRuntime");
  const workspaceDescriptor = ctx.typert.local.get("contentferryWorkspace/execute");
  assert.equal(workspaceDescriptor?.namespace, "contentferryWorkspace", "the Host must register the Client workspace Remote descriptor");
  const workspaceRemote = ctx.get("contentferryWorkspaceRemote");
  await assert.rejects(workspaceRemote.execute("import_account_credential", "{}", new AbortController().signal), /不能从文渡文章工作区调用/u);
  await assert.rejects(workspaceRemote.execute("list_articles", "{\"credentialValue\":\"secret\"}", new AbortController().signal), /不允许传入字段/u);
  assert.ok(ctx.systemPrompt, "Harness SystemPrompt service must be active");
  const assembledPrompt = await ctx.systemPrompt.assemble();
  assert.ok(assembledPrompt.tools.some((schema) => schema.name === "contentferry"), "Harness native agent prompt assembly must expose the ContentFerry tool");

  const status = await invoke("status");
  assert.equal(status.status, "ok", `the Host-registered plugin tool must connect to its local runtime (${JSON.stringify(status)})`);
  assert.equal(status.compatibility.compatible, true);
  const csdnAccount = await invoke("create_account", { platform: "csdn", displayName: "首期不支持的 CSDN 账号" });
  assert.equal(typeof csdnAccount.error, "string", "Harness must reject CSDN account creation in the first release");
  const researchHistory = await invoke("list_research_history", { projectId: "00000000-0000-4000-8000-000000000000" });
  assert.equal(typeof researchHistory.error, "string", "Harness must not expose research workflow actions in the first release");

  const preview = await invoke("preview_content_source");
  assert.equal(preview.rootPath, undefined, "content-source preview must not disclose an absolute local path");
  const connected = await invoke("connect_content_source", { confirmed: true });
  assert.equal(connected.connected, true);
  const workspaceArticlesJson = await workspaceRemote.execute("list_articles", "{}", new AbortController().signal);
  assert.ok(JSON.parse(workspaceArticlesJson).items, "the authorized Client workspace Remote must return the connected article source");

  const created = await invoke("create_article", {
    title: "Harness ToolRuntime Smoke",
    markdown: "# Harness ToolRuntime Smoke\n\nFirst draft.",
  });
  const original = await invoke("read_article", { path: created.relativePath });
  assert.equal(original.markdown, "# Harness ToolRuntime Smoke\n\nFirst draft.\n");
  const project = await invoke("create_project", { topic: "Harness shared project", path: created.relativePath });
  assert.equal(project.topic, "Harness shared project");
  await invoke("save_project_brief", {
    projectId: project.id,
    topic: project.topic,
    objective: "Share project writing context across clients.",
    sourceNotes: "User-provided notes remain unverified.",
  });
  scriptedAdapter.adapter.script[0] = toolCallResponse(ToolCallId, "project-context", "contentferry", {
    action: "get_project_context", projectId: project.id,
  });
  const projectContext = await invoke("get_project_context", { projectId: project.id });
  assert.equal(Object.hasOwn(projectContext, "research"), false, "Harness writing context must not expose research workflow state");
  assert.match(projectContext.brief.sourceNotes, /remain unverified/u);
  const nativeAgent = await ctx.agentLoop.create(SessionId("contentferry-harness-agent-smoke"), {
    provider: "contentferry-harness-smoke",
    model: "contentferry-harness-smoke",
  });
  nativeAgent.followup(createUserMessage({
    content: [{ type: "text", text: "请基于当前项目上下文写一篇文章，并保存到文渡文章库。" }],
    source: { kind: "user" },
  }));
  await nativeAgent.whenIdle();
  assert.equal(scriptedAdapter.adapter.requests.length, 3, "Harness native orchestration must execute context, write, and final response steps");
  assert.ok(scriptedAdapter.adapter.requests[0].tools.some((toolSchema) => toolSchema.name === "contentferry"));
  const nativeArticle = await invoke("read_article", { path: "Harness Native Agent Smoke/index.md" });
  assert.match(nativeArticle.markdown, /Created by the Harness native agent loop/u, "Harness native agent output must be saved in the Markdown source");
  await invoke("save_project_outline", {
    projectId: project.id,
    outlineMarkdown: "# Shared outline\n\n- Harness draft",
  });
  const electronOutline = await electronClient.request("GET", `/api/runtime/v1/projects/${project.id}/outline`);
  assert.match(JSON.stringify(electronOutline), /Shared outline/u, "Electron must read the Harness-authored project outline");
  const electronBrief = await electronClient.request("GET", `/api/runtime/v1/projects/${project.id}/brief`);
  assert.equal(electronBrief.objective, "Share project writing context across clients.", "Electron must read the Harness-authored project brief");
  const electronProjects = await electronClient.request("GET", "/api/runtime/v1/projects");
  assert.ok(electronProjects.projects.some((item) => item.id === project.id), "Electron must list the Harness-authored project");

  const edited = await invoke("save_article", {
    path: created.relativePath,
    markdown: "# Harness ToolRuntime Smoke\n\nEdited draft.",
    expectedVersion: original.version,
  });
  assert.equal(edited.markdown, "# Harness ToolRuntime Smoke\n\nEdited draft.\n");

  const conflict = await invoke("save_article", {
    path: created.relativePath,
    markdown: "# Must Not Overwrite",
    expectedVersion: original.version,
  });
  assert.match(conflict.error ?? "", /版本|修改|冲突/u, "stale article writes must be surfaced through the Host tool result");
  const recovered = await invoke("read_article", { path: created.relativePath });
  const resaved = await invoke("save_article", {
    path: created.relativePath,
    markdown: "# Harness ToolRuntime Smoke\n\nRecovered after reread.",
    expectedVersion: recovered.version,
  });
  assert.match(resaved.markdown, /Recovered after reread/u);

  const electronArticle = await electronClient.request("GET", `/api/runtime/v1/article?path=${encodeURIComponent(created.relativePath)}`);
  assert.match(electronArticle.markdown, /Recovered after reread/u, "Electron must read the Harness-authored article from the shared source");
  const electronEdit = await electronClient.request("PUT", "/api/runtime/v1/article", {
    path: created.relativePath,
    markdown: "# Harness ToolRuntime Smoke\n\nEdited by Electron client.",
    expectedVersion: electronArticle.version,
  });
  const harnessReadAfterElectronEdit = await invoke("read_article", { path: created.relativePath });
  assert.match(electronEdit.markdown, /Edited by Electron client/u);
  assert.match(harnessReadAfterElectronEdit.markdown, /Edited by Electron client/u, "Harness must read the Electron client's committed article update");

  const account = await invoke("create_account", {
    platform: "cnblogs",
    displayName: "Harness ToolRuntime Smoke Account",
  });
  assert.equal(account.displayName, "Harness ToolRuntime Smoke Account");
  assert.equal(account.credentialsConfigured, false, "smoke account must not contain credentials");
  await invoke("update_account_platform_options", {
    accountId: account.id,
    platformOptions: { categories: ["测试分类"], tags: ["Harness"] },
  });
  await electronClient.request("PUT", `/api/runtime/v1/accounts/${account.id}/platform-options`, {
    categories: ["Electron 分类"], tags: ["shared"]
  });
  const accountsAfterElectronUpdate = await invoke("list_accounts");
  const sharedAccount = accountsAfterElectronUpdate.accounts.find((candidate) => candidate.id === account.id);
  assert.deepEqual(sharedAccount.cnblogsCategories, ["Electron 分类"]);
  assert.deepEqual(sharedAccount.cnblogsTags, ["shared"]);

  const channelDraft = await invoke("create_cnblogs_draft", {
    accountId: account.id,
    path: created.relativePath,
  });
  const approvedDraft = await invoke("approve_cnblogs_draft", {
    draftId: channelDraft.id,
    confirmed: true,
  });
  assert.equal(approvedDraft.status, "approved");
  const createdPublishJob = await invoke("create_cnblogs_publish_job", {
    draftId: channelDraft.id,
    confirmed: true,
    categories: [],
    tags: [],
  });
  const publishJobId = createdPublishJob.job.id;
  let harnessJob = createdPublishJob.job;
  const publishDeadline = Date.now() + 5_000;
  while (harnessJob.status !== "needs_credentials" && Date.now() < publishDeadline) {
    await delay(50);
    harnessJob = (await invoke("get_cnblogs_publish_job", { jobId: publishJobId })).job;
  }
  assert.equal(harnessJob.status, "needs_credentials", "missing test credentials must stop before any platform request");
  const electronPublishJob = await electronClient.request("GET", `/api/runtime/v1/publishing/cnblogs/jobs/${publishJobId}`);
  assert.equal(electronPublishJob.job.status, harnessJob.status, "Electron must observe the Harness-created publish task status");
  assert.equal(electronPublishJob.job.lifecycleStatus, harnessJob.lifecycleStatus, "both clients must see the same recoverable lifecycle state");

  await runtime.close();
  runtime = undefined;
  const unavailableWrite = await invoke("update_account_platform_options", {
    accountId: account.id,
    platformOptions: { categories: ["不得重放"], tags: ["uncertain"] },
  });
  assert.ok(unavailableWrite.error, "an unavailable runtime must surface the failed write instead of retrying it automatically");
  runtime = await startContentFerryRuntime({
    dataDirectory,
    runtimeVersion: "0.4.0-harness-tool-smoke-restarted",
    port: 0,
  });
  const recoveredStatus = await invoke("status");
  assert.equal(recoveredStatus.status, "ok", "the next user operation must reconnect to a restarted runtime");
  const accountsAfterRecovery = await invoke("list_accounts");
  const recoveredAccount = accountsAfterRecovery.accounts.find((candidate) => candidate.id === account.id);
  assert.deepEqual(recoveredAccount.cnblogsCategories, ["Electron 分类"], "the failed write must not be replayed after reconnecting");

  console.log("Harness 原生 AgentLoop 通过注册的 ContentFerry 工具读取项目上下文并创建 Markdown 文章；Harness Host ToolRuntime 与 Electron 客户端共享文章、项目上下文、账号选项及博客园待配置凭据任务状态，研究流程入口隐藏，版本冲突恢复和不重放失败写入的运行时重连通过。");
} finally {
  try {
    await ctx?.fiber.dispose();
  } finally {
    try {
      await runtime?.close();
    } finally {
      if (root) fs.rmSync(root, { recursive: true, force: true });
    }
  }
}
