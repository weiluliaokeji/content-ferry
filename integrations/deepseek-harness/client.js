window.__ModuleLoader__.load({
  id: '@contentferry/deepseek-harness-plugin',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const namespace = 'contentferry.plugin'
    const bundle = '@contentferry/deepseek-harness-plugin'
    const hostPluginId = 'contentferry-deepseek-harness'
    const strictStringSchema = {
      parse(value) {
        if (typeof value !== 'string') throw new TypeError('Expected a string')
        return value
      },
    }
    const workspaceDescriptor = {
      id: `${hostPluginId}#contentferryWorkspace/execute`, service: 'contentferryWorkspaceRemote',
      namespace: 'contentferryWorkspace', method: 'execute', invocation: { kind: 'direct' },
      parameters: [
        {
          name: 'action', wire: 'action', source: 'json',
          codec: { mode: 'strict', typeSymbol: `${hostPluginId}#WorkspaceAction`, create: () => strictStringSchema },
        },
        {
          name: 'payloadJson', wire: 'payloadJson', source: 'json',
          codec: { mode: 'strict', typeSymbol: `${hostPluginId}#WorkspacePayload`, create: () => strictStringSchema },
        },
      ],
      cancellation: { parameter: 'signal' }, result: { mode: 'src-json' },
    }
    const en = { composerHint: 'Write with Harness agents. Keep claims sourced and review the draft before any publishing.' }
    const zh = { composerHint: '使用 Harness 智能体写作，标注事实来源并先审核文章，再进行发布。' }

    const enSettings = {
      settingsTitle: 'ContentFerry workspace', dataDirectory: 'Runtime data directory',
      dataDirectoryHint: 'The shared directory is supported after Electron workflow migration is complete. Do not connect both clients to it concurrently yet.',
      workspaceId: 'Workspace ID', contentSourceDirectory: 'Markdown article directory',
      contentSourceHint: 'Preview and explicitly connect this directory before using its articles.',
      previewContentSource: 'Preview article directory', connectContentSource: 'Confirm and connect directory', cancel: 'Cancel', sourcePreviewing: 'Previewing…', sourceConnecting: 'Connecting…', sourceNeedsSavedSettings: 'Save the directory settings before previewing.', sourcePreviewFailed: 'Could not preview the article directory.', sourcePreviewSummary: '{articles} articles and {pages} other Markdown pages found.', sourceConnectConfirm: 'Connect this Markdown directory to the selected ContentFerry workspace? The directory will become its formal article source.', sourceConnected: 'Article directory connected.',
      sourceType: 'Article source format', vitepress: 'VitePress', plain: 'Plain Markdown',
      credentialTitle: 'Connect an account', accountId: 'ContentFerry account ID', credentialKind: 'Credential type', credentialValue: 'Credential value',
      credentialHint: 'The value is stored in Harness credentials, never passed to an agent. Ask the ContentFerry tool to import this account credential; after transfer, the temporary Harness copy is deleted.',
      saveCredential: 'Store securely for import', credentialSaving: 'Storing…', credentialSaved: 'Stored securely. Ask the agent to import this account credential.', credentialFailed: 'Could not store the credential. Check Harness credential storage.',
      appId: 'WeChat App ID', appSecret: 'WeChat App Secret', callbackToken: 'WeChat callback token', username: '博客园 username', apiKey: '博客园 API key', juejinCookie: '稀土掘金 Cookie', juejinAid: '稀土掘金 aid', juejinUuid: '稀土掘金 uuid', fiftyoneCtoCookie: '51CTO Cookie',
      save: 'Save', saving: 'Saving…', saved: 'Settings saved.', failed: 'Could not save settings. Check that this Harness profile is writable.',
      readOnly: 'Settings are not available yet or this profile is read-only.',
    }
    const zhSettings = {
      settingsTitle: '文渡工作区', dataDirectory: '运行时数据目录',
      dataDirectoryHint: 'Electron 工作流迁移完成后才能共享此目录；当前请勿让两个客户端同时连接同一目录。',
      workspaceId: '工作区 ID', contentSourceDirectory: 'Markdown 文章目录',
      contentSourceHint: '使用文章前，请先预览并明确确认接入此目录。',
      previewContentSource: '预览文章目录', connectContentSource: '确认并接入目录', cancel: '取消', sourcePreviewing: '正在预览…', sourceConnecting: '正在接入…', sourceNeedsSavedSettings: '请先保存文章目录设置，再预览。', sourcePreviewFailed: '无法预览文章目录。', sourcePreviewSummary: '找到 {articles} 篇文章和 {pages} 个其它 Markdown 页面。', sourceConnectConfirm: '确认将此 Markdown 目录接入所选文渡工作区吗？接入后它将成为该工作区的正式文章源。', sourceConnected: '文章目录已接入。',
      sourceType: '文章源格式', vitepress: 'VitePress', plain: '普通 Markdown',
      credentialTitle: '连接发布账号', accountId: '文渡账号 ID', credentialKind: '凭据类型', credentialValue: '凭据内容',
      credentialHint: '凭据会先保存到 Harness 凭据保险库，不会传给智能体。随后请让文渡工具导入该账号凭据；导入成功后会删除 Harness 中的临时副本。',
      saveCredential: '安全暂存待导入', credentialSaving: '正在安全暂存…', credentialSaved: '已安全暂存。请让智能体导入该账号凭据。', credentialFailed: '安全暂存失败，请检查 Harness 凭据保险库。',
      appId: '微信公众号 App ID', appSecret: '微信公众号 App Secret', callbackToken: '微信公众号回调 Token', username: '博客园用户名', apiKey: '博客园 API Key', juejinCookie: '稀土掘金 Cookie', juejinAid: '稀土掘金 aid', juejinUuid: '稀土掘金 uuid', fiftyoneCtoCookie: '51CTO Cookie',
      save: '保存设置', saving: '正在保存…', saved: '设置已保存。', failed: '无法保存设置，请检查当前 Harness 配置是否可写。',
      readOnly: '设置尚未就绪，或当前 profile 为只读。',
    }

    const workspaceText = {
      zh: {
        workspace: '文章工作区', articles: '文章', projects: '项目', publishing: '渠道与发布', settings: '插件设置',
        refresh: '刷新', create: '新建文章', title: '文章标题', createProject: '新建项目', topic: '项目主题',
        cancel: '取消', createConfirm: '创建',
        loading: '正在读取文渡工作区…', emptyArticles: '文章库还没有文章。', emptyProjects: '还没有文章项目。',
        emptyDrafts: '暂无渠道稿。', emptyJobs: '暂无发布任务。',
        emptySource: '尚未连接文章目录。请先到插件设置配置目录，再预览并确认接入。',
        edit: '编辑', preview: '预览', save: '保存文章', saving: '正在保存…', saved: '文章已保存。',
        conflict: '文章已被其他客户端或编辑器修改。为避免覆盖，保存已停止。请重新读取并手动合并。',
        reload: '重新读取', archive: '归档文章', archived: '文章已归档。', brief: '项目简报', outline: '文章提纲',
        context: '项目上下文', saveBrief: '保存简报', saveOutline: '保存提纲', writingHandoff: '整理 Harness 写作上下文',
        handoffCopied: '写作上下文已放入 Harness 新对话输入框。检查提示词后再发送给当前智能体。',
        account: '发布账号', chooseAccount: '选择账号', createChannelDraft: '为当前文章创建渠道稿',
        unsupported: '此账号平台未在当前插件支持矩阵中开放。', noAccounts: '没有可用发布账号。请先在插件工具中创建账号并连接凭据。',
        jobs: '发布任务', drafts: '渠道稿', confirmDraft: '确认创建该账号的渠道稿？', confirmApprove: '确认审核并冻结这份渠道稿？',
        confirmSubmit: '此操作会将稿件提交到平台。请确认目标账号、渠道稿与平台选项均正确。',
        approve: '审核渠道稿', submit: '创建平台草稿/发布任务', confirmPublic: '确认公开发布', openWechat: '打开公众号后台',
        correctJob: '人工核对并校正任务', retryJob: '核实未发布后重试', correctionPrompt: '输入核实后的状态（published、failed、cancelled）',
        correctionReason: '请填写平台核对依据', wechatCorrectionPrompt: '输入核实后的状态（draft_ready、published、failed、cancelled）',
        wechatMediaIdPrompt: '已核实草稿的 media_id', refreshFailed: '读取失败，请检查运行时连接后重试。',
        working: '处理中…', noSelection: '请先从左侧选择文章或项目。', status: '状态', channelUnverified: '此渠道尚未完成 Harness 与平台组合验收，写入和发布操作暂未开放。',
        objective: '项目目标', audience: '目标读者', angle: '写作角度', sourceNotes: '用户提供的背景资料（未经文渡核验）',
        accountDetails: '账号', platformOptions: '平台选项', viewDraft: '查看渠道稿内容', receipt: '平台回执',
        credentialState: '凭据状态', configured: '已连接', notConfigured: '未连接',
        bodyUnavailable: '渠道稿正文暂不可用。',
      },
      en: {
        workspace: 'Article workspace', articles: 'Articles', projects: 'Projects', publishing: 'Channels & publishing', settings: 'Plugin settings',
        refresh: 'Refresh', create: 'New article', title: 'Article title', createProject: 'New project', topic: 'Project topic',
        cancel: 'Cancel', createConfirm: 'Create',
        loading: 'Loading ContentFerry workspace…', emptyArticles: 'There are no articles yet.', emptyProjects: 'There are no projects yet.',
        emptyDrafts: 'No channel drafts.', emptyJobs: 'No publishing tasks.',
        emptySource: 'No article directory is connected. Configure, preview, and explicitly connect one in plugin settings.',
        edit: 'Edit', preview: 'Preview', save: 'Save article', saving: 'Saving…', saved: 'Article saved.',
        conflict: 'This article changed in another client or editor. Saving stopped to prevent an overwrite. Reload and merge manually.',
        reload: 'Reload', archive: 'Archive article', archived: 'Article archived.', brief: 'Project brief', outline: 'Article outline',
        context: 'Project context', saveBrief: 'Save brief', saveOutline: 'Save outline', writingHandoff: 'Prepare Harness writing context',
        handoffCopied: 'Writing context is ready in a Harness conversation draft. Review the prompt before sending it to the current agent.',
        account: 'Publishing account', chooseAccount: 'Choose an account', createChannelDraft: 'Create a channel draft for this article',
        unsupported: 'This account platform is not enabled in the current support matrix.', noAccounts: 'No publishing accounts are available.',
        jobs: 'Publishing jobs', drafts: 'Channel drafts', confirmDraft: 'Create a channel draft for this account?', confirmApprove: 'Approve and freeze this channel draft?',
        confirmSubmit: 'This submits the draft to the platform. Confirm the account, draft, and platform options are correct.',
        approve: 'Review and approve draft', submit: 'Create platform draft/publish task', confirmPublic: 'Confirm public publication', openWechat: 'Open WeChat backend',
        correctJob: 'Reconcile task status', retryJob: 'Retry after confirming it was not published', correctionPrompt: 'Enter verified status (published, failed, cancelled)',
        correctionReason: 'Enter the evidence used to verify the platform result', wechatCorrectionPrompt: 'Enter verified status (draft_ready, published, failed, cancelled)',
        wechatMediaIdPrompt: 'Verified private draft media_id', refreshFailed: 'Could not load data. Check the runtime connection and retry.',
        working: 'Working…', noSelection: 'Select an article or project from the list first.', status: 'Status', channelUnverified: 'This channel has not passed Harness and platform acceptance. Writes and publishing are disabled.',
        objective: 'Project objective', audience: 'Target audience', angle: 'Writing angle', sourceNotes: 'User-provided background (not verified by ContentFerry)',
        accountDetails: 'Account', platformOptions: 'Platform options', viewDraft: 'View channel draft', receipt: 'Platform receipt',
        credentialState: 'Credential status', configured: 'Connected', notConfigured: 'Not connected',
        bodyUnavailable: 'Draft body is unavailable.',
      },
    }

    function ArticleWorkspace({ t, workspace, onSettings, handoffWriting }) {
      // Write operations stay closed until the exact Harness + platform flow passes task 7.4.
      const channelWriteReady = Object.freeze({ cnblogs: false, juejin: false, wechat_official: false, '51cto': false })
      const [section, setSection] = React.useState('articles')
      const [articles, setArticles] = React.useState([])
      const [projects, setProjects] = React.useState([])
      const [accounts, setAccounts] = React.useState([])
      const [selected, setSelected] = React.useState(null)
      const [article, setArticle] = React.useState(null)
      const [markdown, setMarkdown] = React.useState('')
      const [mode, setMode] = React.useState('edit')
      const [project, setProject] = React.useState(null)
      const [brief, setBrief] = React.useState(null)
      const [outline, setOutline] = React.useState(null)
      const [channelData, setChannelData] = React.useState({ drafts: [], jobs: [] })
      const [message, setMessage] = React.useState('')
      const [versionConflict, setVersionConflict] = React.useState(false)
      const [busy, setBusy] = React.useState(false)
      const [loadError, setLoadError] = React.useState(false)
      const [publishAccountId, setPublishAccountId] = React.useState('')
      const [createDialog, setCreateDialog] = React.useState(null)
      const [createValue, setCreateValue] = React.useState('')
      const copy = workspaceText[document.documentElement.lang?.startsWith('zh') ? 'zh' : 'en']
      const run = async (operation) => {
        setBusy(true); setMessage('')
        try { return await operation() }
        catch (error) { setMessage(error instanceof Error ? error.message : copy.refreshFailed); return undefined }
        finally { setBusy(false) }
      }
      const refresh = async () => {
        setLoadError(false)
        try {
          const results = await Promise.all([workspace('list_articles'), workspace('list_projects'), workspace('list_accounts')])
          const source = results[0]
          setArticles(Array.isArray(source?.items) ? source.items : [])
          setProjects(Array.isArray(results[1]?.projects) ? results[1].projects : [])
          setAccounts(Array.isArray(results[2]?.accounts) ? results[2].accounts : [])
          if (source?.warnings?.some(item => /未连接|未配置|not connected/iu.test(item))) setLoadError(true)
        } catch (error) {
          setLoadError(true)
          throw error
        }
      }
      React.useEffect(() => { void run(refresh) }, [])
      const openArticle = (relativePath) => run(async () => {
        const result = await workspace('read_article', { path: relativePath })
        setSelected({ type: 'article', id: relativePath }); setArticle(result); setMarkdown(result.markdown || ''); setMode('edit'); setVersionConflict(false); setSection('articles')
      })
      const reloadArticle = () => article?.relativePath && openArticle(article.relativePath)
      const openProject = (item) => run(async () => {
        const [context, nextBrief, nextOutline] = await Promise.all([
          workspace('get_project_context', { projectId: item.id }),
          workspace('get_project_brief', { projectId: item.id }),
          workspace('get_project_outline', { projectId: item.id }),
        ])
        setSelected({ type: 'project', id: item.id }); setProject({ ...item, context }); setBrief(nextBrief); setOutline(nextOutline); setSection('projects')
      })
      const createArticle = (title) => run(async () => {
        const created = await workspace('create_article', { title, markdown: `# ${title}\n\n` })
        await refresh(); await openArticle(created.relativePath)
      })
      const createProject = (topic) => run(async () => {
        const created = await workspace('create_project', { topic })
        await refresh(); await openProject(created)
      })
      const submitCreation = (event) => {
        event.preventDefault()
        const value = createValue.trim()
        if (!value || !createDialog) return
        const kind = createDialog
        setCreateDialog(null)
        setCreateValue('')
        void (kind === 'article' ? createArticle(value) : createProject(value))
      }
      const saveArticle = () => run(async () => {
        try {
          const result = await workspace('save_article', { path: article.relativePath, markdown, expectedVersion: article.version })
          setArticle(result); setMarkdown(result.markdown); setVersionConflict(false); setMessage(copy.saved); await refresh()
        } catch (error) {
          if (/版本冲突|其他客户端|version_conflict/iu.test(String(error))) { setVersionConflict(true); setMessage(copy.conflict) }
          else throw error
        }
      })
      const archiveArticle = () => run(async () => {
        if (!window.confirm(copy.archive)) return
        await workspace('archive_article', { path: article.relativePath, archived: true, expectedVersion: article.version })
        setMessage(copy.archived); setArticle(null); setSelected(null); await refresh()
      })
      const handoff = () => {
        const prompt = [
          '请使用 Harness 当前的写作智能体，根据以下文渡文章/项目上下文继续创作或修改文章。先遵循用户在对话中的具体要求；不要自动保存或发布，先返回供用户审核的 Markdown。',
          `项目：${project?.title || project?.topic || '未选择'}`,
          `项目目标：${brief?.objective || ''}`,
          `目标读者：${brief?.audience || ''}`,
          `写作角度：${brief?.angle || ''}`,
          `用户提供的背景资料（未经文渡核验）：${brief?.sourceNotes || ''}`,
          `项目提纲：\n${outline?.markdown || ''}`,
          `当前文章路径：${article?.relativePath || ''}`,
          `当前文章 Markdown：\n${article ? markdown : ''}`,
        ].join('\n\n')
        handoffWriting(prompt)
        setMessage(copy.handoffCopied)
      }
      const startChannel = (platform, accountId) => run(async () => {
        if (!article) return setMessage(copy.noSelection)
        const prefix = { cnblogs: 'cnblogs', juejin: 'juejin', wechat_official: 'wechat', '51cto': '51cto' }[platform]
        if (!prefix) return setMessage(copy.unsupported)
        const action = `create_${prefix}_draft`
        if (!window.confirm(`${copy.confirmDraft}\n${platform} · ${accountId}\n${article.title || article.relativePath}`)) return
        const args = { accountId, path: article.relativePath, confirmed: true }
        const result = await workspace(action, args)
        setMessage(JSON.stringify(result)); await refreshChannel(platform)
      })
      const refreshChannel = async (platform) => {
        if (!platform) { setChannelData({ drafts: [], jobs: [] }); return }
        const prefix = { cnblogs: 'cnblogs', juejin: 'juejin', wechat_official: 'wechat', '51cto': '51cto' }[platform]
        if (!prefix) { setChannelData({ drafts: [], jobs: [] }); return }
        const draftAction = prefix === 'wechat' ? null : `list_${prefix}_drafts`
        const [draftResult, jobResult] = await Promise.all([
          draftAction ? workspace(draftAction) : Promise.resolve({}),
          workspace(`list_${prefix}_publish_jobs`),
        ])
        setChannelData({ drafts: draftResult.drafts || draftResult.items || [], jobs: jobResult.jobs || jobResult.items || [] })
      }
      const approveDraft = (item, platform) => run(async () => {
        if (!window.confirm(copy.confirmApprove)) return
        const prefix = { cnblogs: 'cnblogs', juejin: 'juejin', '51cto': '51cto' }[platform]
        if (!prefix) return
        await workspace(`approve_${prefix}_draft`, { draftId: item.id, confirmed: true })
        await refreshChannel(platform)
      })
      const submitDraft = (item, platform) => run(async () => {
        const prefix = { cnblogs: 'cnblogs', juejin: 'juejin', '51cto': '51cto' }[platform]
        if (!prefix) return
        const account = accounts.find(candidate => candidate.id === publishAccountId)
        const details = `${copy.confirmSubmit}\n${platform} · ${account?.displayName || publishAccountId}\n${item.title || item.id}`
        if (!window.confirm(details)) return
        const args = { draftId: item.id, confirmed: true }
        if (platform === 'cnblogs') {
          args.categories = Array.isArray(account?.cnblogsCategories) ? account.cnblogsCategories : []
          args.tags = Array.isArray(account?.cnblogsTags) ? account.cnblogsTags : []
        } else if (platform === 'juejin') {
          args.categoryId = item.suggestedCategoryId || account?.juejinCategoryId || ''
          args.tagIds = Array.isArray(item.suggestedTagIds) && item.suggestedTagIds.length
            ? item.suggestedTagIds
            : Array.isArray(account?.juejinTagIds) ? account.juejinTagIds : []
          if (!args.tagIds.length) {
            const tagIds = window.prompt('请输入已核对的掘金官方标签 ID，多个 ID 用英文逗号分隔。', '')
            if (!tagIds?.trim()) return
            args.tagIds = tagIds.split(',').map(value => value.trim()).filter(Boolean)
          }
        }
        await workspace(`create_${prefix}_publish_job`, args)
        await refreshChannel(platform)
      })
      const confirmPublic = (job, platform) => run(async () => {
        const prefix = { cnblogs: 'cnblogs', juejin: 'juejin' }[platform]
        if (!prefix) return
        const account = accounts.find(candidate => candidate.id === publishAccountId)
        if (!window.confirm(`${copy.confirmSubmit}\n${platform} · ${account?.displayName || publishAccountId}\n${job.title || job.id}\n${job.remoteUrl || ''}`)) return
        await workspace(`confirm_${prefix}_publish`, { jobId: job.id, confirmed: true })
        await refreshChannel(platform)
      })
      const correctJob = (job, platform) => run(async () => {
        const status = window.prompt(platform === 'wechat_official' ? copy.wechatCorrectionPrompt : copy.correctionPrompt, '')
        const allowed = platform === 'wechat_official' ? ['draft_ready', 'published', 'failed', 'cancelled'] : ['published', 'failed', 'cancelled']
        if (!status || !allowed.includes(status.trim())) return
        const reason = window.prompt(copy.correctionReason, '')
        if (!reason?.trim()) return
        const account = accounts.find(candidate => candidate.id === publishAccountId)
        let mediaId
        if (platform === 'wechat_official' && status.trim() === 'draft_ready') {
          mediaId = window.prompt(copy.wechatMediaIdPrompt, '')
          if (!mediaId?.trim()) return
        }
        if (!window.confirm(`${copy.correctJob}\n${platform} · ${account?.displayName || publishAccountId}\n${job.title || job.id}\n${status.trim()}\n${reason.trim()}`)) return
        const prefix = { cnblogs: 'cnblogs', juejin: 'juejin', wechat_official: 'wechat', '51cto': '51cto' }[platform]
        const args = { jobId: job.id, reason: reason.trim(), confirmed: true }
        if (platform === 'wechat_official') {
          args.wechatCorrectionStatus = status.trim()
          if (mediaId) args.wechatDraftMediaId = mediaId.trim()
        } else args.correctionStatus = status.trim()
        await workspace(`correct_${prefix}_publish_status`, args)
        await refreshChannel(platform)
      })
      const retryJob = (job, platform) => run(async () => {
        if (platform !== '51cto') return
        const account = accounts.find(candidate => candidate.id === publishAccountId)
        if (!window.confirm(`${copy.retryJob}\n51CTO · ${account?.displayName || publishAccountId}\n${job.title || job.id}\n${job.remoteUrl || ''}`)) return
        await workspace('retry_51cto_publish', { jobId: job.id, confirmed: true })
        await refreshChannel(platform)
      })
      const actionButton = (label, action, disabled = false) => h('button', { type: 'button', onClick: action, disabled: busy || disabled, style: { margin: '3px' } }, label)
      const nav = h('nav', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', borderBottom: '1px solid var(--dsw-alias-border-subtle)', paddingBottom: 10, marginBottom: 12 } },
        ...[['articles', copy.articles], ['projects', copy.projects], ['publishing', copy.publishing]].map(([key, label]) => h('button', { key, type: 'button', onClick: () => setSection(key), 'aria-pressed': section === key }, label)),
        actionButton(copy.refresh, () => run(refresh)), actionButton(copy.settings, onSettings))
      const list = section === 'articles'
        ? h('aside', { style: { minWidth: 220, maxWidth: 280, overflowY: 'auto' } }, actionButton(copy.create, () => { setCreateValue(''); setCreateDialog('article') }), ...(articles.length
          ? articles.map(item => h('button', { key: item.relativePath, type: 'button', onClick: () => openArticle(item.relativePath), style: { display: 'block', width: '100%', textAlign: 'left', margin: '6px 0' } }, item.title || item.relativePath))
          : [h('p', { key: 'empty' }, loadError ? copy.emptySource : copy.emptyArticles)]))
        : section === 'projects'
          ? h('aside', { style: { minWidth: 220, maxWidth: 280, overflowY: 'auto' } }, actionButton(copy.createProject, () => { setCreateValue(''); setCreateDialog('project') }), ...(projects.length
            ? projects.map(item => h('button', { key: item.id, type: 'button', onClick: () => openProject(item), style: { display: 'block', width: '100%', textAlign: 'left', margin: '6px 0' } }, item.title || item.topic))
            : [h('p', { key: 'empty' }, copy.emptyProjects)]))
          : null
      let body = h('p', null, copy.noSelection)
      if (section === 'articles' && article) body = h('section', { style: { minWidth: 0, flex: 1 } },
        h('p', null, article.relativePath), actionButton(copy.edit, () => setMode('edit')), actionButton(copy.preview, () => setMode('preview')),
        mode === 'edit' ? h('textarea', { value: markdown, onChange: e => setMarkdown(e.target.value), rows: 24, style: { width: '100%', fontFamily: 'monospace' } }) : h('pre', { style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, markdown),
        actionButton(copy.save, saveArticle, versionConflict),
        versionConflict ? actionButton(copy.reload, reloadArticle) : null,
        actionButton(copy.archive, archiveArticle, versionConflict))
      if (section === 'projects' && project) body = h('section', { style: { minWidth: 0, flex: 1 } },
        h('h3', null, project.title || project.topic), h('p', null, `${copy.context}: ${JSON.stringify(project.context?.summary || project.context || '')}`),
        h('button', { type: 'button', onClick: () => void handoff() }, copy.writingHandoff),
        h('h4', null, copy.brief),
        ...['objective', 'audience', 'angle', 'sourceNotes'].map(key => h('label', { key, style: { display: 'grid', gap: 6, margin: '8px 0' } },
          h('span', null, copy[key]),
          h('textarea', { value: brief?.[key] ?? '', onChange: e => setBrief({ ...brief, [key]: e.target.value }), rows: key === 'sourceNotes' ? 5 : 2, style: { width: '100%' } }))),
        actionButton(copy.saveBrief, () => run(async () => { const saved = await workspace('save_project_brief', { projectId: project.id, topic: brief?.topic || project.topic, objective: brief?.objective || '', audience: brief?.audience || '', angle: brief?.angle || '', sourceNotes: brief?.sourceNotes || '' }); setBrief(saved); setMessage(copy.saved) })),
        h('h4', null, copy.outline), h('textarea', { value: outline?.markdown ?? '', onChange: e => setOutline({ ...outline, markdown: e.target.value }), rows: 10, style: { width: '100%' } }),
        actionButton(copy.saveOutline, () => run(async () => { const saved = await workspace('save_project_outline', { projectId: project.id, outlineMarkdown: outline?.markdown || '', saveAsDraft: true }); setOutline(saved); setMessage(copy.saved) })))
      if (section === 'publishing') {
        const account = accounts.find(item => item.id === publishAccountId)
        const channelReady = channelWriteReady[account?.platform] === true
        body = h('section', { style: { minWidth: 0, flex: 1 } },
          h('label', null, copy.account, h('select', { value: publishAccountId, onChange: e => { setPublishAccountId(e.target.value); setChannelData({ drafts: [], jobs: [] }); const next = accounts.find(item => item.id === e.target.value); void run(() => refreshChannel(next?.platform)) } },
            h('option', { value: '' }, copy.chooseAccount), ...accounts.map(item => h('option', { key: item.id, value: item.id }, `${item.displayName} (${item.platform})`)))),
          account ? h('div', null,
            h('p', { role: 'status' }, copy.channelUnverified),
            h('p', null, `${copy.accountDetails}: ${account.displayName} (${account.platform}) · ${copy.credentialState}: ${account.credentialsConfigured ? copy.configured : copy.notConfigured}`),
            h('details', null, h('summary', null, copy.platformOptions), h('pre', { style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, JSON.stringify(Object.fromEntries(['profile', 'cnblogsCategories', 'cnblogsTags', 'fiftyoneCtoPidOptions', 'fiftyoneCtoCateOptions', 'fiftyoneCtoCateOptionsByPid'].filter(key => account[key] !== undefined).map(key => [key, account[key]])), null, 2))),
            actionButton(copy.refresh, () => run(() => refreshChannel(account.platform))),
            actionButton(copy.createChannelDraft, () => startChannel(account.platform, account.id), !article || !channelReady),
            h('h4', null, copy.drafts), ...(channelData.drafts.length ? channelData.drafts.map(item => h('article', { key: item.id, style: { padding: 8, borderBottom: '1px solid var(--dsw-alias-border-subtle)' } },
              h('strong', null, item.title || item.id), h('p', null, `${copy.status}: ${item.status || '—'}`),
              h('p', null, `${copy.accountDetails}: ${item.accountId || account.displayName} · ${account.platform}`),
              item.platformOptions ? h('p', null, `${copy.platformOptions}: ${JSON.stringify(item.platformOptions)}`) : null,
              h('details', null, h('summary', null, copy.viewDraft), h('pre', { style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 360, overflow: 'auto' } }, item.markdown || item.content || item.body || copy.bodyUnavailable)),
              actionButton(copy.approve, () => approveDraft(item, account.platform), !channelReady || !['cnblogs','juejin','51cto'].includes(account.platform)),
              actionButton(copy.submit, () => submitDraft(item, account.platform), !channelReady || !['cnblogs','juejin'].includes(account.platform)))) : [h('p', { key: 'empty-drafts' }, copy.emptyDrafts)]),
            h('h4', null, copy.jobs), ...(channelData.jobs.length ? channelData.jobs.map(item => h('article', { key: item.id, style: { padding: 8, borderBottom: '1px solid var(--dsw-alias-border-subtle)' } },
              h('strong', null, item.title || item.id), h('p', null, `${copy.status}: ${item.status || item.lifecycleStatus || '—'}`),
              h('p', null, `${copy.accountDetails}: ${accounts.find(candidate => candidate.id === item.accountId)?.displayName || item.accountId || account.displayName} · ${account.platform}`),
              item.receipt ? h('p', null, `${copy.receipt}: ${JSON.stringify(item.receipt)}`) : null,
              item.statusNote ? h('p', null, item.statusNote) : null,
              item.remoteUrl ? h('a', { href: item.remoteUrl, target: '_blank', rel: 'noreferrer' }, item.remoteUrl) : null,
              item.error || item.errorMessage ? h('p', { role: 'alert' }, String(item.error || item.errorMessage)) : null,
              ['draft_created', 'draft_ready'].includes(item.status) && ['cnblogs', 'juejin'].includes(account.platform)
                ? actionButton(copy.confirmPublic, () => confirmPublic(item, account.platform), !channelReady)
                : null,
              account.platform === 'wechat_official' && ['draft_ready', 'browser_editing', 'failed'].includes(item.status)
                ? actionButton(copy.openWechat, () => run(async () => { await workspace('open_wechat_manual_publish', { jobId: item.id }); await refreshChannel(account.platform) }), !channelReady)
                : null,
              account.platform === '51cto' && item.status === 'failed'
                ? actionButton(copy.retryJob, () => retryJob(item, account.platform), !channelReady)
                : null,
              ['needs_manual_reconciliation', 'needs_manual_verification'].includes(item.status) || (account.platform === 'wechat_official' && item.status === 'browser_editing')
                ? actionButton(copy.correctJob, () => correctJob(item, account.platform), !channelReady)
                : null)) : [h('p', { key: 'empty-jobs' }, copy.emptyJobs)]))
            : h('p', null, accounts.length ? copy.chooseAccount : copy.noAccounts))
      }
      return h('div', { style: { minHeight: 520 } }, h('h3', null, copy.workspace), nav,
        loadError ? h('p', { role: 'alert' }, copy.emptySource) : null,
        message ? h('p', { role: 'status' }, message) : null,
        busy ? h('p', { role: 'status' }, copy.working) : null,
        createDialog ? h('div', { role: 'presentation', style: { position: 'fixed', inset: 0, zIndex: 1000, display: 'grid', placeItems: 'center', background: 'rgba(0, 0, 0, 0.55)' } },
          h('form', { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'contentferry-create-title', onSubmit: submitCreation, style: { width: 'min(460px, calc(100vw - 32px))', padding: 20, borderRadius: 8, background: 'var(--dsw-alias-bg-elevated, #202124)', boxShadow: '0 12px 40px rgba(0,0,0,.35)' } },
            h('h3', { id: 'contentferry-create-title' }, createDialog === 'article' ? copy.title : copy.topic),
            h('label', { style: { display: 'grid', gap: 8 } },
              h('span', null, createDialog === 'article' ? copy.title : copy.topic),
              h('input', { autoFocus: true, required: true, value: createValue, onChange: event => setCreateValue(event.target.value), maxLength: 200, style: { width: '100%' } })),
            h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 } },
              h('button', { type: 'button', onClick: () => { setCreateDialog(null); setCreateValue('') } }, copy.cancel),
              h('button', { type: 'submit', disabled: busy || !createValue.trim() }, copy.createConfirm)))) : null,
        h('div', { style: { display: 'flex', gap: 16, minHeight: 420 } }, list, h('div', { style: { minWidth: 0, flex: 1 } }, body)))
    }

    function WorkspaceSettings({ t, useWorkspaceSettings, mutate, credentials, workspace, handoffWriting, onSettings }) {
      const snapshot = useWorkspaceSettings(value => value)
      const [section, setSection] = React.useState('workspace')
      const values = snapshot.value || {}
      const [draft, setDraft] = React.useState(values)
      const [status, setStatus] = React.useState('')
      const [sourceStatus, setSourceStatus] = React.useState('')
      const [sourcePreview, setSourcePreview] = React.useState(null)
      const [connectConfirmation, setConnectConfirmation] = React.useState(false)
      const [accountId, setAccountId] = React.useState('')
      const [credentialKind, setCredentialKind] = React.useState('app_id')
      const [credentialValue, setCredentialValue] = React.useState('')
      const [credentialStatus, setCredentialStatus] = React.useState('')
      React.useEffect(() => { setDraft(values); setStatus(''); setSourcePreview(null); setSourceStatus('') }, [snapshot.revision])
      const edit = (key) => (event) => {
        setDraft((current) => ({ ...current, [key]: event.target.value }))
        if (['dataDirectory', 'workspaceId', 'contentSourceDirectory', 'contentSourceType'].includes(key)) {
          setSourcePreview(null)
          setSourceStatus('')
        }
      }
      const save = async (event) => {
        event.preventDefault()
        if (!snapshot.writable || snapshot.revision === undefined) return
        setStatus('saving')
        const fields = ['dataDirectory', 'workspaceId', 'contentSourceDirectory', 'contentSourceType']
        const operations = fields.map((field) => ({ op: 'set', path: [field], value: String(draft[field] ?? '') }))
        try {
          const accepted = await mutate(operations, snapshot.revision)
          setStatus(accepted ? 'saved' : 'failed')
        } catch {
          setStatus('failed')
        }
      }
      const saveCredential = async (event) => {
        event.preventDefault()
        const normalizedId = accountId.trim().toUpperCase().replaceAll('-', '')
        if (!/^[0-9A-F]{32}$/u.test(normalizedId) || !credentialValue) return setCredentialStatus('failed')
        setCredentialStatus('saving')
        const ref = `CONTENTFERRY_${normalizedId}_${credentialKind.toUpperCase()}`
        try {
          const result = await credentials.set(ref, credentialValue)
          setCredentialValue('')
          setCredentialStatus(result && result.ok === false ? 'failed' : 'saved')
        } catch {
          setCredentialStatus('failed')
        }
      }
      const sourceSettingsChanged = ['dataDirectory', 'workspaceId', 'contentSourceDirectory', 'contentSourceType']
        .some(field => String(draft[field] ?? '') !== String(values[field] ?? ''))
      const sourcePreviewSummary = () => t('sourcePreviewSummary')
        .replace('{articles}', String(sourcePreview?.articleCount ?? 0))
        .replace('{pages}', String(sourcePreview?.sitePageCount ?? 0))
      const previewContentSource = async () => {
        if (sourceSettingsChanged || !String(draft.contentSourceDirectory ?? '').trim()) {
          setSourcePreview(null)
          setSourceStatus('sourceNeedsSavedSettings')
          return
        }
        setSourceStatus('sourcePreviewing')
        try {
          setSourcePreview(await workspace('preview_content_source'))
          setSourceStatus('previewed')
        } catch (error) {
          setSourcePreview(null)
          setSourceStatus(error instanceof Error ? error.message : 'sourcePreviewFailed')
        }
      }
      const connectContentSource = async () => {
        if (!sourcePreview || sourceSettingsChanged) return
        setConnectConfirmation(true)
      }
      const confirmContentSourceConnection = async () => {
        if (!sourcePreview || sourceSettingsChanged) return
        setConnectConfirmation(false)
        setSourceStatus('sourceConnecting')
        try {
          await workspace('connect_content_source', { confirmed: true })
          setSourceStatus('sourceConnected')
          setSourcePreview(null)
          setSection('workspace')
        } catch (error) {
          setSourceStatus(error instanceof Error ? error.message : 'sourcePreviewFailed')
        }
      }
      if (section === 'workspace') return h(ArticleWorkspace, { t, workspace, handoffWriting, onSettings: () => setSection('settings') })
      if (snapshot.status !== 'ready' || !snapshot.writable) return h('div', null,
        h('button', { type: 'button', onClick: () => setSection('workspace') }, workspaceText[document.documentElement.lang?.startsWith('zh') ? 'zh' : 'en'].workspace),
        h('p', { role: 'status' }, t('readOnly')))
      const field = (key, type = 'text') => h('label', { style: { display: 'grid', gap: 6, margin: '14px 0' } },
        h('span', null, t(key)),
        h('input', { type, value: String(draft[key] ?? ''), onChange: edit(key), disabled: status === 'saving' }),
        ['dataDirectory', 'contentSourceDirectory'].includes(key)
          ? h('small', { style: { color: 'var(--dsw-alias-label-secondary)' } }, t(key === 'dataDirectory' ? 'dataDirectoryHint' : 'contentSourceHint'))
          : null)
      return h('div', null,
        h('button', { type: 'button', onClick: () => setSection('workspace') }, workspaceText[document.documentElement.lang?.startsWith('zh') ? 'zh' : 'en'].workspace),
        h('div', { style: { maxWidth: 620, display: 'grid', gap: 16 } },
        h('form', { onSubmit: save, style: { display: 'grid', gap: 8 } },
        h('h3', null, t('settingsTitle')),
        field('dataDirectory'),
        field('workspaceId'),
        field('contentSourceDirectory'),
        h('label', { style: { display: 'grid', gap: 6, margin: '14px 0' } },
          h('span', null, t('sourceType')),
          h('select', { value: draft.contentSourceType || 'vitepress', onChange: edit('contentSourceType'), disabled: status === 'saving' },
            h('option', { value: 'vitepress' }, t('vitepress')),
            h('option', { value: 'plain' }, t('plain')))),
        h('button', { type: 'submit', disabled: status === 'saving' }, t(status === 'saving' ? 'saving' : 'save')),
        status && status !== 'saving' ? h('p', { role: 'status' }, t(status)) : null),
        h('section', { style: { borderTop: '1px solid var(--dsw-alias-border-subtle)', paddingTop: 16 } },
          h('h4', null, t('contentSourceDirectory')),
          h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
            h('button', { type: 'button', onClick: previewContentSource, disabled: sourceStatus === 'sourcePreviewing' || sourceStatus === 'sourceConnecting' || sourceSettingsChanged || !String(draft.contentSourceDirectory ?? '').trim() }, t(sourceStatus === 'sourcePreviewing' ? 'sourcePreviewing' : 'previewContentSource')),
            h('button', { type: 'button', onClick: connectContentSource, disabled: !sourcePreview || sourceSettingsChanged || sourceStatus === 'sourceConnecting' }, t(sourceStatus === 'sourceConnecting' ? 'sourceConnecting' : 'connectContentSource'))),
          sourcePreview ? h('div', { role: 'status' },
            h('p', null, sourcePreviewSummary()),
            Array.isArray(sourcePreview.warnings) && sourcePreview.warnings.length ? h('ul', null, ...sourcePreview.warnings.map((warning, index) => h('li', { key: index }, warning))) : null,
            Array.isArray(sourcePreview.items) && sourcePreview.items.length ? h('ul', null, ...sourcePreview.items.slice(0, 20).map(item => h('li', { key: item.relativePath }, `${item.title || item.relativePath} · ${item.relativePath}`))) : null) : null,
          sourceStatus && !['sourcePreviewing', 'sourceConnecting', 'previewed'].includes(sourceStatus) ? h('p', { role: 'status' }, ['sourceNeedsSavedSettings', 'sourceConnected'].includes(sourceStatus) ? t(sourceStatus) : sourceStatus) : null),
        connectConfirmation ? h('div', { role: 'presentation', style: { position: 'fixed', inset: 0, zIndex: 1100, display: 'grid', placeItems: 'center', background: 'rgba(0, 0, 0, 0.55)' } },
          h('section', { role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'contentferry-connect-source-title', style: { width: 'min(520px, calc(100vw - 32px))', padding: 20, borderRadius: 8, background: 'var(--dsw-alias-bg-elevated, #202124)', boxShadow: '0 12px 40px rgba(0,0,0,.35)' } },
            h('h3', { id: 'contentferry-connect-source-title' }, t('connectContentSource')),
            h('p', null, t('sourceConnectConfirm')),
            h('p', null, String(draft.contentSourceDirectory ?? '')),
            h('p', null, sourcePreviewSummary()),
            h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 } },
              h('button', { type: 'button', onClick: () => setConnectConfirmation(false) }, t('cancel')),
              h('button', { type: 'button', onClick: confirmContentSourceConnection }, t('connectContentSource'))))) : null,
        h('form', { onSubmit: saveCredential, style: { display: 'grid', gap: 8, borderTop: '1px solid var(--dsw-alias-border-subtle)', paddingTop: 16 } },
          h('h3', null, t('credentialTitle')),
          h('label', { style: { display: 'grid', gap: 6 } }, h('span', null, t('accountId')), h('input', { value: accountId, onChange: event => setAccountId(event.target.value), autoComplete: 'off' })),
          h('label', { style: { display: 'grid', gap: 6 } }, h('span', null, t('credentialKind')), h('select', { value: credentialKind, onChange: event => setCredentialKind(event.target.value) },
            ...[['app_id','appId'],['app_secret','appSecret'],['callback_token','callbackToken'],['username','username'],['api_key','apiKey'],['juejin_cookie','juejinCookie'],['juejin_aid','juejinAid'],['juejin_uuid','juejinUuid'],['fiftyone_cto_cookie','fiftyoneCtoCookie']].map(([value,label]) => h('option', { key: value, value }, t(label))))),
          h('label', { style: { display: 'grid', gap: 6 } }, h('span', null, t('credentialValue')), h('input', { type: 'password', value: credentialValue, onChange: event => setCredentialValue(event.target.value), autoComplete: 'new-password', disabled: credentialStatus === 'saving' })),
          h('small', { style: { color: 'var(--dsw-alias-label-secondary)' } }, t('credentialHint')),
          h('button', { type: 'submit', disabled: credentialStatus === 'saving' || !snapshot.writable }, t(credentialStatus === 'saving' ? 'credentialSaving' : 'saveCredential')),
          credentialStatus && credentialStatus !== 'saving' ? h('p', { role: 'status' }, t(credentialStatus === 'saved' ? 'credentialSaved' : 'credentialFailed')) : null)))
    }

    function WritingHint({ t }) {
      return h('span', {
        role: 'status',
        style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' },
      }, t('composerHint'))
    }

    return {
      inject: ['slots', 'locale', 'configForms', 'remote', 'remote.credentials', 'uiWorkspace'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(namespace, { zh: { ...zh, ...zhSettings }, en: { ...en, ...enSettings } }), 'contentferry-plugin: locale')
        const t = ctx.locale.bind(namespace)
        const workspaceSettings = ctx.configForms.get('contentferry')
        let workspaceNamespace
        const workspaceRemoteReady = ctx.remote.$mount({ package: hostPluginId, descriptors: [workspaceDescriptor] }).then(dispose => {
          const workspaceScope = ctx.inject(['remote.contentferryWorkspace'], remoteCtx => {
            workspaceNamespace = remoteCtx.remote.contentferryWorkspace
          })
          return Promise.resolve(workspaceScope).then(() => ({ dispose, workspaceScope }))
        })
        void workspaceRemoteReady.catch(() => undefined)
        ctx.effect(() => () => {
          void workspaceRemoteReady.then(async ({ dispose, workspaceScope }) => {
            await workspaceScope.dispose()
            await dispose()
          }).catch(() => undefined)
        }, 'contentferry-plugin: workspace Remote')
        const invokeWorkspace = async (action, payload = {}) => {
          await workspaceRemoteReady
          const result = await workspaceNamespace.execute(action, JSON.stringify(payload))
          if (!result.ok) throw new Error(result.error?.message || '文渡工作区请求失败。')
          if (typeof result.value !== 'string') throw new Error('文渡工作区响应格式无效。')
          try { return JSON.parse(result.value) }
          catch { throw new Error('文渡工作区响应无法解析。') }
        }
        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config', key: bundle, locale: namespace,
          inject: () => ({ hooks: { workspaceSettings, credentials: ctx.remote.credentials }, mutate: workspaceSettings.mutate.bind(workspaceSettings), workspace: invokeWorkspace, handoffWriting: prompt => ctx.uiWorkspace.startSession(undefined, { prompt }) }),
        }, WorkspaceSettings))
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: '@contentferry/deepseek-harness-plugin',
          order: 5,
        }, () => h(WritingHint, { t })))
      },
    }
  },
})
