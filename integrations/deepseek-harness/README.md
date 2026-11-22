# 文渡 DeepSeek Harness 插件（开发中）

此目录是 ContentFerry 公共仓库中的 DeepSeek Harness 插件实现。当前是开发预览。插件 npm tarball 已在本地 DeepSeek Harness `0.2.1-rc.2` 隔离 profile 中通过 Harness 插件管理器安装并激活；组合 smoke 使用 Harness 原生 AgentLoop 和确定性模拟模型读取项目上下文、调用插件创建 Markdown 文章，并覆盖版本冲突恢复、账号选项、运行时中断后下一次用户操作重连，以及 Electron 身份与 Harness 工具间文章/项目/账号/发布任务状态共享。Client DOM smoke 现覆盖文章列表和编辑、表单创建文章与项目、版本冲突重读、未保存正文的新会话交接、项目简报/提纲、渠道错误保留，以及文章源目录预览、结果展示和明确确认接入；真实 Harness 窗口中的完整工作区操作仍待隔离桌面 profile 验收。故障中的写操作会返回错误，不会自动重放。真实模型写作、Electron UI、Harness-first 下 Electron 旧界面兼容及各发布渠道仍未完成组合验收。

## 当前已接入

- 使用 Harness 自身的写作智能体；不会加载文渡内置写作技能。
- 通过独立 Windows 子进程启动或发现文渡本地运行时，再注册文渡工具；关闭/卸载插件不会直接关闭已启动的运行时。
- 插件源码现包含微信公众号草稿、人工后台发布入口和可选 API 提交，以及博客园、掘金和 51CTO 的渠道稿、审核、任务、确认/重试、回执或校正运行时 API 与 Harness 工具；渠道稿直接取已保存 Markdown，不调用文渡写作技能或文渡模型。微信默认由插件打开官方后台并显示任务选项，由用户完成登录、草稿核对、手机预览、页面设置和最终发布，再记录人工核实结果；插件不会自动点击微信发布按钮或默认使用 API 公开提交。任务复用共享运行时的渠道服务。**这些切片仍处于实现和验收阶段，不能作为已支持或可用于生产的发布能力。**这些渠道的 Harness 流程都尚未完成真实组合验收；首期不提供 CSDN 账号录入或发布工具，但可保留既有账号记录。
- 其余工具开发能力包含运行状态、数据库升级只读预览与明确确认、Markdown 目录只读预览与确认接入、账号列表/账号记录创建/名称及平台标识更新/明确确认后删除/账号写作资料和平台选项更新、从 Harness 安全凭据保险库向运行时导入账号凭据、文章列表、项目列表与写作上下文读取、创作简报/提纲读写、文章创建/读取/保存/归档和项目记录创建。首期不迁移研究任务和资料管理；请求研究、续跑或审核资料时，Harness 插件不会创建研究任务、登记来源或修改审核状态。
- Client 扩展提供可从插件配置入口打开的文章工作区，包括文章/项目列表、通过表单新建文章和项目（新建项目时由运行时创建关联 Markdown 文章）、Markdown 编辑与预览、项目简报/提纲、版本冲突重读和将当前上下文放入 Harness 新会话输入框。创建流程使用插件内表单，不依赖浏览器阻塞式 prompt。渠道任务面板显示账号、平台选项、渠道稿、任务状态、回执、远端链接和错误；界面已接入审核/创建平台草稿、最终公开确认、微信人工后台处理、状态校正及 51CTO 安全重试入口。所有渠道写操作仍按支持矩阵锁定，真实 Harness 与平台验收完成后才可开放。
- 支持配置数据目录、工作区 ID、可选 Markdown 内容目录和内容源类型。设置页要求先保存目录配置，再点击“预览文章目录”查看扫描数量、文章路径和警告，之后点击“确认并接入目录”并确认系统提示；接入前不会把候选目录设为正式文章源。
- 插件启动时检查运行时协议与数据库 schema 兼容性；`status` 会同时返回运行时健康状态和兼容性报告，`check_compatibility` 可单独检查。遇到不兼容版本时，插件会给出原因并拒绝继续执行操作。

文章保存和归档使用版本校验，检测到文章在其它位置被修改时需要重新读取并合并或重新确认。Harness 写作上下文不包含文渡研究来源；用户可以自行在项目简报中写入背景资料，这些内容仍是用户提供的备注，不代表文渡已核验来源。首期研究任务、资料登记与审核继续留在 Electron 工作流，Harness 插件不会修改其状态。凭据表单把密码写入 Harness 凭据保险库；导入操作不接受密码参数，成功写入运行时 DPAPI 保险库后会清理 Harness 临时副本。凭据录入/导入和博客园发布工具仍是开发预览，尚未完成真实宿主组合验收。创建博客园任务会立即调用平台创建私密草稿，因此需要针对具体渠道稿和账号的明确确认；公开操作还要求针对具体任务的最终确认。若任务结果待人工核对，不得直接重试；先核实并校正状态，确认未公开后会复用现有远端草稿。

