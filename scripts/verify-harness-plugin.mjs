import fs from 'node:fs';
import { builtinModules } from 'node:module';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pluginRoot = path.join(root, 'integrations', 'deepseek-harness');
const runtimeRoot = path.join(pluginRoot, 'runtime-lib');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function walk(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(target) : [target];
  });
}

try {
  const manifest = JSON.parse(fs.readFileSync(path.join(pluginRoot, 'package.json'), 'utf8'));
  const runtimeManifest = JSON.parse(fs.readFileSync(path.join(runtimeRoot, 'package.json'), 'utf8'));
  const requiredFiles = [
    'index.js',
    'client.js',
    'cordis.patch.yml',
    'locale/en.json',
    'locale/zh.json',
    'icon.png',
    'runtime-lib/package.json',
    'runtime-lib/main/runtime/start-runtime.js',
  ];
  for (const relativePath of requiredFiles) {
    assert(fs.existsSync(path.join(pluginRoot, relativePath)), `插件缺少构建文件：${relativePath}`);
  }
  assert(manifest.type === 'module', 'Host 插件必须使用 ESM。');
  assert(runtimeManifest.type === 'commonjs', 'TypeScript 运行时产物必须在独立 CommonJS 包作用域中加载。');
  assert(manifest.exports?.['.'] === './index.js', 'Host 插件主入口导出不正确。');
  assert(manifest.exports?.['./client'] === './client.js', 'Client 插件入口导出不正确。');
  assert(manifest.dsh?.bundle?.patch === './cordis.patch.yml', '缺少 Harness bundle patch 声明。');
  assert(manifest.dsh?.client?.platform === 'web', 'Client 扩展平台声明不正确。');
  assert(manifest.peerDependencies?.['@deepseek-ai/dsh-tools'], '缺少 Harness 工具 API peer dependency。');
  assert(manifest.peerDependencies?.['@deepseek-ai/dsh-settings'], '缺少 Harness 设置服务 peer dependency。');
  const hostSource = fs.readFileSync(path.join(pluginRoot, 'index.js'), 'utf8');
  const clientSource = fs.readFileSync(path.join(pluginRoot, 'client.js'), 'utf8');
  assert(hostSource.includes("'preview_content_source'") && hostSource.includes("'connect_content_source'"), '插件必须提供文章目录预览与接入工具。');
  assert(hostSource.includes('candidatePreviewed') && hostSource.includes('args.confirmed !== true'), '文章目录接入必须先预览并要求用户确认。');
  assert(hostSource.includes('.volatile()') && clientSource.includes("configForms.get('contentferry')"), '工作区设置必须通过 Harness 设置页编辑并支持运行时配置更新。');
  assert(clientSource.includes("'plugins.bundle.config'") && clientSource.includes('WorkspaceSettings'), '插件必须在 Harness 插件详情页注册工作区设置表单。');
  assert(hostSource.includes("'check_compatibility'") && hostSource.includes('verifyRuntimeCompatibility'), '插件必须提供运行时协议/schema 兼容性检查和可见提示。');
  assert(hostSource.includes('The first release does not provide research task execution or research-source management'), 'Harness 插件必须明确说明首期不提供研究工作流。');
  assert(!hostSource.includes("'list_research_history'") && !hostSource.includes("'review_research_source'") && !hostSource.includes("'add_specified_sources'"), 'Harness 工具不得暴露首期未迁移的研究任务或资料管理操作。');
  assert(hostSource.includes('const { research: _research, ...context }'), 'Harness 项目写作上下文不得返回研究资料。');
  assert(hostSource.includes('if (error instanceof RuntimeCompatibilityError) throw error'), '插件启动时不得吞掉不兼容错误并退化成通用连接失败。');
  assert(hostSource.includes('void runtimePromise.catch(() => undefined)'), '后台启动错误必须可由工具读取，同时避免未处理 Promise rejection。');
  assert(hostSource.includes("'import_account_credential'") && hostSource.includes('provider.resolve(credentialRef)') && hostSource.includes('provider.unset(credentialRef)'), '账号凭据必须通过 Harness 凭据保险库临时转存，并在运行时成功后清理。');
  assert(hostSource.includes("'delete_account'") && hostSource.includes("args.confirmed !== true"), '删除媒体账号必须要求用户明确确认。');
  for (const action of ['list_cnblogs_drafts', 'create_cnblogs_draft', 'edit_cnblogs_draft', 'approve_cnblogs_draft', 'create_cnblogs_publish_job', 'list_cnblogs_publish_jobs', 'get_cnblogs_publish_job', 'confirm_cnblogs_publish', 'record_cnblogs_receipt', 'correct_cnblogs_publish_status']) {
    assert(hostSource.includes(`'${action}'`), `Harness 插件缺少博客园发布操作：${action}`);
  }
  assert(hostSource.includes("case 'confirm_cnblogs_publish'") && hostSource.includes('公开文章前必须向用户展示这份已审核渠道稿、目标账号和任务状态') && hostSource.includes("{ confirmed: true }"), '博客园公开提交必须由具体任务的明确用户确认触发。');
  assert(hostSource.includes("case 'record_cnblogs_receipt'") && hostSource.includes("case 'correct_cnblogs_publish_status'") && hostSource.includes('平台操作结果尚未核实'), '博客园发布回执、人工校正与不确定状态恢复语义必须可用。');
  for (const action of ['list_juejin_drafts', 'create_juejin_draft', 'edit_juejin_draft', 'approve_juejin_draft', 'create_juejin_publish_job', 'list_juejin_publish_jobs', 'get_juejin_publish_job', 'confirm_juejin_publish', 'record_juejin_receipt', 'correct_juejin_publish_status']) {
    assert(hostSource.includes(`'${action}'`), `Harness 插件缺少掘金发布操作：${action}`);
  }
  assert(hostSource.includes("generationMode: 'source'") && hostSource.includes("args.confirmed !== true") && hostSource.includes("case 'confirm_juejin_publish'"), '掘金渠道稿必须使用保存的 Markdown，平台草稿和公开动作必须分别取得确认。');
  for (const action of ['create_wechat_draft', 'list_wechat_publish_jobs', 'get_wechat_publish_job', 'open_wechat_manual_publish', 'confirm_wechat_publish', 'correct_wechat_publish_status']) {
    assert(hostSource.includes(`'${action}'`), `Harness 插件缺少微信公众号发布操作：${action}`);
  }
  assert(hostSource.includes("case 'open_wechat_manual_publish'") && hostSource.includes('openWechatManualPublish(client, args.jobId, openWechatBackend, exec.signal)'), 'Harness 必须支持从已确认草稿进入微信后台人工发布。');
  assert(hostSource.includes("case 'confirm_wechat_publish'") && hostSource.includes('用户明确选择微信 API 提交路线') && hostSource.includes("mode: 'publish'"), '微信公众号 API 公开提交必须是用户明确选择并确认的可选操作。');
  for (const action of ['list_51cto_drafts', 'create_51cto_draft', 'edit_51cto_draft', 'approve_51cto_draft', 'create_51cto_publish_job', 'list_51cto_publish_jobs', 'get_51cto_publish_job', 'retry_51cto_publish', 'correct_51cto_publish_status']) {
    assert(hostSource.includes(`'${action}'`), `Harness 插件缺少 51CTO 发布操作：${action}`);
  }
  assert(hostSource.includes('51CTO 创建任务会立即调用单次发布接口') && hostSource.includes('必须在平台核实文章尚未发布'), '51CTO 单次提交和安全重试必须展示其副作用并要求确认。');
  assert(clientSource.includes('credentials.set(ref, credentialValue)') && clientSource.includes("type: 'password'"), '凭据录入必须使用密码控件并写入 Harness 凭据服务。');
  const toolParameters = /parameters:\s*\{([\s\S]*?)\n\s*\},\n\s*output:/u.exec(hostSource)?.[1] ?? '';
  assert(toolParameters.length > 0 && !/\bsecret\s*:/u.test(toolParameters) && !/credentialValue\s*:/u.test(toolParameters), '模型工具参数不得包含账号凭据值。');

  const runtimeFiles = walk(runtimeRoot).filter((file) => file.endsWith('.js'));
  assert(runtimeFiles.length > 0, '共享运行时没有编译产物。');
  const builtins = new Set(builtinModules.flatMap((name) => [name, `node:${name}`]));
  const declaredDependencies = new Set(Object.keys(manifest.dependencies ?? {}));
  for (const file of runtimeFiles) {
    const source = fs.readFileSync(file, 'utf8');
    assert(!/\b(?:require\s*\(|from\s*)['"]electron(?:\/[^'"]*)?['"]/u.test(source), `共享运行时包含 Electron 依赖：${path.relative(pluginRoot, file)}`);
    assert(!/\b(?:require\s*\(|from\s*)['"]@deepseek-ai\//u.test(source), `共享运行时耦合 Harness API：${path.relative(pluginRoot, file)}`);
    for (const [, specifier] of source.matchAll(/require\(['"]([^'"]+)['"]\)/gu)) {
      if (specifier.startsWith('.') || builtins.has(specifier)) continue;
      const dependencyName = specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0];
      assert(declaredDependencies.has(dependencyName), `共享运行时依赖未声明：${dependencyName}（${path.relative(pluginRoot, file)}）`);
    }
  }

  console.log(`DeepSeek Harness 插件构建检查通过：扫描了 ${runtimeFiles.length} 个共享运行时模块。`);
} catch (error) {
  console.error(`DeepSeek Harness 插件构建检查失败：${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
