import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { openWechatBackend } from './external-browser.js'

test('opens only the fixed WeChat backend destination using the platform browser launcher', async () => {
  let launch
  const child = new EventEmitter()
  let unrefCalled = false
  child.unref = () => { unrefCalled = true }
  const result = openWechatBackend((command, args, options) => {
    launch = { command, args, options }
    queueMicrotask(() => child.emit('spawn'))
    return child
  }, 'win32')

  assert.equal(await result, 'https://mp.weixin.qq.com/')
  assert.deepEqual(launch, {
    command: 'rundll32.exe',
    args: ['url.dll,FileProtocolHandler', 'https://mp.weixin.qq.com/'],
    options: { detached: true, stdio: 'ignore', windowsHide: true },
  })
  assert.equal(unrefCalled, true)
})

test('reports a missing browser launcher instead of claiming the backend opened', async () => {
  const expected = new Error('browser launcher unavailable')
  const child = new EventEmitter()
  child.unref = () => assert.fail('failed launch must not be detached')
  const result = openWechatBackend(() => {
    queueMicrotask(() => child.emit('error', expected))
    return child
  }, 'win32')

  await assert.rejects(result, (error) => {
    assert.equal(error.code, 'browser_launch_failed')
    assert.match(error.message, /无法启动系统浏览器：browser launcher unavailable/u)
    assert.equal(error.cause, expected)
    return true
  })
})