## 版本支持矩阵

| Harness / 插件版本 | 当前状态 | 已验收范围 | 尚未开放或尚未验收 |
|---|---|---|---|
| Harness `0.2.1-rc.2` / 插件 `0.1.0` | 开发预览，不作为正式发布支持版本 | 隔离 profile 中 npm tarball 安装/激活与 Host 启动；真实 Host `ToolRuntime` 注册和调用；原生 `AgentLoop` 使用 ContentFerry 工具读取项目上下文并创建 Markdown 文章（使用确定性模拟模型，不代表真实模型效果）；文章版本冲突恢复；Client DOM smoke 覆盖文章列表/编辑、表单创建文章与项目、冲突重读、未保存正文交接、项目上下文/提纲、文章源预览与确认接入、渠道错误保留和未验收写控件禁用；设置组件 DOM 验证工作区保存、凭据安全暂存、错误提示和重试入口；无凭据账号创建和平台选项保存；运行时中断后显式重连且不重放失败写入；同一隔离运行时中 Harness 与 Electron 身份间文章/项目/账号选项/发布任务状态共享 | Harness 桌面文章工作区及文章源连接流程实际操作；真实模型写作效果；Electron UI 与 Harness UI 跨端验收；凭据录入/导入真实组合验收；微信 API、博客园、掘金和 51CTO 发布渠道组合验收；研究流程首期不迁移；首期不提供 CSDN 账号录入或发布工具 |

本文档只把实际完成的场景标为已验收。源代码中已有的文章、项目和账号工具，在端到端验收完成前仍属开发能力。

## 构建与检查

在 ContentFerry 仓库根目录运行：

```powershell
npm run build:harness-plugin
npm run verify:harness-compat -- "D:\Workbench\playground\deepseek-harness"
npm run verify:harness-client-ui -- --harness-root "D:\Workbench\playground\deepseek-harness" --plugin ".cache\dsh-harness-packed-20261024\profiles\harness-packed\node_modules\@contentferry\deepseek-harness-plugin"
```

构建会把宿主无关运行时编译到 `runtime-lib/`，该目录是生成文件，不提交到 Git；插件发布包会包含这些运行时文件。从 ContentFerry 仓库使用 Harness checkout 自带的 Cordis、AgentLoop、SystemPrompt 和 ToolRuntime，可执行插件组合烟测：`npm run verify:harness-tool-runtime -- "D:\\Workbench\\playground\\deepseek-harness" "<profile>\\node_modules\\@contentferry\\deepseek-harness-plugin" "integrations\\deepseek-harness"`。该检查将当前源码临时装入隔离 profile，复用该 profile 的 Harness Node 依赖，并以临时数据目录启动运行时；通过确定性模拟模型驱动 Harness 原生 AgentLoop 读取项目上下文、调用文渡工具创建 Markdown 文章，再验证工具注册、文章目录确认、版本冲突恢复、账号设置及 Harness/Electron 身份之间文章、项目、账号和发布任务状态共享。它也验证运行时重启后由下一次用户操作显式重连，失败写入不会自动重放。`verify:harness-client-ui` 加载指定插件包的 Client 扩展并在浏览器 DOM 中操作真实设置组件，覆盖设置保存、凭据安全暂存、失败提示与重试入口；该检查使用 Harness checkout 的 React/jsdom 依赖，但不启动 Harness 窗口。上述脚本都不修改 Harness checkout。它们不覆盖真实模型生成质量、Harness 桌面 UI、Electron UI 或真实发布渠道。另可用 Harness 自带 Node 对发行插件运行纯运行时 API 冒烟：`npm run verify:harness-node-runtime -- "<profile>\\node_modules\\@contentferry\\deepseek-harness-plugin"`，验证文章与无凭据账号状态跨运行时重启保留。Harness 兼容性检查只读取 Harness checkout，不会安装或修改它。

`verify:harness-client-ui` 加载指定插件包的 Client 扩展并在浏览器 DOM 中操作真实设置组件，覆盖文章源预览/确认接入、设置保存、凭据安全暂存、失败提示与重试入口；该检查使用 Harness checkout 的 React/jsdom 依赖，但不启动 Harness 窗口。上述脚本都不修改 Harness checkout。它们不覆盖真实模型生成质量、Harness 桌面 UI、Electron UI 或真实发布渠道。另可用 Harness 自带 Node 对发行插件运行纯运行时 API 冒烟：`npm run verify:harness-node-runtime -- "<profile>\\node_modules\\@contentferry\\deepseek-harness-plugin"`，验证文章与无凭据账号状态跨运行时重启保留。Harness 兼容性检查只读取 Harness checkout，不会安装或修改它。

安装时 Harness 可能提示批准 `better-sqlite3` 的构建脚本。该本机模块是文渡运行时访问 SQLite 的依赖；请只批准这个依赖并按 Harness 提示重试。拒绝或跳过时插件无法启动。

## 从源码手动安装到 Harness profile

