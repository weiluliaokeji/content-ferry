import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile, spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import z from '@deepseek-ai/schemastery'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { bindTypertRemote } from '@deepseek-ai/dsh-typert-protocol'
import { openWechatBackend } from './external-browser.js'
import { openWechatManualPublish } from './wechat-manual-publishing.js'

const require = createRequire(import.meta.url)
const { connectToDiscoveredRuntime, RuntimeConnectionError } = require('./runtime-lib/main/runtime/start-runtime.js')
const PLUGIN_ID = 'contentferry-deepseek-harness'
const PLUGIN_VERSION = '0.1.0'
const RUNTIME_VERSION = '0.4.0'
const RUNTIME_PROTOCOL_MINIMUM = 1
const RUNTIME_PROTOCOL_MAXIMUM = 1
const RUNTIME_SCHEMA_MINIMUM = 0
const RUNTIME_SCHEMA_MAXIMUM = 14
const PLUGIN_DIRECTORY = path.dirname(fileURLToPath(import.meta.url))
const WORKSPACE_REMOTE_NAMESPACE = 'contentferryWorkspace'
const WORKSPACE_REMOTE_SERVICE = 'contentferryWorkspaceRemote'
const WORKSPACE_REMOTE_ACTIONS = new Set([
  'preview_content_source', 'connect_content_source',
  'list_accounts', 'list_articles', 'list_projects', 'get_project_context', 'get_project_brief',
  'save_project_brief', 'get_project_outline', 'save_project_outline', 'create_article', 'read_article',
  'create_project', 'save_article', 'archive_article',
  'list_cnblogs_drafts', 'create_cnblogs_draft', 'edit_cnblogs_draft', 'approve_cnblogs_draft',
  'create_cnblogs_publish_job', 'list_cnblogs_publish_jobs', 'get_cnblogs_publish_job',
  'confirm_cnblogs_publish', 'correct_cnblogs_publish_status',
  'list_juejin_drafts', 'create_juejin_draft', 'edit_juejin_draft', 'approve_juejin_draft',
  'create_juejin_publish_job', 'list_juejin_publish_jobs', 'get_juejin_publish_job',
  'confirm_juejin_publish', 'correct_juejin_publish_status',
  'create_wechat_draft', 'list_wechat_publish_jobs', 'get_wechat_publish_job',
  'open_wechat_manual_publish', 'confirm_wechat_publish', 'correct_wechat_publish_status',
  'list_51cto_drafts', 'create_51cto_draft', 'edit_51cto_draft', 'approve_51cto_draft',
  'create_51cto_publish_job', 'list_51cto_publish_jobs', 'get_51cto_publish_job',
  'retry_51cto_publish', 'correct_51cto_publish_status',
])
const WORKSPACE_REMOTE_FIELDS = new Set([
  'accountId', 'articleId', 'path', 'markdown', 'title', 'expectedVersion', 'archived', 'projectId',
  'targetAccountId', 'topic', 'objective', 'audience', 'angle', 'sourceNotes', 'draftDepthPreference',
  'outlineMarkdown', 'saveAsDraft', 'draftId', 'jobId', 'categories', 'tags', 'categoryId', 'tagIds',
  'remoteUrl', 'remoteContentId', 'publicationState', 'correctionStatus', 'wechatCorrectionStatus',
  'wechatDraftMediaId', 'author', 'digest', 'thumbMediaId', 'coverSource', 'needOpenComment',
  'onlyFansCanComment', 'declareOriginal', 'enableReward', 'isAiGenerated', 'collectionName', 'pid',
  'cateId', 'blogType', 'reason', 'confirmed',
])

function workspaceRemoteDescriptor() {
  // Harness Gateway expects TypertSchema.parse(); Schemastery schemas are callable validators.
  const stringCodec = (typeSymbol, schema) => ({
    mode: 'strict',
    typeSymbol,
    create: () => ({ parse: (value) => schema(value) }),
  })
  const actionCodec = stringCodec(`${PLUGIN_ID}#WorkspaceAction`, z.string().min(1).max(80))
  const payloadCodec = stringCodec(`${PLUGIN_ID}#WorkspacePayload`, z.string().max(1_000_000))
  const resultCodec = stringCodec(`${PLUGIN_ID}#WorkspaceResult`, z.string())
  return {
    id: `${PLUGIN_ID}#${WORKSPACE_REMOTE_NAMESPACE}/execute`,
    service: WORKSPACE_REMOTE_SERVICE,
    namespace: WORKSPACE_REMOTE_NAMESPACE,
    method: 'execute',
    invocation: { kind: 'direct' },
    parameters: [
      { name: 'action', wire: 'action', source: 'json', codec: actionCodec },
      { name: 'payloadJson', wire: 'payloadJson', source: 'json', codec: payloadCodec },
    ],
    cancellation: { parameter: 'signal' },
    result: resultCodec,
  }
}

class RuntimeCompatibilityError extends Error {
  constructor(message) {
    super(message)
    this.name = 'RuntimeCompatibilityError'
  }
}

class DatabaseUpgradeConsentRequiredError extends Error {
  constructor() {
    super('此文渡工作区需要升级内部数据库。请先调用 preview_database_upgrade 查看迁移信息，再通过 confirm_database_upgrade 明确确认。原有数据库尚未修改。')
    this.name = 'DatabaseUpgradeConsentRequiredError'
  }
}

function compatibilityUrl() {
  const query = new URLSearchParams({
    minimumProtocol: String(RUNTIME_PROTOCOL_MINIMUM),
    maximumProtocol: String(RUNTIME_PROTOCOL_MAXIMUM),
    minimumSchema: String(RUNTIME_SCHEMA_MINIMUM),
    maximumSchema: String(RUNTIME_SCHEMA_MAXIMUM),
  })
  return `/api/runtime/v1/compatibility?${query}`
}

async function verifyRuntimeCompatibility(client) {
  const report = await client.request('GET', compatibilityUrl())
  if (!report.compatible) {
    const reasons = []
    if (!report.protocolCompatible) reasons.push(`协议 v${report.runtimeProtocolVersion}`)
    if (!report.databaseSchemaCompatible) reasons.push(`数据库 schema v${report.databaseSchemaVersion}`)
    throw new RuntimeCompatibilityError(`当前文渡插件不兼容${reasons.join('、')}。请安装匹配的文渡 Harness 插件，或按备份恢复说明回退工作区。`)
  }
  return report
}

function inspectDatabaseUpgrade(runtimeEntry, dataDirectory) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [runtimeEntry, '--inspect-database-upgrade'], {
      cwd: PLUGIN_DIRECTORY,
      windowsHide: true,
      maxBuffer: 16 * 1024,
      env: {
        ...process.env,
        CONTENTFERRY_RUNTIME_DATA_DIRECTORY: dataDirectory,
        ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
      },
    }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(stderr.trim() || `无法只读检查文渡内部数据：${error.message}`))
        return
      }
      try {
        const preview = JSON.parse(stdout.trim())
        if (typeof preview !== 'object' || preview === null || typeof preview.requiresUpgrade !== 'boolean' || typeof preview.unsupportedFutureSchema !== 'boolean') {
          throw new Error('文渡数据库迁移预览格式无效。')
        }
        resolve(preview)
      } catch (parseError) {
        reject(parseError instanceof Error ? parseError : new Error('无法解析文渡数据库迁移预览。'))
      }
    })
  })
}

