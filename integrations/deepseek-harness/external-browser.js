import { spawn } from 'node:child_process'

/** Open the fixed WeChat Official Account destination through the system browser. */
export function openWechatBackend(spawnProcess = spawn, platform = process.platform) {
  const url = 'https://mp.weixin.qq.com/'
  const command = platform === 'win32' ? 'rundll32.exe' : platform === 'darwin' ? 'open' : 'xdg-open'
  const args = platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url]
  return new Promise((resolve, reject) => {
    const child = spawnProcess(command, args, { detached: true, stdio: 'ignore', windowsHide: true })
    child.once('error', (cause) => {
      const error = new Error(`无法启动系统浏览器：${cause instanceof Error ? cause.message : String(cause)}`, { cause })
      error.code = 'browser_launch_failed'
      reject(error)
    })
    child.once('spawn', () => {
      child.unref()
      resolve(url)
    })
  })
}
