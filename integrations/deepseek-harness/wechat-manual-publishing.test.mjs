import assert from 'node:assert/strict'
import test from 'node:test'
import { openWechatManualPublish } from './wechat-manual-publishing.js'

const job = {
  id: 'job-1',
  accountId: 'account-1',
  title: '人工发布验收稿',
  status: 'draft_ready',
  declareOriginal: true,
  enableReward: false,
  isAiGenerated: true,
  collectionName: 'Harness 实测',
}

test('opens the official backend after starting the manual flow without submitting it', async () => {
  const requests = []
  const opened = []
  const signal = AbortSignal.timeout(1000)
  const result = await openWechatManualPublish({
    request: async (...args) => {
      requests.push(args)
      return args[0] === 'GET' ? job : { ...job, status: 'browser_editing' }
    },
  }, job.id, async () => {
    opened.push('https://mp.weixin.qq.com/')
    return opened[0]
  }, signal)

  assert.equal(requests.length, 2)
  assert.deepEqual(requests[0].slice(0, 3), ['GET', '/api/runtime/v1/publishing/wechat/jobs/job-1', undefined])
  assert.equal(requests[0][3], signal)
  assert.deepEqual(requests[1].slice(0, 3), ['POST', '/api/runtime/v1/publishing/wechat/jobs/job-1/browser-assist', { confirmed: true }])
  assert.equal(requests[1][3], signal)
  assert.deepEqual(opened, ['https://mp.weixin.qq.com/'])
  assert.equal(result.status, 'browser_editing')
  assert.deepEqual(result.options, {
    declareOriginal: true,
    enableReward: false,
    isAiGenerated: true,
    collectionName: 'Harness 实测',
  })
  assert.match(result.instructions.join('\n'), /由你在微信后台点击最终发布/u)
  assert.match(result.instructions.join('\n'), /没有向微信提交公开发布请求/u)
})

test('refuses to open a WeChat job whose draft creation is not confirmed', async () => {
  let opened = false
  const requests = []
  await assert.rejects(openWechatManualPublish({
    request: async (...args) => { requests.push(args); return { ...job, status: 'needs_manual_reconciliation' } },
  }, job.id, async () => { opened = true; return 'https://mp.weixin.qq.com/' }), /只有已创建的草稿/u)
  assert.equal(opened, false)
  assert.equal(requests.length, 1)
})

test('can open a failed submission task for manual inspection of the already-created draft', async () => {
  const requests = []
  const result = await openWechatManualPublish({
    request: async (...args) => {
      requests.push(args)
      return args[0] === 'GET' ? { ...job, status: 'failed' } : { ...job, status: 'browser_editing' }
    },
  }, job.id, async () => 'https://mp.weixin.qq.com/')

  assert.equal(result.status, 'browser_editing')
  assert.equal(requests[1][1], `/api/runtime/v1/publishing/wechat/jobs/${job.id}/browser-assist`)
})
