import { openWechatBackend } from './external-browser.js'

/** Open an existing private draft in the official UI and leave final publication to the user. */
export async function openWechatManualPublish(client, jobId, openBackend = openWechatBackend, signal) {
  const job = await client.request('GET', `/api/runtime/v1/publishing/wechat/jobs/${encodeURIComponent(jobId)}`, undefined, signal)
  if (job.status !== 'draft_ready' && job.status !== 'failed') {
    throw new Error(`该微信任务当前状态为 ${job.status}，请先核实任务状态；只有已创建的草稿才能进入人工发布流程。`)
  }
  const assistedJob = await client.request('POST', `/api/runtime/v1/publishing/wechat/jobs/${encodeURIComponent(jobId)}/browser-assist`, { confirmed: true }, signal)
  const backendUrl = await openBackend()
  const instructions = [
    '请在微信公众号后台确认账号，并在草稿箱打开标题完全匹配的文章。',
    '按上方任务设置检查原创声明、赞赏、AI 创作来源和合集；需要时可在微信页面调整。',
    '完成手机预览和全部设置后，由你在微信后台点击最终发布。此工具没有向微信提交公开发布请求。',
    '发布结果确认后，再调用 correct_wechat_publish_status，记录为 published 并填写核实依据；若文章仍是草稿，请按后台核实结果记录状态。',
  ]
  if (job.status === 'failed') {
    instructions.unshift('该任务之前的接口发布步骤失败，但已关联微信私密草稿。请先检查微信发表记录，确认文章尚未公开发布，再决定是否继续；不要重复发布已存在的文章。')
  }
  return {
    opened: true,
    backendUrl,
    jobId: job.id,
    accountId: job.accountId,
    title: job.title,
    status: assistedJob.status,
    previousError: job.status === 'failed' ? job.errorMessage : undefined,
    options: {
      declareOriginal: job.declareOriginal,
      enableReward: job.enableReward,
      isAiGenerated: job.isAiGenerated,
      collectionName: job.collectionName,
    },
    instructions,
  }
}
