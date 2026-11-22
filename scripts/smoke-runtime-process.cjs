const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')

const runtimeModule = require('../integrations/deepseek-harness/runtime-lib/main/runtime/start-runtime.js')
const runtimeEntry = path.resolve(__dirname, '../integrations/deepseek-harness/runtime-lib/main/runtime/standalone-runtime-process.js')

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'contentferry-runtime-process-'))
  const dataDirectory = path.join(root, 'data')
  const contentDirectory = path.join(root, 'articles')
  const sourceArticle = path.join(contentDirectory, 'Smoke', 'index.md')
  const runtimeLog = path.join(dataDirectory, 'runtime-process.log')
  let child
  let contender
  let logFd
  try {
    fs.mkdirSync(dataDirectory, { recursive: true })
    fs.mkdirSync(path.dirname(sourceArticle), { recursive: true })
    fs.writeFileSync(sourceArticle, '---\ntitle: Harness Runtime Smoke\nstatus: draft\n---\n\nInitial body.\n', 'utf8')
    logFd = fs.openSync(runtimeLog, 'a')
    child = spawn(process.execPath, [runtimeEntry], {
      cwd: path.resolve(__dirname, '..'),
      detached: true,
      windowsHide: true,
      stdio: ['ignore', logFd, logFd],
      env: {
        ...process.env,
        CONTENTFERRY_RUNTIME_DATA_DIRECTORY: dataDirectory,
        CONTENTFERRY_RUNTIME_VERSION: '0.4.0-smoke',
        CONTENTFERRY_RUNTIME_PORT: '0',
        ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
      },
    })
    fs.closeSync(logFd)
    logFd = undefined
    child.unref()

    let client
    let connectionError
    const deadline = Date.now() + 20_000
    while (Date.now() < deadline) {
      try {
        client = await runtimeModule.connectToDiscoveredRuntime(dataDirectory, {
          client: {
            id: 'runtime-process-smoke',
            kind: 'deepseek-harness-plugin',
            version: '0.1.0',
            protocol: { minimum: 1, maximum: 1 },
          },
          workspaceId: 'local-default',
        })
        if (client) break
      } catch (error) {
        connectionError = error
        // The child may still be creating its database and publishing the descriptor.
      }
      await delay(250)
    }
    const runtimeLogText = fs.existsSync(runtimeLog) ? fs.readFileSync(runtimeLog, 'utf8') : '(runtime log was not created)'
    assert.ok(client, `standalone child runtime did not become available; see ${runtimeLog}\n${connectionError instanceof Error ? connectionError.stack : String(connectionError)}\n${runtimeLogText}`)
    const health = await client.request('GET', '/api/runtime/v1/health')
    assert.equal(health.status, 'ok')
    assert.equal(health.runtimeVersion, '0.4.0-smoke')
    const secondClient = await runtimeModule.connectToDiscoveredRuntime(dataDirectory, {
      client: {
        id: 'runtime-process-smoke-second-client',
        kind: 'deepseek-harness-plugin',
        version: '0.1.0',
        protocol: { minimum: 1, maximum: 1 },
      },
      workspaceId: 'local-default',
    })
    assert.equal(secondClient.handshake.runtimeInstanceId, client.handshake.runtimeInstanceId)

    const preview = await client.request('POST', '/api/runtime/v1/workspace/content-source/preview-candidate', {
      rootPath: contentDirectory,
      sourceType: 'plain',
    })
    assert.equal(preview.articleCount, 1)
    await client.request('PUT', '/api/runtime/v1/workspace/content-source', {
      rootPath: contentDirectory,
      sourceType: 'plain',
    })
    const articles = await client.request('GET', '/api/runtime/v1/articles')
    assert.equal(articles.items[0].relativePath, 'Smoke/index.md')
    const article = await client.request('GET', '/api/runtime/v1/article?path=Smoke%2Findex.md')
    const saved = await client.request('PUT', '/api/runtime/v1/article', {
      path: 'Smoke/index.md',
      markdown: '# Harness Runtime Smoke\n\nEdited by the Harness client.\n',
      expectedVersion: article.version,
    })
    assert.match(saved.markdown, /Edited by the Harness client/u)
    await assert.rejects(client.request('PUT', '/api/runtime/v1/article', {
      path: 'Smoke/index.md',
      markdown: '# Stale edit\n',
      expectedVersion: article.version,
    }), /version_conflict/u)

    const createdAccount = await client.request('POST', '/api/runtime/v1/accounts', {
      platform: 'csdn',
      displayName: 'Harness Runtime Smoke',
    })
    assert.equal(createdAccount.credentialsConfigured, false)
    await client.request('PUT', `/api/runtime/v1/accounts/${createdAccount.id}/profile`, {
      positioning: 'Local smoke account', targetAudience: 'Local test only', prohibitedTopics: '',
      writingStyle: 'Clear', regularColumns: '', articleSignature: '',
    })
    const accounts = await client.request('GET', '/api/runtime/v1/accounts')
    assert.equal(accounts.accounts[0].profile.positioning, 'Local smoke account')
    await client.request('DELETE', `/api/runtime/v1/accounts/${createdAccount.id}`)
    const accountsAfterDeletion = await client.request('GET', '/api/runtime/v1/accounts')
    assert.ok(!accountsAfterDeletion.accounts.some((account) => account.id === createdAccount.id),
      'standalone runtime should remove only the explicitly selected account')

    const project = await client.request('POST', '/api/runtime/v1/projects', {
      topic: 'Harness Runtime Smoke', sourceRelativePath: 'Smoke/index.md',
    })
    const projectContext = await client.request('GET', `/api/runtime/v1/projects/${project.id}/context`)
    assert.equal(projectContext.project.sourceRelativePath, 'Smoke/index.md')
    assert.equal(projectContext.targetAccount, null)

    contender = spawn(process.execPath, [runtimeEntry], {
      cwd: path.resolve(__dirname, '..'),
      detached: true,
      windowsHide: true,
      stdio: 'ignore',
      env: {
        ...process.env,
        CONTENTFERRY_RUNTIME_DATA_DIRECTORY: dataDirectory,
        CONTENTFERRY_RUNTIME_VERSION: '0.4.0-smoke-contender',
        CONTENTFERRY_RUNTIME_PORT: '0',
        ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
      },
    })
    const contenderResult = await new Promise((resolve, reject) => {
      contender.once('error', reject)
      contender.once('exit', (code, signal) => resolve({ code, signal }))
      setTimeout(() => reject(new Error('runtime ownership contender did not exit')), 10_000).unref()
    })
    assert.notEqual(contenderResult.code, 0, 'a second process must not acquire the same data directory')
    assert.equal(contenderResult.signal, null)
    console.log('独立运行时认证、工作区隔离、文章并发保护、账号配置和项目上下文通过。')
  } finally {
    if (logFd !== undefined) fs.closeSync(logFd)
    if (contender?.pid) {
      try { process.kill(contender.pid) } catch { /* The contender is expected to exit after losing the ownership race. */ }
    }
    if (child?.pid) {
      const exited = new Promise((resolve) => child.once('exit', resolve))
      try { process.kill(child.pid) } catch { /* The child may already have exited. */ }
      await Promise.race([exited, delay(5_000)])
    }
    fs.rmSync(root, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : '运行时子进程检查失败。')
  process.exitCode = 1
})
