import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const harnessRoot = process.argv[2] ?? process.env.DEEPSEEK_HARNESS_ROOT;
if (!harnessRoot) {
  console.error("用法：node scripts/check-harness-compatibility.mjs <deepseek-harness 仓库目录>");
  process.exit(2);
}

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(harnessRoot, relativePath), "utf8"));
}

function requireCondition(condition, message) {
  if (!condition) throw new Error(message);
}

try {
  const contract = JSON.parse(fs.readFileSync(new URL("../src/main/runtime/fixtures/deepseek-harness-plugin-contract-v1.json", import.meta.url), "utf8"));
  const host = readJson("package.json");
  const tools = readJson("packages/core/tools/package.json");
  const clientUi = readJson("packages/client/ui-commands/package.json");
  const toolSource = fs.readFileSync(path.join(harnessRoot, "packages/core/tools/src/schema.ts"), "utf8");
  const registrySource = fs.readFileSync(path.join(harnessRoot, "packages/boot/plugin-market/src/tools.ts"), "utf8");

  requireCondition(typeof host.version === "string", "Harness 根 package.json 缺少版本号");
  requireCondition(contract.hostPlugin.moduleFormat === "esm" && contract.hostPlugin.entryExport === "apply", "ContentFerry 的 Host 插件契约夹具无效");
  requireCondition(tools.exports?.["."]?.default === "./lib/index.js", "Harness 工具包缺少可导入的 Host 主入口");
  requireCondition(/export function defineTool\s*</u.test(toolSource), "Harness 工具包未导出 defineTool 泛型工厂");
  requireCondition(/ctx\.tools\.register\(defineTool\(/u.test(registrySource), "Harness 内置插件未通过 ctx.tools.register 注册 defineTool 工具");
  requireCondition(clientUi.exports?.[contract.clientExtension.packageSubpath]?.default === "./lib/client.js", "Harness UI 插件未提供 ./client 子路径约定");
  requireCondition(clientUi.dsh?.client?.platform === contract.clientExtension.platform, "Harness UI 插件缺少 dsh.client web 平台元数据");

  console.log(`Harness 插件契约兼容检查通过：${host.version}`);
  console.log("已核对 Host 插件工具注册、defineTool API、Client 子路径及 dsh.client 元数据。");
} catch (error) {
  console.error(`Harness 插件契约兼容检查失败：${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