源码启动的 Harness 与桌面安装版按 profile 分别管理插件。当前这台开发机的 `web` profile 只安装了 `dsh-codex-subscription`，不会自动带上文渡插件。安装本地工作区版本时，先在 ContentFerry 根目录构建插件，再关闭正在运行的 Harness 源码进程，并在 Harness checkout 根目录执行：

```powershell
pnpm dsh plugin --profile web add "D:\Workbench\ContentFerry\integrations\deepseek-harness"
```

命令会把本地插件目录安装到 `web` profile，并将插件声明的组合包加入该 profile。安装成功后，用原来的源码启动方式重新启动同一个 `web` profile（例如 `pnpm dsh web`）。如果实际启动的是其他 profile，把 `web` 替换为该 profile 名称。组合包变化在重启后生效。Harness 提示执行 `better-sqlite3` 构建脚本时，需允许该依赖构建；此插件使用它访问本地 SQLite。

以上步骤安装的是 ContentFerry 当前工作树构建出的开发包，不会自动安装到独立桌面包或其它 Harness profile。若在桌面应用中使用，应通过桌面应用管理的 `desktop` profile 安装；不要让源码版和桌面版并发连接同一个文渡数据目录。

## 数据目录说明

`dataDirectory` 默认使用 `%APPDATA%\ContentFerry\data`。插件设置页可配置数据目录、工作区 ID、候选 Markdown 目录和文章源格式。插件首次启动时会在该数据目录启动独立运行时；后续客户端读取经 Windows DPAPI 保护的实例描述并通过回环 API 握手连接。运行时日志位于该目录下的 `runtime-process.log`。遇到既有内部数据库需要升级时，先调用 `preview_database_upgrade` 查看当前与目标 schema 版本，再以 `confirm_database_upgrade` 并设置 `confirmed: true` 进行 Harness 写入确认；暂缓时原数据库不变。候选文章目录须先通过 `preview_content_source` 预览，再通过 `connect_content_source` 明确确认；接入时会再次预览并校验候选路径未变化。`workspaceId` 默认是 `local-default`。未来共享时，Harness 和 Electron 需配置相同的 `dataDirectory`、`workspaceId` 和 Markdown 文章目录；当前 Electron 仍有旧桌面 API 工作流，且 Harness 首先启动时不提供该兼容 API。完成 Electron 工作流迁移和双端验收前，不要让两端并发使用同一数据目录。

Electron 已改为启动或连接独立运行时，并将账号列表/新建/资料/凭据/平台选项、项目列表/读取/创建/简报/提纲、文章目录配置/预览、文章读取/保存/归档，以及 Electron 的研究资料读取/登记/审核/核验状态/合并/拆分接入版本化运行时 API；这些研究入口仍属于 Electron 工作流，Harness 插件首期不提供研究操作。文章保存和归档携带运行时返回的版本指纹，检测到其他客户端或外部编辑器已修改时会拒绝覆盖。联网研究任务执行与恢复、Harness-first 启动所需的 Electron 旧桌面兼容服务和部分 Electron 专属工作流仍未完成迁移。发现旧 `safeStorage` 凭据时会先征求用户确认；用户选择迁移后，运行时先生成数据库备份，再由 Electron 解密并重新保护为当前 Windows 用户 DPAPI 密文。用户可暂缓，旧密文会保留且后台发布/研究任务保持暂停，下次启动可再次确认；无法解密的凭据会保留并提示重新连接。Harness 首先启动时目前只提供版本化插件 API，Electron 其余旧工作流所需的兼容服务尚未接入。因此完整跨客户端启动顺序和工作流共享尚未验收；剩余迁移和双端验收完成前，不要让两端并发使用同一数据目录。

## 当前限制

- 当前本地实际验收覆盖 Harness `0.2.1-rc.2`；其它 Harness 版本仍需通过兼容性检查并完成组合验收。
- 微信公众号草稿及人工后台发布入口、可选 API 提交、博客园、掘金和 51CTO 发布工具源码已接入，但尚未完成真实 Harness/平台验收，仍不列为已支持能力；首期 Harness 插件不提供 CSDN 账号录入或发布工具，既有 CSDN 账号记录可以保留。微信默认由用户在官方后台完成草稿核对、页面选项和最终发布，插件只在核实后记录状态；可选 API 公开提交须针对具体任务明确确认。微信草稿创建响应丢失后，用户可以通过人工校正绑定已在公众号后台核实的草稿 `media_id`，恢复到私密草稿状态；公开发布仍需另行确认。只有核实草稿未创建后才能校正为失败并重试。51CTO 没有私密草稿流程，用户确认创建任务后会立即触发一次发布；结果待人工核实时禁止重试，只有在平台确认未发布并校正为失败后才能重试。凭据录入与导入源码已接入安全通道，但也未通过真实 Harness 组合验收。
- Electron 启动路径和 safeStorage 凭据迁移已经接入共享运行时，但 Harness-first 启动下的旧桌面 API、Electron 专属浏览器自动化和跨客户端工作流共享仍在开发中。