async function connectOrLaunchRuntime(dataDirectory, workspaceId, allowSchemaUpgrade = false) {
  const runtimeRequest = {
    client: {
      id: PLUGIN_ID,
      kind: 'deepseek-harness-plugin',
      version: PLUGIN_VERSION,
      protocol: { minimum: RUNTIME_PROTOCOL_MINIMUM, maximum: RUNTIME_PROTOCOL_MAXIMUM },
    },
    workspaceId,
  }
  const connect = () => connectToDiscoveredRuntime(dataDirectory, runtimeRequest)
  try {
    const existingClient = await connect()
    if (existingClient) {
      await verifyRuntimeCompatibility(existingClient)
      return existingClient
    }
  } catch (error) {
    // Continue only for an unavailable or stale runtime descriptor. A real compatibility
    // mismatch is actionable and must not trigger a second startup attempt.
    if (error instanceof RuntimeCompatibilityError) throw error
    // A stale descriptor is repaired by attempting to acquire ownership in the child.
  }

  fs.mkdirSync(dataDirectory, { recursive: true })
  const runtimeEntry = path.join(PLUGIN_DIRECTORY, 'runtime-lib', 'main', 'runtime', 'standalone-runtime-process.js')
  if (!fs.existsSync(runtimeEntry)) throw new Error('插件包缺少文渡运行时启动文件。请重新安装或更新插件。')
  const databasePreview = await inspectDatabaseUpgrade(runtimeEntry, dataDirectory)
  if (databasePreview.unsupportedFutureSchema) {
    throw new Error(`文渡内部数据库版本 v${databasePreview.currentSchemaVersion} 高于插件支持的 v${databasePreview.targetSchemaVersion}。数据库没有修改，请使用匹配版本或从备份恢复。`)
  }
  if (databasePreview.requiresUpgrade && !allowSchemaUpgrade) throw new DatabaseUpgradeConsentRequiredError()
  const runtimeLogPath = path.join(dataDirectory, 'runtime-process.log')
  const runtimeLogFd = fs.openSync(runtimeLogPath, 'a')
  let child
  try {
    const env = {
      ...process.env,
      CONTENTFERRY_RUNTIME_DATA_DIRECTORY: dataDirectory,
      CONTENTFERRY_RUNTIME_VERSION: RUNTIME_VERSION,
      CONTENTFERRY_RUNTIME_PORT: '0',
      CONTENTFERRY_ALLOW_SCHEMA_UPGRADE: allowSchemaUpgrade ? '1' : '0',
      ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
    }
    child = spawn(process.execPath, [runtimeEntry], {
      cwd: PLUGIN_DIRECTORY,
      detached: true,
      windowsHide: true,
      stdio: ['ignore', runtimeLogFd, runtimeLogFd],
      env,
    })
  } finally {
    fs.closeSync(runtimeLogFd)
  }
  child.unref()

  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    try {
      const client = await connect()
      if (client) {
        await verifyRuntimeCompatibility(client)
        return client
      }
    } catch (error) {
      if (error instanceof RuntimeCompatibilityError) throw error
      // The service may still be starting, or another client may have won the ownership race.
    }
    await new Promise((resolve) => setTimeout(resolve, 400))
  }
  throw new Error(`文渡常驻运行时未能启动或连接。请检查 ${runtimeLogPath} 后重试。`)
}

/** Plugin settings for the data directory, workspace, and optional Markdown source. */
export const Config = z.object({
  dataDirectory: z.string().min(1).default(path.join(process.env.APPDATA ?? os.homedir(), 'ContentFerry', 'data')).volatile(),
  workspaceId: z.string().min(1).max(128).default('local-default').volatile(),
  contentSourceDirectory: z.string().default('').volatile(),
  contentSourceType: z.union([z.const('vitepress'), z.const('plain')]).default('vitepress').volatile(),
})

