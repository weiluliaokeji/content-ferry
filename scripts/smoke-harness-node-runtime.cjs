const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

assert.equal(process.versions.electron, undefined, 'Harness Node smoke must not run inside Electron')

const smokeRoot = path.resolve(__dirname, '../.cache/harness-node-runtime-smoke')
fs.mkdirSync(smokeRoot, { recursive: true })

const pluginRoot = process.argv[2]
if (!pluginRoot) throw new Error('用法：node scripts/smoke-harness-node-runtime.cjs <Harness 已安装的插件目录>')
const runtimeModule = require(path.join(path.resolve(pluginRoot), 'runtime-lib/main/runtime/start-runtime.js'))

async function connect(runtime, clientId) {
  return runtimeModule.connectRuntimeClient(runtime.baseUrl, {
    client: {
      id: clientId,
      kind: 'deepseek-harness-plugin',
      version: '0.1.0-smoke',
      protocol: { minimum: 1, maximum: 1 },
    },
    workspaceId: 'local-default',
    bootstrapCredential: runtime.issueBootstrapCredential(clientId),
  })
}

async function main() {
  const root = fs.mkdtempSync(path.join(smokeRoot, 'run-'))
  const dataDirectory = path.join(root, 'data')
  const contentDirectory = path.join(root, 'articles')
  const protectBootstrapSecret = (secret) => Buffer.from(secret, 'utf8')
  const unprotectBootstrapSecret = (cipherText) => cipherText.toString('utf8')
  let runtime
  let restarted
  try {
    fs.mkdirSync(contentDirectory, { recursive: true })
    runtime = await runtimeModule.startContentFerryRuntime({
      dataDirectory,
      runtimeVersion: '0.4.0-harness-node-smoke',
      port: 0,
      protectBootstrapSecret,
    })
    const client = await connect(runtime, 'harness-node-smoke')
    const health = await client.request('GET', '/api/runtime/v1/health')
    assert.equal(health.status, 'ok')

    await client.request('PUT', '/api/runtime/v1/workspace/content-source', {
      rootPath: contentDirectory,
      sourceType: 'plain',
    })
    const article = await client.request('POST', '/api/runtime/v1/articles', {
      title: 'Harness Node Runtime Smoke',
      markdown: '# Harness Node Runtime Smoke\n\nFirst draft.',
    })
    const edited = await client.request('PUT', '/api/runtime/v1/article', {
      path: article.relativePath,
      markdown: '# Harness Node Runtime Smoke\n\nEdited before restart.',
      expectedVersion: article.version,
    })
    const account = await client.request('POST', '/api/runtime/v1/accounts', {
      platform: 'cnblogs',
      displayName: 'Harness Node Runtime Smoke',
    })
    await client.request('PUT', `/api/runtime/v1/accounts/${account.id}/profile`, {
      positioning: 'Isolated local smoke account',
      targetAudience: 'Test only',
      prohibitedTopics: '',
      writingStyle: 'Clear',
      regularColumns: '',
      articleSignature: '',
    })
    const previousToken = client.handshake.sessionToken
    const previousInstanceId = runtime.instanceId
    await runtime.close()
    runtime = undefined

    restarted = await runtimeModule.startContentFerryRuntime({
      dataDirectory,
      runtimeVersion: '0.4.0-harness-node-smoke',
      port: 0,
      protectBootstrapSecret,
    })
    assert.notEqual(restarted.instanceId, previousInstanceId)
    const staleSessionResponse = await fetch(`${restarted.baseUrl}/api/runtime/v1/health`, {
      headers: { authorization: `Bearer ${previousToken}` },
    })
    assert.equal(staleSessionResponse.status, 401, 'runtime restart must invalidate the prior client session')

    const recoveredClient = await connect(restarted, 'harness-node-smoke-after-restart')
    const recoveredArticle = await recoveredClient.request('GET', `/api/runtime/v1/article?path=${encodeURIComponent(article.relativePath)}`)
    assert.equal(recoveredArticle.markdown, edited.markdown)
    const recoveredAccounts = await recoveredClient.request('GET', '/api/runtime/v1/accounts')
    const recoveredAccount = recoveredAccounts.accounts.find((item) => item.id === account.id)
    assert.ok(recoveredAccount, 'account metadata must survive runtime restart')
    assert.equal(recoveredAccount.profile.positioning, 'Isolated local smoke account')
    assert.equal(recoveredAccount.credentialsConfigured, false, 'smoke account must not contain credentials')

    const discoveredClient = await runtimeModule.connectToDiscoveredRuntime(dataDirectory, {
      client: {
        id: 'harness-node-discovery-smoke',
        kind: 'deepseek-harness-plugin',
        version: '0.1.0-smoke',
        protocol: { minimum: 1, maximum: 1 },
      },
      workspaceId: 'local-default',
    }, fetch, unprotectBootstrapSecret)
    assert.equal(discoveredClient?.handshake.runtimeInstanceId, restarted.instanceId)
    console.log('纯 Node Harness 进程可启动文渡运行时；文章、无凭据账号和资料跨重启保留，旧会话失效。')
  } finally {
    await restarted?.close()
    await runtime?.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack : String(error))
  process.exitCode = 1
})
