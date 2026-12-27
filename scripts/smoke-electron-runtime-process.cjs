const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')

// The app sandbox denies atomic rename in its OS temp location. Keep the
// isolated smoke workspace under the repository's ignored cache instead.
const smokeTempDirectory = path.resolve(__dirname, '../.cache/electron-runtime-smoke')
fs.mkdirSync(smokeTempDirectory, { recursive: true })
process.env.TEMP = smokeTempDirectory
process.env.TMP = smokeTempDirectory

const runtimeModule = require('../dist/main/main/runtime/start-runtime.js')
const runtimeEntry = path.resolve(__dirname, '../dist/main/main/runtime/standalone-runtime-process.js')

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'contentferry-electron-runtime-'))
  const dataDirectory = path.join(root, 'data')
  const settingsPath = path.join(root, 'user-data', 'app-settings.json')
  const runtimeLog = path.join(root, 'runtime-process.log')
  let child
  let logFd
  try {
    fs.mkdirSync(dataDirectory, { recursive: true })
    logFd = fs.openSync(runtimeLog, 'a')
    child = spawn(process.execPath, [runtimeEntry], {
      cwd: path.resolve(__dirname, '..'),
      detached: true,
      windowsHide: true,
      stdio: ['ignore', logFd, logFd],
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        CONTENTFERRY_RUNTIME_DATA_DIRECTORY: dataDirectory,
        CONTENTFERRY_RUNTIME_SETTINGS_PATH: settingsPath,
        CONTENTFERRY_ENABLE_LEGACY_API: '1',
        CONTENTFERRY_RUNTIME_VERSION: '0.4.0-electron-smoke',
        CONTENTFERRY_RUNTIME_PORT: '0',
      },
    })
    fs.closeSync(logFd)
    logFd = undefined
    child.unref()

    let client
    let connectionError
    const deadline = Date.now() + 25_000
    while (Date.now() < deadline) {
      try {
        client = await runtimeModule.connectToDiscoveredRuntime(dataDirectory, {
          client: {
            id: 'harness-runtime-smoke',
            kind: 'deepseek-harness-plugin',
            version: '0.4.0-electron-smoke',
            protocol: { minimum: 1, maximum: 1 },
          },
          workspaceId: 'local-default',
        })
        if (client) break
      } catch (error) {
        connectionError = error
        await delay(250)
      }
    }
    const runtimeLogText = fs.existsSync(runtimeLog) ? fs.readFileSync(runtimeLog, 'utf8') : '(runtime log was not created)'
    assert.ok(client, `Electron resident runtime did not become available; see ${runtimeLog}\n${connectionError instanceof Error ? connectionError.stack : String(connectionError)}\n${runtimeLogText}`)
    assert.equal((await client.request('GET', '/api/runtime/v1/health')).status, 'ok')
    const electronClient = await runtimeModule.connectToDiscoveredRuntime(dataDirectory, {
      client: {
        id: 'electron-runtime-smoke',
        kind: 'electron',
        version: '0.4.0-electron-smoke',
        protocol: { minimum: 1, maximum: 1 },
      },
      workspaceId: 'local-default',
    })
    assert.ok(electronClient, 'Electron should discover and authenticate to the Harness-startable runtime')
    assert.equal(electronClient.handshake.runtimeInstanceId, client.handshake.runtimeInstanceId,
      'Harness and Electron should authenticate to the same resident runtime instance')
    assert.deepEqual(await electronClient.request('POST', '/api/runtime/v1/credentials/migration/complete'), { complete: true })
    const legacyHealth = await fetch('http://127.0.0.1:4317/api/health')
    assert.equal(legacyHealth.status, 200)
    assert.equal((await legacyHealth.json()).database, 'ready')

    // Exercise versioned operations through the Harness client and verify them
    // through the Electron client and its legacy compatibility API.
    const sourceDirectory = path.join(root, 'articles')
    fs.mkdirSync(sourceDirectory, { recursive: true })
    await client.request('PUT', '/api/runtime/v1/workspace/content-source', {
      rootPath: sourceDirectory,
      sourceType: 'plain',
    })
    const article = await client.request('POST', '/api/runtime/v1/articles', {
      title: 'Electron runtime smoke article',
      markdown: '# Electron runtime smoke article\n\nFirst draft.',
    })
    const readArticle = await client.request('GET', `/api/runtime/v1/article?path=${encodeURIComponent(article.relativePath)}`)
    assert.equal(readArticle.version, article.version)
    const savedArticle = await client.request('PUT', '/api/runtime/v1/article', {
      path: article.relativePath,
      markdown: '# Electron runtime smoke article\n\nUpdated draft.',
      expectedVersion: article.version,
    })
    assert.notEqual(savedArticle.version, article.version)
    const archivedArticle = await client.request('PUT', '/api/runtime/v1/article/archive', {
      path: article.relativePath,
      archived: true,
      expectedVersion: savedArticle.version,
    })
    assert.equal(archivedArticle.archived, true)
    assert.ok((await electronClient.request('GET', '/api/runtime/v1/articles')).items.some((item) => item.relativePath === article.relativePath),
      'Electron runtime client should read the article created through the Harness client')
    const legacyArticlePreview = await fetch('http://127.0.0.1:4317/api/content-source/preview')
    assert.equal(legacyArticlePreview.status, 200)
    assert.equal((await legacyArticlePreview.json()).items.find((item) => item.relativePath === article.relativePath)?.archived, true,
      'the legacy Electron workflow should observe runtime article archive changes')

    const project = await client.request('POST', '/api/runtime/v1/projects', {
      topic: '请写一篇关于《共享运行时项目》的文章',
      brief: { topic: '共享运行时项目', objective: '验证项目简报共享', audience: '开发者', angle: '运行时所有权', sourceNotes: '冒烟测试' },
      specifiedSources: ['https://example.com/runtime-source'],
      researchDepth: 'deep',
    })
    assert.equal(project.topic, '共享运行时项目')
    assert.ok(project.sourceRelativePath, 'creating a project should also create its Markdown source')
    const legacyProjects = await fetch('http://127.0.0.1:4317/api/content-projects')
    assert.equal((await legacyProjects.json()).items.find((item) => item.id === project.id)?.sourceRelativePath, project.sourceRelativePath,
      'the legacy Electron workflow should observe runtime project and Markdown changes')
    const sharedBrief = await client.request('GET', `/api/runtime/v1/projects/${project.id}/brief`)
    assert.equal(sharedBrief.objective, '验证项目简报共享')
    assert.ok((await electronClient.request('GET', '/api/runtime/v1/projects')).projects.some((item) => item.id === project.id),
      'Electron runtime client should read the project created through the Harness client')
    await assert.rejects(client.request('POST', `/api/runtime/v1/projects/${project.id}/research/manual-notes`, {
      title: 'Harness smoke 未核验资料',
      excerpt: '此候选资料需要先由作者查看和核实。',
      keyClaims: ['候选主张'],
    }), /capability_denied/u, 'Harness clients must not receive the Electron research workflow capability')
    const unverifiedResearchNote = await electronClient.request('POST', `/api/runtime/v1/projects/${project.id}/research/manual-notes`, {
      title: 'Electron smoke 未核验资料',
      excerpt: '此候选资料需要先由作者查看和核实。',
      keyClaims: ['候选主张'],
    })
    assert.equal(unverifiedResearchNote.verificationRequired, true)
    const researchBeforeReview = await electronClient.request('GET', `/api/runtime/v1/projects/${project.id}/research`)
    assert.equal(researchBeforeReview.sources.find((source) => source.id === unverifiedResearchNote.sourceId)?.adoptionStatus, 'pending_verification')
    await electronClient.request('PUT', `/api/runtime/v1/projects/${project.id}/research/sources/${unverifiedResearchNote.sourceId}/review`, {
      adoptionStatus: 'adopted',
      confirmed: true,
    })
    const electronResearch = await fetch(`http://127.0.0.1:4317/api/content-projects/${project.id}/research`)
    assert.equal(electronResearch.status, 200)
    assert.equal((await electronResearch.json()).sources.find((source) => source.id === unverifiedResearchNote.sourceId)?.adoptionStatus, 'adopted',
      'the Electron research workflow should observe Harness source review decisions from the same runtime database')

    const account = await client.request('POST', '/api/runtime/v1/accounts', {
      platform: 'cnblogs',
      displayName: 'Runtime smoke account',
    })
    try {
      const updatedAccount = await client.request('PUT', `/api/runtime/v1/accounts/${account.id}/profile`, {
        positioning: 'Runtime smoke', targetAudience: '', prohibitedTopics: '', writingStyle: '', regularColumns: '', articleSignature: '',
      })
      assert.equal(updatedAccount.profile.positioning, 'Runtime smoke')
      assert.equal((await electronClient.request('GET', '/api/runtime/v1/accounts')).accounts.find((item) => item.id === account.id)?.profile.positioning,
        'Runtime smoke', 'Electron runtime client should read Harness account updates')
      const legacyAccounts = await fetch('http://127.0.0.1:4317/api/media-accounts')
      assert.equal((await legacyAccounts.json()).items.find((item) => item.id === account.id)?.profile.positioning, 'Runtime smoke',
        'the legacy Electron account view should observe runtime profile changes')
      await client.request('PUT', `/api/runtime/v1/accounts/${account.id}/credentials/username`, { secret: 'runtime-smoke-author' })
      await client.request('PUT', `/api/runtime/v1/accounts/${account.id}/credentials/api_key`, { secret: 'runtime-smoke-private-api-key' })
      const legacyCredentialStatus = await fetch(`http://127.0.0.1:4317/api/media-accounts/${account.id}/credentials/status`)
      assert.equal(legacyCredentialStatus.status, 200)
      const credentialStatus = await legacyCredentialStatus.json()
      assert.equal(credentialStatus.cnblogsUsername, 'runtime-smoke-author')
      assert.equal(credentialStatus.cnblogsApiKeyConfigured, true)
      assert.ok(!JSON.stringify(credentialStatus).includes('runtime-smoke-private-api-key'), 'credential status must not expose the secret')
      const disposableAccount = await client.request('POST', '/api/runtime/v1/accounts', {
        platform: 'juejin',
        displayName: 'Runtime smoke deletion account',
      })
      await client.request('PUT', `/api/runtime/v1/accounts/${disposableAccount.id}/credentials/juejin_cookie`, { secret: 'disposable-runtime-smoke-cookie' })
      await client.request('DELETE', `/api/runtime/v1/accounts/${disposableAccount.id}`)
      const afterDeletion = await fetch('http://127.0.0.1:4317/api/media-accounts')
      assert.ok(!(await afterDeletion.json()).items.some((item) => item.id === disposableAccount.id),
        'the legacy Electron account view should observe runtime account deletion')
      const danglingCredential = client.request('GET', `/api/runtime/v1/accounts/${disposableAccount.id}/credentials`)
      await assert.rejects(danglingCredential, (error) => error?.code === 'resource_not_found',
        'a deleted account must not retain a readable credential through the runtime API')
    } finally {
      const deleteResponse = await fetch(`http://127.0.0.1:4317/api/media-accounts/${account.id}`, { method: 'DELETE' })
      assert.equal(deleteResponse.status, 204)
    }

    const recoveryAccount = await client.request('POST', '/api/runtime/v1/accounts', {
      platform: 'cnblogs',
      displayName: 'Runtime crash recovery account',
    })

    const legacyChecks = await Promise.all([
      fetch('http://127.0.0.1:4317/api/media-accounts'),
      fetch('http://127.0.0.1:4317/api/skills'),
      fetch('http://127.0.0.1:4317/api/content-projects'),
      ...['wechat', 'csdn', 'cnblogs', 'juejin', '51cto'].map((platform) => fetch(`http://127.0.0.1:4317/api/integrations/${platform}/jobs`)),
    ])
    assert.ok(legacyChecks.every((response) => response.status === 200), 'desktop account, skill, project, and publishing task workflows should remain reachable')
    assert.ok(fs.existsSync(settingsPath), 'runtime process should own and initialize shared settings')

    // Simulate an abrupt runtime crash after both clients have committed data.
    // The next client must start a fresh owner and recover the same workspace.
    const crashedPid = child.pid
    const crashed = new Promise((resolve) => child.once('exit', resolve))
    child.kill('SIGKILL')
    const didExit = await Promise.race([crashed.then(() => true), delay(5_000).then(() => false)])
    assert.equal(didExit, true, `runtime process ${crashedPid} did not exit after forced termination`)
    child = undefined
    const runtimeEnvironment = {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      CONTENTFERRY_RUNTIME_DATA_DIRECTORY: dataDirectory,
      CONTENTFERRY_RUNTIME_SETTINGS_PATH: settingsPath,
      CONTENTFERRY_ENABLE_LEGACY_API: '1',
      CONTENTFERRY_RUNTIME_VERSION: '0.4.0-electron-smoke-restarted',
      CONTENTFERRY_RUNTIME_PORT: '0',
    }
    child = spawn(process.execPath, [runtimeEntry], {
      cwd: path.resolve(__dirname, '..'),
      detached: true,
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      env: { ...runtimeEnvironment, CONTENTFERRY_DEV_RUNTIME: '1' },
    })
    let recoveredClient
    let recoveryError
    const recoveryDeadline = Date.now() + 25_000
    while (Date.now() < recoveryDeadline) {
      try {
        recoveredClient = await runtimeModule.connectToDiscoveredRuntime(dataDirectory, {
          client: {
            id: 'harness-runtime-smoke',
            kind: 'deepseek-harness-plugin',
            version: '0.1.0',
            protocol: { minimum: 1, maximum: 1 },
          },
          workspaceId: 'local-default',
        })
        if (recoveredClient) break
      } catch (error) {
        recoveryError = error
        await delay(250)
      }
    }
    assert.ok(recoveredClient, `runtime did not recover after abrupt exit (previous pid ${crashedPid}): ${recoveryError instanceof Error ? recoveryError.message : String(recoveryError)}`)
    const recoveredArticles = await recoveredClient.request('GET', '/api/runtime/v1/articles')
    assert.ok(recoveredArticles.items.some((item) => item.relativePath === article.relativePath), 'runtime restart should preserve the shared article')
    assert.ok((await recoveredClient.request('GET', '/api/runtime/v1/projects')).projects.some((item) => item.id === project.id), 'runtime restart should preserve shared projects')
    assert.ok((await recoveredClient.request('GET', '/api/runtime/v1/accounts')).accounts.some((item) => item.id === recoveryAccount.id), 'runtime restart should preserve shared account metadata')
    assert.equal((await recoveredClient.request('GET', `/api/runtime/v1/article?path=${encodeURIComponent(article.relativePath)}`)).markdown.trimEnd(),
      '# Electron runtime smoke article\n\nUpdated draft.', 'runtime restart should expose the last committed Markdown content')
    // Dropping the development desktop's private channel must release both
    // listeners and the ownership descriptor, even without a shutdown message.
    const exited = new Promise(resolve => child.once('exit', resolve))
    child.disconnect()
    assert.equal(await Promise.race([exited, delay(10_000, 'timeout', { ref: false })]), 0,
      'development runtime stayed alive after desktop disconnect')
    child = undefined
    assert.equal(fs.existsSync(path.join(dataDirectory, 'runtime-instance.json')), false)
    await assert.rejects(fetch('http://127.0.0.1:4317/api/health'), /fetch failed/)
    console.log('Harness 与 Electron 共享运行时及开发版退出清理冒烟通过。')
  } finally {
    if (logFd !== undefined) fs.closeSync(logFd)
    if (child?.pid) {
      const exited = new Promise((resolve) => child.once('exit', resolve))
      try { process.kill(child.pid) } catch { /* The child may already have exited. */ }
      await Promise.race([exited, delay(5_000)])
    }
    fs.rmSync(root, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack : 'Electron runtime process check failed')
  process.exitCode = 1
})