/** Register ContentFerry's local runtime and agent-facing content tools. */
export function apply(ctx, config) {
  let runtimePromise
  let runtimeKey
  // The runtime starts in the background; keep its rejection observable when a tool awaits it
  // without letting an idle plugin instance produce an unhandled Promise rejection.
  let candidatePreviewed = false
  let previewedSourceKey
  let databaseUpgradePreview
  let databaseUpgradePreviewKey

  // Harness volatile fields are stable references. Read them once at the start
  // of an operation so routing and path validation use one coherent snapshot.
  function readConfig() {
    return {
      dataDirectory: config.dataDirectory.get(),
      workspaceId: config.workspaceId.get(),
      contentSourceDirectory: config.contentSourceDirectory.get(),
      contentSourceType: config.contentSourceType.get(),
    }
  }

  async function getRuntime(allowSchemaUpgrade = false, currentConfig = readConfig()) {
    const dataDirectory = path.resolve(currentConfig.dataDirectory)
    const currentKey = `${dataDirectory}\0${currentConfig.workspaceId}`
    if (runtimePromise && runtimeKey === currentKey) return runtimePromise
    runtimeKey = currentKey
    databaseUpgradePreview = undefined
    databaseUpgradePreviewKey = undefined
    candidatePreviewed = false
    previewedSourceKey = undefined
    const connected = connectOrLaunchRuntime(dataDirectory, currentConfig.workspaceId, allowSchemaUpgrade)
    let attempt
    attempt = connected.then((client) => ({
      handshake: client.handshake,
      async request(method, route, body, signal) {
        try {
          return await client.request(method, route, body, signal)
        } catch (error) {
          const expiredSession = error instanceof RuntimeConnectionError && error.status === 401
          const transportFailure = error instanceof TypeError
          if ((expiredSession || transportFailure) && runtimePromise === attempt) {
            runtimePromise = undefined
            runtimeKey = undefined
          }
          throw error
        }
      },
    }))
    runtimePromise = attempt
    void runtimePromise.catch(() => undefined)
    void attempt.catch(() => {
      if (runtimePromise === attempt) runtimePromise = undefined
    })
    return attempt
  }

  async function previewDatabaseUpgrade(currentConfig = readConfig()) {
    const dataDirectory = path.resolve(currentConfig.dataDirectory)
    const currentKey = `${dataDirectory}\0${currentConfig.workspaceId}`
    if (runtimePromise && runtimeKey === currentKey) {
      const client = await runtimePromise
      databaseUpgradePreview = {
        databaseExists: true,
        currentSchemaVersion: client.handshake.databaseSchemaVersion,
        targetSchemaVersion: RUNTIME_SCHEMA_MAXIMUM,
        requiresUpgrade: false,
        unsupportedFutureSchema: client.handshake.databaseSchemaVersion > RUNTIME_SCHEMA_MAXIMUM,
      }
      databaseUpgradePreviewKey = currentKey
      return databaseUpgradePreview
    }
    const runtimeRequest = {
      client: {
        id: PLUGIN_ID,
        kind: 'deepseek-harness-plugin',
        version: PLUGIN_VERSION,
        protocol: { minimum: RUNTIME_PROTOCOL_MINIMUM, maximum: RUNTIME_PROTOCOL_MAXIMUM },
      },
      workspaceId: currentConfig.workspaceId,
    }
    try {
      const existing = await connectToDiscoveredRuntime(dataDirectory, runtimeRequest)
      if (existing) {
        runtimePromise = Promise.resolve(existing)
        databaseUpgradePreview = {
          databaseExists: true,
          currentSchemaVersion: existing.handshake.databaseSchemaVersion,
          targetSchemaVersion: RUNTIME_SCHEMA_MAXIMUM,
          requiresUpgrade: false,
          unsupportedFutureSchema: existing.handshake.databaseSchemaVersion > RUNTIME_SCHEMA_MAXIMUM,
        }
        databaseUpgradePreviewKey = currentKey
        return databaseUpgradePreview
      }
    } catch {
      // A stale descriptor will be reconciled by the read-only preflight lock below.
    }
    const runtimeEntry = path.join(PLUGIN_DIRECTORY, 'runtime-lib', 'main', 'runtime', 'standalone-runtime-process.js')
    if (!fs.existsSync(runtimeEntry)) throw new Error('插件包缺少文渡运行时迁移检查文件。请重新安装或更新插件。')
    const preview = await inspectDatabaseUpgrade(runtimeEntry, dataDirectory)
    databaseUpgradePreview = preview
    databaseUpgradePreviewKey = currentKey
    return preview
  }

  async function resolveCandidateContentSource(client, currentConfig) {
    const candidateContentSource = currentConfig.contentSourceDirectory.trim()
    if (candidateContentSource) {
      return { rootPath: path.resolve(candidateContentSource), sourceType: currentConfig.contentSourceType }
    }
    const current = await client.request('GET', '/api/runtime/v1/workspace/content-source')
    if (typeof current.rootPath === 'string' && current.rootPath) {
      return { rootPath: current.rootPath, sourceType: current.sourceType ?? currentConfig.contentSourceType }
    }
    throw new Error('请在文渡插件设置中填写候选 Markdown 文章目录。')
  }

  ctx.inject(['settings'], (scope) => {
    scope.effect(() => scope.settings.configure({ auto: false }, ctx.fiber))
  })

  ctx.inject(['tools', 'typert'], (scope) => {
    const contentTool = defineTool({
      name: 'contentferry',
      description: 'Use ContentFerry to check runtime compatibility and status, preview a configured Markdown source before connecting it, then list, create, rename, and delete publishing account records, import a credential entered through the secure plugin settings page (never accept credential values as tool arguments), update account writing profiles and supported platform options, list Markdown articles and projects, read project writing context, and save project briefs and outlines. Account deletion removes saved credentials and requires confirmed=true only after the user explicitly approves deletion. The first release does not provide research task execution or research-source management; use only research context supplied directly by the user in a project brief. Create, read, edit, or archive Markdown articles and save user-reviewed drafts. Write with Harness agents; do not load ContentFerry writing skills. Review generated text before publishing. Connecting a source changes workspace configuration and requires explicit Harness confirmation. Read an article before saving or archiving and pass its version so external edits are not overwritten. Publishing tools expose CNBlogs, Juejin, WeChat Official Account, and 51CTO workflows for private drafts or single-shot submit, task status, explicit confirmation, receipts or callback status, and manual correction. For WeChat, prefer opening the official account backend so the user can preview, configure, and publish manually; do not submit through the API unless the user explicitly requests that route and approves that exact task. Never claim unconnected channels are supported. Never call a publish confirmation tool until the user explicitly approves that exact reviewed draft/task.',
      parameters: {
        action: { type: 'string', required: true, enum: ['status', 'check_compatibility', 'preview_database_upgrade', 'confirm_database_upgrade', 'preview_content_source', 'connect_content_source', 'list_accounts', 'create_account', 'rename_account', 'delete_account', 'import_account_credential', 'update_account_profile', 'update_account_platform_options', 'list_articles', 'list_projects', 'get_project_context', 'get_project_brief', 'save_project_brief', 'get_project_outline', 'save_project_outline', 'create_article', 'read_article', 'create_project', 'save_article', 'archive_article', 'list_cnblogs_drafts', 'create_cnblogs_draft', 'edit_cnblogs_draft', 'approve_cnblogs_draft', 'create_cnblogs_publish_job', 'list_cnblogs_publish_jobs', 'get_cnblogs_publish_job', 'confirm_cnblogs_publish', 'record_cnblogs_receipt', 'correct_cnblogs_publish_status', 'list_juejin_drafts', 'create_juejin_draft', 'edit_juejin_draft', 'approve_juejin_draft', 'create_juejin_publish_job', 'list_juejin_publish_jobs', 'get_juejin_publish_job', 'confirm_juejin_publish', 'record_juejin_receipt', 'correct_juejin_publish_status', 'create_wechat_draft', 'list_wechat_publish_jobs', 'get_wechat_publish_job', 'open_wechat_manual_publish', 'confirm_wechat_publish', 'correct_wechat_publish_status', 'list_51cto_drafts', 'create_51cto_draft', 'edit_51cto_draft', 'approve_51cto_draft', 'create_51cto_publish_job', 'list_51cto_publish_jobs', 'get_51cto_publish_job', 'retry_51cto_publish', 'correct_51cto_publish_status'], description: 'ContentFerry operation.' },
      confirmed: { type: 'boolean', description: 'Must be true only after explicit user approval of the previewed database upgrade, content source connection, account deletion, channel draft approval, creation of a platform draft for the exact reviewed CNBlogs or Juejin channel draft and account, WeChat draft or public submission, 51CTO single-shot submission or verified retry, final public publication, publication receipt, or manual status correction.' },
        platform: { type: 'string', enum: ['wechat_official', 'cnblogs', 'juejin', '51cto'], description: 'Account platform used by create_account.' },
        displayName: { type: 'string', description: 'Display name used by create_account.' },
        externalAccountId: { type: 'string', description: 'Optional external platform identifier.' },
        accountId: { type: 'string', description: 'Account ID used by update_account_profile.' },
        credentialKind: { type: 'string', enum: ['app_id', 'app_secret', 'callback_token', 'username', 'api_key', 'juejin_cookie', 'juejin_aid', 'juejin_uuid', 'fiftyone_cto_cookie'], description: 'Credential type selected in the secure plugin settings form. No credential value is accepted by this tool.' },
        positioning: { type: 'string', description: 'Account positioning for update_account_profile.' },
        targetAudience: { type: 'string', description: 'Target audience for update_account_profile.' },
        prohibitedTopics: { type: 'string', description: 'Topics to avoid for update_account_profile.' },
        writingStyle: { type: 'string', description: 'Writing style for update_account_profile.' },
        regularColumns: { type: 'string', description: 'Regular columns for update_account_profile.' },
        articleSignature: { type: 'string', description: 'Article signature for update_account_profile.' },
        platformOptions: { type: 'object', additionalProperties: true, description: 'Non-secret platform account settings: CNBlogs {categories, tags} or 51CTO {pidOptions, cateOptions, cateOptionsByPid}.' },
        objective: { type: 'string', description: 'Article objective for save_project_brief.' },
        audience: { type: 'string', description: 'Intended readers for save_project_brief.' },
        angle: { type: 'string', description: 'Article angle for save_project_brief.' },
        sourceNotes: { type: 'string', description: 'User-provided source notes for save_project_brief.' },
        draftDepthPreference: { type: 'string', enum: ['concise', 'standard', 'detailed'], description: 'Preferred draft depth for save_project_brief.' },
        outlineMarkdown: { type: 'string', description: 'Harness-authored Markdown outline for save_project_outline.' },
        saveAsDraft: { type: 'boolean', description: 'Save outline as a draft instead of approving it.' },
        title: { type: 'string', description: 'Article title used by create_article.' },
        markdown: { type: 'string', description: 'Article Markdown body used by create_article or save_article.' },
        path: { type: 'string', description: 'Workspace-relative Markdown article path used by read_article or save_article; optional source article path for create_project.' },
        expectedVersion: { type: 'string', description: 'SHA-256 version returned by read_article; required to save_article.' },
        archived: { type: 'boolean', description: 'Archive state used by archive_article.' },
        projectId: { type: 'string', description: 'Project ID used by project context, brief, and outline operations.' },
        targetAccountId: { type: 'string', description: 'Optional target account ID used by create_project.' },
        topic: { type: 'string', description: 'Project topic used by create_project.' },
        draftId: { type: 'string', description: 'CNBlogs channel draft ID.' },
        jobId: { type: 'string', description: 'CNBlogs publication task ID.' },
        categories: { type: 'array', items: { type: 'string' }, description: 'CNBlogs publication categories.' },
        tags: { type: 'array', items: { type: 'string' }, description: 'CNBlogs publication tags.' },
        categoryId: { type: 'string', description: 'Juejin category ID for create_juejin_publish_job.' },
        tagIds: { type: 'array', items: { type: 'string' }, description: 'Juejin tag IDs for create_juejin_publish_job.' },
        remoteUrl: { type: 'string', description: 'HTTPS CNBlogs article URL used for a manually recorded publication receipt.' },
        remoteContentId: { type: 'string', description: 'Optional CNBlogs article ID used for a manually recorded publication receipt.' },
        publicationState: { type: 'string', enum: ['published', 'needs_manual_reconciliation'], description: 'Verified state supplied with record_cnblogs_receipt.' },
        correctionStatus: { type: 'string', enum: ['published', 'failed', 'cancelled'], description: 'Manually verified status used by correct_cnblogs_publish_status.' },
        wechatCorrectionStatus: { type: 'string', enum: ['draft_ready', 'published', 'failed', 'cancelled'], description: 'Manually verified WeChat result. Use draft_ready only when an existing private draft was verified and its media_id is supplied.' },
        wechatDraftMediaId: { type: 'string', description: 'Existing WeChat private draft media_id, supplied only to recover a verified draft after a lost response. Never use an ID from another account or article.' },
        author: { type: 'string', description: 'Optional WeChat article author.' },
        digest: { type: 'string', description: 'Optional WeChat article summary.' },
        thumbMediaId: { type: 'string', description: 'Existing WeChat cover media ID.' },
        coverSource: { type: 'string', description: 'Workspace-relative cover image path.' },
        needOpenComment: { type: 'boolean', description: 'Whether article comments should be enabled.' },
        onlyFansCanComment: { type: 'boolean', description: 'Whether comments are limited to followers.' },
        declareOriginal: { type: 'boolean', description: 'Request original-content declaration in the desktop follow-up flow.' },
        enableReward: { type: 'boolean', description: 'Request reward settings in the desktop follow-up flow.' },
        isAiGenerated: { type: 'boolean', description: 'Mark the article as AI generated.' },
        collectionName: { type: 'string', description: 'Optional WeChat collection name.' },
        pid: { type: 'string', description: '51CTO top-level category ID.' },
        cateId: { type: 'string', description: '51CTO category ID.' },
        blogType: { type: 'string', enum: ['1', '2', '3'], description: '51CTO article type: original, repost, or translation.' },
        reason: { type: 'string', description: 'Evidence or reason for a publication receipt or manual status correction.' },
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      async execute(args, exec) {
        exec.signal.throwIfAborted()
        const operationConfig = readConfig()
        try {
          if (args.action === 'preview_database_upgrade') {
            const preview = await previewDatabaseUpgrade(operationConfig)
            return JSON.stringify({ ...preview, nextAction: preview.requiresUpgrade ? 'confirm_database_upgrade' : 'none' })
          }
          if (args.action === 'confirm_database_upgrade') {
            if (!databaseUpgradePreview) throw new Error('请先调用 preview_database_upgrade 检查内部数据，再确认是否执行迁移。')
            if (args.confirmed !== true) throw new Error('内部数据库升级前需要用户明确确认。')
            const currentKey = `${path.resolve(operationConfig.dataDirectory)}\0${operationConfig.workspaceId}`
            if (databaseUpgradePreviewKey !== currentKey) throw new Error('数据目录或工作区在预览后发生变化；请重新检查迁移信息后再确认。')
            const approvedPreview = databaseUpgradePreview
            if (!approvedPreview?.requiresUpgrade) throw new Error('最近一次只读预览显示目前无需升级；请重新预览后再决定。')
            const preview = await previewDatabaseUpgrade(operationConfig)
            if (!preview.requiresUpgrade) throw new Error('只读检查显示目前无需升级；请直接执行所需操作。')
            if (preview.currentSchemaVersion !== approvedPreview.currentSchemaVersion || preview.targetSchemaVersion !== approvedPreview.targetSchemaVersion) {
              throw new Error('数据库版本自上次预览后发生变化；请重新查看迁移预览后再确认。')
            }
            const client = await getRuntime(true, operationConfig)
            databaseUpgradePreview = undefined
            return JSON.stringify({ confirmed: true, migratedSchemaVersion: client.handshake.databaseSchemaVersion })
          }
          const client = await getRuntime(false, operationConfig)
          switch (args.action) {
            case 'status':
              return JSON.stringify({
                ...(await client.request('GET', '/api/runtime/v1/health', undefined, exec.signal)),
                compatibility: await client.request('GET', compatibilityUrl(), undefined, exec.signal),
              })
            case 'check_compatibility':
              return JSON.stringify(await verifyRuntimeCompatibility(client))
            case 'preview_content_source': {
              const source = await resolveCandidateContentSource(client, operationConfig)
              const sourceKey = JSON.stringify(source)
              const preview = await client.request('POST', '/api/runtime/v1/workspace/content-source/preview-candidate', {
                ...source,
              }, exec.signal)
              candidatePreviewed = true
              previewedSourceKey = sourceKey
              return JSON.stringify({ ...preview, rootPath: undefined })
            }
            case 'connect_content_source': {
              if (!candidatePreviewed) throw new Error('请先预览候选文章目录，再连接工作区。')
              if (args.confirmed !== true) throw new Error('连接文章目录前需要用户明确确认。')
              const source = await resolveCandidateContentSource(client, operationConfig)
              if (previewedSourceKey !== JSON.stringify(source)) throw new Error('候选文章目录在预览后发生变化；请重新预览并确认当前目录。')
              const preview = await client.request('POST', '/api/runtime/v1/workspace/content-source/preview-candidate', {
                ...source,
              }, exec.signal)
              await client.request('PUT', '/api/runtime/v1/workspace/content-source', source, exec.signal)
              candidatePreviewed = false
              previewedSourceKey = undefined
              return JSON.stringify({ connected: true, articleCount: preview.articleCount, sitePageCount: preview.sitePageCount })
            }
            case 'list_accounts':
              return JSON.stringify(await client.request('GET', '/api/runtime/v1/accounts', undefined, exec.signal))
            case 'create_account': {
              if (!args.platform || !args.displayName) throw new Error('创建账号记录需要 platform 和 displayName。')
              return JSON.stringify(await client.request('POST', '/api/runtime/v1/accounts', {
                platform: args.platform,
                displayName: args.displayName,
                ...(args.externalAccountId ? { externalAccountId: args.externalAccountId } : {}),
              }, exec.signal))
            }
            case 'rename_account': {
              if (typeof args.accountId !== 'string' || !/^[0-9a-f-]{36}$/iu.test(args.accountId)) throw new Error('更新账号需要有效的 accountId。')
              if (typeof args.displayName !== 'string' && typeof args.externalAccountId !== 'string') throw new Error('请提供要更新的账号名称或平台账号标识。')
              return JSON.stringify(await client.request('PUT', `/api/runtime/v1/accounts/${args.accountId}`, {
                ...(typeof args.displayName === 'string' ? { displayName: args.displayName } : {}),
                ...(typeof args.externalAccountId === 'string' ? { externalAccountId: args.externalAccountId } : {}),
              }, exec.signal))
            }
            case 'delete_account': {
              if (args.confirmed !== true) throw new Error('删除账号会清除已保存凭据；请先向用户说明影响，并取得明确确认后设置 confirmed=true。')
              if (typeof args.accountId !== 'string' || !/^[0-9a-f-]{36}$/iu.test(args.accountId)) throw new Error('删除账号需要有效的 accountId。')
              await client.request('DELETE', `/api/runtime/v1/accounts/${args.accountId}`, undefined, exec.signal)
              return JSON.stringify({ accountId: args.accountId, deleted: true, credentialsRemoved: true })
            }
            case 'import_account_credential': {
              if (typeof args.accountId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(args.accountId)) throw new Error('请提供有效的账号 ID。')
              const supportedKinds = ['app_id', 'app_secret', 'callback_token', 'username', 'api_key', 'juejin_cookie', 'juejin_aid', 'juejin_uuid', 'fiftyone_cto_cookie']
              if (!supportedKinds.includes(args.credentialKind)) throw new Error('请选择有效的账号凭据类型。')
              const credentialRef = `CONTENTFERRY_${args.accountId.replaceAll('-', '').toUpperCase()}_${String(args.credentialKind).toUpperCase()}`
              const provider = ctx.get('credentials')
              if (!provider) throw new Error('Harness 凭据服务不可用，请检查 Harness 是否启用了凭据保险库。')
              const credential = await provider.resolve(credentialRef)
              if (!credential || typeof credential.value !== 'string' || credential.value.length === 0) throw new Error('没有找到此账号和凭据类型对应的安全录入值。请先在文渡插件设置中录入。')
              await client.request('PUT', `/api/runtime/v1/accounts/${args.accountId}/credentials/${args.credentialKind}`, { secret: credential.value }, exec.signal)
              await provider.unset(credentialRef)
              return JSON.stringify({ accountId: args.accountId, credentialKind: args.credentialKind, imported: true, temporaryHarnessCopyCleared: true })
            }
            case 'update_account_profile': {
              if (!args.accountId) throw new Error('更新账号资料需要 accountId。')
              return JSON.stringify(await client.request('PUT', `/api/runtime/v1/accounts/${encodeURIComponent(args.accountId)}/profile`, {
                positioning: args.positioning ?? '',
                targetAudience: args.targetAudience ?? '',
                prohibitedTopics: args.prohibitedTopics ?? '',
                writingStyle: args.writingStyle ?? '',
                regularColumns: args.regularColumns ?? '',
                articleSignature: args.articleSignature ?? '',
              }, exec.signal))
            }
            case 'update_account_platform_options': {
              if (typeof args.accountId !== 'string' || !/^[0-9a-f-]{36}$/iu.test(args.accountId)) throw new Error('更新账号平台选项需要有效的 accountId。')
              if (typeof args.platformOptions !== 'object' || args.platformOptions === null || Array.isArray(args.platformOptions)) throw new Error('请提供账号平台选项对象。')
              return JSON.stringify(await client.request('PUT', `/api/runtime/v1/accounts/${args.accountId}/platform-options`, args.platformOptions, exec.signal))
            }
            case 'list_projects':
              return JSON.stringify(await client.request('GET', '/api/runtime/v1/projects', undefined, exec.signal))
            case 'list_articles':
              return JSON.stringify(await client.request('GET', '/api/runtime/v1/articles', undefined, exec.signal))
            case 'get_project_context': {
              if (!args.projectId) throw new Error('获取写作上下文需要 projectId。')
              const { research: _research, ...context } = await client.request('GET', `/api/runtime/v1/projects/${encodeURIComponent(args.projectId)}/context`, undefined, exec.signal)
              return JSON.stringify(context)
            }
            case 'get_project_brief': {
              if (!args.projectId) throw new Error('读取创作简报需要 projectId。')
              return JSON.stringify(await client.request('GET', `/api/runtime/v1/projects/${encodeURIComponent(args.projectId)}/brief`, undefined, exec.signal))
            }
            case 'save_project_brief': {
              if (!args.projectId || !args.topic || !args.objective) throw new Error('保存创作简报需要 projectId、topic 和 objective。')
              return JSON.stringify(await client.request('PUT', `/api/runtime/v1/projects/${encodeURIComponent(args.projectId)}/brief`, {
                topic: args.topic,
                objective: args.objective,
                audience: args.audience ?? '',
                angle: args.angle ?? '',
                sourceNotes: args.sourceNotes ?? '',
                ...(args.draftDepthPreference ? { draftDepthPreference: args.draftDepthPreference } : {}),
              }, exec.signal))
            }
            case 'get_project_outline': {
              if (!args.projectId) throw new Error('读取文章提纲需要 projectId。')
              return JSON.stringify(await client.request('GET', `/api/runtime/v1/projects/${encodeURIComponent(args.projectId)}/outline`, undefined, exec.signal))
            }
            case 'save_project_outline': {
              if (!args.projectId || !args.outlineMarkdown) throw new Error('保存文章提纲需要 projectId 和 outlineMarkdown。')
              return JSON.stringify(await client.request('PUT', `/api/runtime/v1/projects/${encodeURIComponent(args.projectId)}/outline`, {
                markdown: args.outlineMarkdown,
                draft: args.saveAsDraft === true,
              }, exec.signal))
            }
            case 'create_article': {
              if (!args.title) throw new Error('创建文章需要 title。')
              return JSON.stringify(await client.request('POST', '/api/runtime/v1/articles', {
                title: args.title,
                markdown: args.markdown ?? `# ${args.title}`,
              }, exec.signal))
            }
            case 'read_article': {
              if (!args.path) throw new Error('读取文章需要 path。')
              return JSON.stringify(await client.request('GET', `/api/runtime/v1/article?path=${encodeURIComponent(args.path)}`, undefined, exec.signal))
            }
            case 'create_project': {
              if (!args.topic) throw new Error('创建项目需要 topic。')
              return JSON.stringify(await client.request('POST', '/api/runtime/v1/projects', {
                topic: args.topic,
                ...(args.path ? { sourceRelativePath: args.path } : {}),
                ...(args.targetAccountId ? { targetAccountId: args.targetAccountId } : {}),
              }, exec.signal))
            }
            case 'save_article': {
              if (!args.path || !args.markdown || !args.expectedVersion) throw new Error('保存文章需要 path、markdown 和 expectedVersion。')
              return JSON.stringify(await client.request('PUT', '/api/runtime/v1/article', {
                path: args.path,
                markdown: args.markdown,
                expectedVersion: args.expectedVersion,
              }, exec.signal))
            }
            case 'archive_article': {
              if (!args.path || typeof args.archived !== 'boolean' || !args.expectedVersion) throw new Error('归档文章需要 path、archived 和 expectedVersion。请先 read_article 获取当前版本。')
              return JSON.stringify(await client.request('PUT', '/api/runtime/v1/article/archive', {
                path: args.path,
                archived: args.archived,
                expectedVersion: args.expectedVersion,
              }, exec.signal))
            }
            case 'list_cnblogs_drafts':
              return JSON.stringify(await client.request('GET', '/api/runtime/v1/publishing/cnblogs/drafts', undefined, exec.signal))
            case 'create_cnblogs_draft': {
              if (!args.accountId || !args.path) throw new Error('创建博客园渠道稿需要 accountId 和已保存 Markdown 的 path。')
              return JSON.stringify(await client.request('POST', '/api/runtime/v1/publishing/cnblogs/drafts', {
                accountId: args.accountId,
                sourceRelativePath: args.path,
                ...(args.projectId ? { projectId: args.projectId } : {}),
                generationMode: 'source',
              }, exec.signal))
            }
            case 'edit_cnblogs_draft': {
              if (!args.draftId || !args.title || !args.markdown) throw new Error('编辑博客园渠道稿需要 draftId、title 和 markdown。')
              return JSON.stringify(await client.request('PUT', `/api/runtime/v1/publishing/cnblogs/drafts/${encodeURIComponent(args.draftId)}`, {
                title: args.title,
                markdown: args.markdown,
              }, exec.signal))
            }
            case 'approve_cnblogs_draft': {
              if (!args.draftId) throw new Error('审核博客园渠道稿需要 draftId。')
              if (args.confirmed !== true) throw new Error('只有在用户检查并明确审核这份博客园渠道稿后，才能设置 confirmed=true。')
              return JSON.stringify(await client.request('POST', `/api/runtime/v1/publishing/cnblogs/drafts/${encodeURIComponent(args.draftId)}/approve`, { confirmed: true }, exec.signal))
            }
            case 'create_cnblogs_publish_job': {
              if (!args.draftId) throw new Error('创建博客园发布任务需要已审核的 draftId。')
              if (args.confirmed !== true) throw new Error('创建任务会立即在博客园创建平台草稿。请先向用户展示已审核的渠道稿、目标账号及此副作用，并取得明确确认后设置 confirmed=true。')
              return JSON.stringify(await client.request('POST', `/api/runtime/v1/publishing/cnblogs/drafts/${encodeURIComponent(args.draftId)}/jobs`, {
                confirmed: true,
                categories: args.categories ?? [],
                tags: args.tags ?? [],
              }, exec.signal))
            }
            case 'list_cnblogs_publish_jobs':
              return JSON.stringify(await client.request('GET', '/api/runtime/v1/publishing/cnblogs/jobs', undefined, exec.signal))
            case 'get_cnblogs_publish_job': {
              if (!args.jobId) throw new Error('读取博客园发布任务需要 jobId。')
              return JSON.stringify(await client.request('GET', `/api/runtime/v1/publishing/cnblogs/jobs/${encodeURIComponent(args.jobId)}`, undefined, exec.signal))
            }
            case 'confirm_cnblogs_publish': {
              if (!args.jobId) throw new Error('确认公开博客园文章需要 jobId。')
              if (args.confirmed !== true) throw new Error('公开文章前必须向用户展示这份已审核渠道稿、目标账号和任务状态，并取得针对该任务的明确确认。')
              return JSON.stringify(await client.request('POST', `/api/runtime/v1/publishing/cnblogs/jobs/${encodeURIComponent(args.jobId)}/confirm`, { confirmed: true }, exec.signal))
            }
            case 'record_cnblogs_receipt': {
              if (!args.jobId || !args.publicationState) throw new Error('记录博客园回执需要 jobId 和 publicationState。')
              if (args.confirmed !== true) throw new Error('只有在用户核对平台结果并明确确认后，才能记录博客园回执。')
              return JSON.stringify(await client.request('POST', `/api/runtime/v1/publishing/cnblogs/jobs/${encodeURIComponent(args.jobId)}/receipt`, {
                confirmed: true,
                remoteUrl: args.remoteUrl ?? null,
                remoteContentId: args.remoteContentId ?? null,
                state: args.publicationState,
                ...(args.reason ? { reason: args.reason } : {}),
              }, exec.signal))
            }
            case 'correct_cnblogs_publish_status': {
              if (!args.jobId || !args.correctionStatus || typeof args.reason !== 'string') throw new Error('人工校正博客园发布状态需要 jobId、correctionStatus 和核实依据。')
              if (args.confirmed !== true) throw new Error('只有在用户提供核实依据并明确确认后，才能人工校正发布状态。')
              return JSON.stringify(await client.request('POST', `/api/runtime/v1/publishing/cnblogs/jobs/${encodeURIComponent(args.jobId)}/correction`, {
                confirmed: true,
                status: args.correctionStatus,
                reason: args.reason,
              }, exec.signal))
            }
            case 'list_juejin_drafts':
              return JSON.stringify(await client.request('GET', '/api/runtime/v1/publishing/juejin/drafts', undefined, exec.signal))
            case 'create_juejin_draft': {
              if (!args.accountId || !args.path) throw new Error('创建掘金渠道稿需要 accountId 和已保存 Markdown 的 path。')
              return JSON.stringify(await client.request('POST', '/api/runtime/v1/publishing/juejin/drafts', {
                accountId: args.accountId,
                sourceRelativePath: args.path,
                ...(args.projectId ? { projectId: args.projectId } : {}),
                generationMode: 'source',
              }, exec.signal))
            }
            case 'edit_juejin_draft': {
              if (!args.draftId || !args.title || !args.markdown) throw new Error('编辑掘金渠道稿需要 draftId、title 和 markdown。')
              return JSON.stringify(await client.request('PUT', `/api/runtime/v1/publishing/juejin/drafts/${encodeURIComponent(args.draftId)}`, {
                title: args.title,
                markdown: args.markdown,
              }, exec.signal))
            }
            case 'approve_juejin_draft': {
              if (!args.draftId) throw new Error('审核掘金渠道稿需要 draftId。')
              if (args.confirmed !== true) throw new Error('只有在用户检查并明确审核这份掘金渠道稿后，才能设置 confirmed=true。')
              return JSON.stringify(await client.request('POST', `/api/runtime/v1/publishing/juejin/drafts/${encodeURIComponent(args.draftId)}/approve`, { confirmed: true }, exec.signal))
            }
            case 'create_juejin_publish_job': {
              if (!args.draftId) throw new Error('创建掘金发布任务需要已审核的 draftId。')
              if (args.confirmed !== true) throw new Error('创建任务会立即在掘金创建平台草稿。请先向用户展示已审核的渠道稿、目标账号及此副作用，并取得明确确认后设置 confirmed=true。')
              if (!Array.isArray(args.tagIds) || args.tagIds.length === 0) throw new Error('掘金要求至少选择一个官方标签。请先读取渠道稿建议并让用户确认标签。')
              return JSON.stringify(await client.request('POST', `/api/runtime/v1/publishing/juejin/drafts/${encodeURIComponent(args.draftId)}/jobs`, {
                confirmed: true,
                ...(args.categoryId ? { categoryId: args.categoryId } : {}),
                tagIds: args.tagIds ?? [],
              }, exec.signal))
            }
            case 'list_juejin_publish_jobs':
              return JSON.stringify(await client.request('GET', '/api/runtime/v1/publishing/juejin/jobs', undefined, exec.signal))
            case 'get_juejin_publish_job': {
              if (!args.jobId) throw new Error('读取掘金发布任务需要 jobId。')
              return JSON.stringify(await client.request('GET', `/api/runtime/v1/publishing/juejin/jobs/${encodeURIComponent(args.jobId)}`, undefined, exec.signal))
            }
            case 'confirm_juejin_publish': {
              if (!args.jobId) throw new Error('确认公开掘金文章需要 jobId。')
              if (args.confirmed !== true) throw new Error('公开文章前必须向用户展示已审核渠道稿、目标账号和任务状态，并取得针对该任务的明确确认。')
              return JSON.stringify(await client.request('POST', `/api/runtime/v1/publishing/juejin/jobs/${encodeURIComponent(args.jobId)}/confirm`, { confirmed: true }, exec.signal))
            }
            case 'record_juejin_receipt': {
              if (!args.jobId || !args.publicationState) throw new Error('记录掘金回执需要 jobId 和 publicationState。')
              if (args.confirmed !== true) throw new Error('只有在用户核对平台结果并明确确认后，才能记录掘金回执。')
              return JSON.stringify(await client.request('POST', `/api/runtime/v1/publishing/juejin/jobs/${encodeURIComponent(args.jobId)}/receipt`, {
                confirmed: true,
                remoteUrl: args.remoteUrl ?? null,
                remoteContentId: args.remoteContentId ?? null,
                state: args.publicationState,
                ...(args.reason ? { reason: args.reason } : {}),
              }, exec.signal))
            }
            case 'correct_juejin_publish_status': {
              if (!args.jobId || !args.correctionStatus || typeof args.reason !== 'string') throw new Error('人工校正掘金发布状态需要 jobId、correctionStatus 和核实依据。')
              if (args.confirmed !== true) throw new Error('只有在用户提供核实依据并明确确认后，才能人工校正掘金发布状态。')
              return JSON.stringify(await client.request('POST', `/api/runtime/v1/publishing/juejin/jobs/${encodeURIComponent(args.jobId)}/correction`, {
                confirmed: true,
                status: args.correctionStatus,
                reason: args.reason,
              }, exec.signal))
            }
            case 'create_wechat_draft': {
              if (args.confirmed !== true) throw new Error('创建微信公众号平台草稿会上传内容并写入平台。请展示具体账号、文章和操作，再取得用户明确确认。')
              if (!args.accountId || !args.path) throw new Error('请提供微信公众号账号 ID 和已保存文章的相对路径。')
              return JSON.stringify(await client.request('POST', '/api/runtime/v1/publishing/wechat/drafts', {
                accountId: args.accountId,
                sourceRelativePath: args.path,
                confirmed: true,
                ...(args.author ? { author: args.author } : {}),
                ...(args.digest ? { digest: args.digest } : {}),
                ...(args.thumbMediaId ? { thumbMediaId: args.thumbMediaId } : {}),
                ...(args.coverSource ? { coverSource: args.coverSource } : {}),
                ...(typeof args.needOpenComment === 'boolean' ? { needOpenComment: args.needOpenComment } : {}),
                ...(typeof args.onlyFansCanComment === 'boolean' ? { onlyFansCanComment: args.onlyFansCanComment } : {}),
                ...(typeof args.declareOriginal === 'boolean' ? { declareOriginal: args.declareOriginal } : {}),
                ...(typeof args.enableReward === 'boolean' ? { enableReward: args.enableReward } : {}),
                ...(typeof args.isAiGenerated === 'boolean' ? { isAiGenerated: args.isAiGenerated } : {}),
                ...(args.collectionName ? { collectionName: args.collectionName } : {}),
              }, exec.signal))
            }
            case 'list_wechat_publish_jobs':
              return JSON.stringify(await client.request('GET', '/api/runtime/v1/publishing/wechat/jobs', undefined, exec.signal))
            case 'get_wechat_publish_job': {
              if (!args.jobId) throw new Error('请提供微信发布任务 ID。')
              return JSON.stringify(await client.request('GET', `/api/runtime/v1/publishing/wechat/jobs/${encodeURIComponent(args.jobId)}`, undefined, exec.signal))
            }
            case 'open_wechat_manual_publish': {
              if (!args.jobId) throw new Error('请提供已创建的微信草稿任务 ID。')
              return JSON.stringify(await openWechatManualPublish(client, args.jobId, openWechatBackend, exec.signal))
            }
            case 'confirm_wechat_publish': {
              if (args.confirmed !== true) throw new Error('只有用户明确选择微信 API 提交路线并批准该任务后，才能发起公开提交；默认请使用 open_wechat_manual_publish。')
              if (!args.jobId) throw new Error('请提供已创建的微信任务 ID。')
              return JSON.stringify(await client.request('POST', `/api/runtime/v1/publishing/wechat/jobs/${encodeURIComponent(args.jobId)}/confirm`, { confirmed: true, mode: 'publish' }, exec.signal))
            }
            case 'correct_wechat_publish_status': {
              if (args.confirmed !== true) throw new Error('人工校正微信任务状态前必须确认已经核实平台结果。')
              if (!args.jobId || !args.wechatCorrectionStatus || !args.reason) throw new Error('请提供微信任务 ID、核实后的状态和依据。')
              if (args.wechatCorrectionStatus === 'draft_ready' && !args.wechatDraftMediaId) throw new Error('恢复微信私密草稿需要提供已核实的草稿 media_id。')
              return JSON.stringify(await client.request('POST', `/api/runtime/v1/publishing/wechat/jobs/${encodeURIComponent(args.jobId)}/correction`, {
                confirmed: true,
                status: args.wechatCorrectionStatus,
                reason: args.reason,
                ...(args.wechatCorrectionStatus === 'draft_ready' ? { draftMediaId: args.wechatDraftMediaId } : {}),
              }, exec.signal))
            }
            case 'list_51cto_drafts':
              return JSON.stringify(await client.request('GET', '/api/runtime/v1/publishing/51cto/drafts', undefined, exec.signal))
            case 'create_51cto_draft': {
              if (!args.accountId || !args.path) throw new Error('请提供 51CTO 账号 ID 和已保存文章的相对路径。')
              return JSON.stringify(await client.request('POST', '/api/runtime/v1/publishing/51cto/drafts', {
                accountId: args.accountId,
                sourceRelativePath: args.path,
                ...(args.projectId ? { projectId: args.projectId } : {}),
              }, exec.signal))
            }
            case 'edit_51cto_draft': {
              if (!args.draftId || !args.title || !args.markdown) throw new Error('请提供 51CTO 渠道稿 ID、标题和正文。')
              return JSON.stringify(await client.request('PUT', `/api/runtime/v1/publishing/51cto/drafts/${encodeURIComponent(args.draftId)}`, {
                title: args.title,
                markdown: args.markdown,
                ...(args.author ? { author: args.author } : {}),
                ...(args.digest ? { digest: args.digest } : {}),
                ...(args.coverSource ? { coverSource: args.coverSource } : {}),
              }, exec.signal))
            }
            case 'approve_51cto_draft': {
              if (!args.draftId || args.confirmed !== true) throw new Error('冻结 51CTO 渠道稿前，必须展示目标账号和稿件并取得用户确认。')
              return JSON.stringify(await client.request('POST', `/api/runtime/v1/publishing/51cto/drafts/${encodeURIComponent(args.draftId)}/approve`, { confirmed: true }, exec.signal))
            }
            case 'create_51cto_publish_job': {
              if (!args.draftId || args.confirmed !== true) throw new Error('51CTO 创建任务会立即调用单次发布接口。请展示目标账号、已审核冻结的稿件和分类，然后取得用户明确确认。')
              return JSON.stringify(await client.request('POST', `/api/runtime/v1/publishing/51cto/drafts/${encodeURIComponent(args.draftId)}/jobs`, {
                confirmed: true,
                ...(args.pid ? { pid: args.pid } : {}),
                ...(args.cateId ? { cateId: args.cateId } : {}),
                ...(args.tags ? { tags: args.tags } : {}),
                ...(args.blogType ? { blogType: args.blogType } : {}),
              }, exec.signal))
            }
            case 'list_51cto_publish_jobs':
              return JSON.stringify(await client.request('GET', '/api/runtime/v1/publishing/51cto/jobs', undefined, exec.signal))
            case 'get_51cto_publish_job': {
              if (!args.jobId) throw new Error('请提供 51CTO 发布任务 ID。')
              return JSON.stringify(await client.request('GET', `/api/runtime/v1/publishing/51cto/jobs/${encodeURIComponent(args.jobId)}`, undefined, exec.signal))
            }
            case 'retry_51cto_publish': {
              if (!args.jobId || args.confirmed !== true) throw new Error('重试 51CTO 发布前，必须在平台核实文章尚未发布并取得明确确认。')
              return JSON.stringify(await client.request('POST', `/api/runtime/v1/publishing/51cto/jobs/${encodeURIComponent(args.jobId)}/retry`, { confirmed: true }, exec.signal))
            }
            case 'correct_51cto_publish_status': {
              if (!args.jobId || !args.correctionStatus || !args.reason || args.confirmed !== true) throw new Error('人工校正 51CTO 状态需提供任务、核实状态和依据，并取得用户确认。')
              return JSON.stringify(await client.request('POST', `/api/runtime/v1/publishing/51cto/jobs/${encodeURIComponent(args.jobId)}/correction`, {
                confirmed: true,
                status: args.correctionStatus,
                reason: args.reason,
              }, exec.signal))
            }
            default:
              throw new Error('不支持的 ContentFerry 操作。')
          }
        } catch (error) {
          if (error instanceof RuntimeCompatibilityError || error instanceof DatabaseUpgradeConsentRequiredError) throw error
          if (args.action === 'open_wechat_manual_publish' && error instanceof Error && 'code' in error && error.code === 'browser_launch_failed') {
            throw new Error(`微信后台未能打开。${error.message}；任务仍保留在可人工核对状态，请稍后重试打开后台。`)
          }
          if (error instanceof Error && error.message.startsWith('文渡内部数据库版本')) throw error
          if (error instanceof Error && 'code' in error) {
            const code = String(error.code)
            if (code === 'version_conflict') throw new Error('文章在其他客户端或编辑器中发生了修改。请重新读取并合并后再保存。')
            if (code === 'workspace_not_found') throw new Error('所选文渡工作区不存在，请检查插件设置。')
            if (code === 'operation_uncertain') throw new Error('平台操作结果尚未核实。请查看任务状态并人工核对平台；在确认之前不要重试公开操作。')
            if (code === 'state_conflict') throw new Error('发布状态或数据版本已变化。请重新读取任务和渠道稿；如果任务正在提交或需要人工核对，先检查平台结果，不要重复公开。')
          }
          throw new Error('文渡插件操作失败。请检查文章目录配置、运行时占用情况和本地 Harness 版本后重试。')
        }
      },
      presentCall: (args) => ({ card: 'generic', title: '文渡文章工作台', kind: ['status', 'check_compatibility', 'preview_database_upgrade', 'preview_content_source', 'list_accounts', 'list_articles', 'list_projects', 'get_project_context', 'get_project_brief', 'get_project_outline', 'read_article', 'list_cnblogs_drafts', 'list_cnblogs_publish_jobs', 'get_cnblogs_publish_job', 'list_juejin_drafts', 'list_juejin_publish_jobs', 'get_juejin_publish_job', 'list_wechat_publish_jobs', 'get_wechat_publish_job', 'list_51cto_drafts', 'list_51cto_publish_jobs', 'get_51cto_publish_job'].includes(args.action) ? 'read' : 'write', rawInput: args }),
    })
    scope.tools.register(contentTool)

    const workspaceRemote = {
      async execute(action, payloadJson, signal) {
        if (!WORKSPACE_REMOTE_ACTIONS.has(action)) throw new Error('此操作不能从文渡文章工作区调用。')
        let payload
        try {
          payload = JSON.parse(payloadJson)
        } catch {
          throw new Error('文章工作区请求格式无效。')
        }
        if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) throw new Error('文章工作区请求必须是对象。')
        for (const [key, value] of Object.entries(payload)) {
          if (!WORKSPACE_REMOTE_FIELDS.has(key)) throw new Error(`文章工作区不允许传入字段 ${key}。`)
          if (key === 'confirmed' && typeof value !== 'boolean') throw new Error('确认状态必须是布尔值。')
          if (typeof value === 'string' && value.length > 1_000_000) throw new Error('文章工作区字段过长。')
        }
        if (signal?.aborted) throw signal.reason ?? new Error('请求已取消。')
        return contentTool.execute({ action, ...payload }, { signal })
      },
    }
    workspaceRemote.typertRemote = bindTypertRemote(workspaceRemote, WORKSPACE_REMOTE_SERVICE, { namespace: WORKSPACE_REMOTE_NAMESPACE })
    ctx.provide(WORKSPACE_REMOTE_SERVICE, workspaceRemote)
    scope.typert.register({
      package: PLUGIN_ID,
      face: 'host',
      schemas: [],
      model: { services: [], events: [], objects: [] },
      invocations: [workspaceRemoteDescriptor()],
    })
  })

}
