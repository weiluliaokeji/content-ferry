## Why

文渡当前将核心写作、账号、持久化与发布能力交付在 Electron 应用中，deepseek harness 用户因此必须额外安装和运行文渡才能使用这些能力。将文渡能力作为 harness 插件提供，可以让 harness 成为完整的创作与发布入口，同时保留 Electron 作为可选客户端，并让两种入口访问同一份文章与业务数据。

## What Changes

- 将研究、内容管理、账号配置、渠道适配和发布状态等领域能力从 Electron 生命周期与 UI 中解耦，使其可以在没有 Electron 的情况下运行。
- 提供可安装的 deepseek harness 插件，为用户提供文章生产、管理、审核和多渠道发布能力。文章生成直接使用 harness 现有的写作智能体编排；首期不迁移文渡研究工作流，也不迁移或强制加载文渡现有写作技能。研究流程和写作技能的后续迁移都另行评估。
- 在 Harness 内提供完整的文渡文章工作区，覆盖文章与项目浏览、创建、编辑、Markdown 保存、写作上下文、渠道稿审核及发布任务查看和控制；用户无需切换到 Electron 完成已支持流程。
- 保留用户对文章的审核权和对外发布的显式确认；插件提供文章上下文、保存和发布能力，不覆盖 harness 的写作智能体编排。
- 让 Electron 成为可选客户端，并支持与 harness 插件共享用户选择的 Markdown 文章库及受支持的配置和业务状态。
- 为共享数据库、凭据加密、浏览器会话、并发访问、数据迁移和恢复定义唯一权威与兼容策略；不得通过复制明文凭据或让多个客户端无协调地迁移数据库实现“共享”。
- 分阶段迁移既有功能和平台连接器；首期研究任务、来源管理和审核仍由 Electron 提供。在迁移完成前明确标注插件的支持范围，不能把未迁移能力展示为可用。

## Capabilities

### New Capabilities
- `harness-contentferry-client`: 无需安装 Electron 即可通过 deepseek harness 插件使用文渡创作和发布能力，并允许 Electron 作为可选客户端接入同一核心能力。
- `shared-contentferry-data`: 支持 harness 插件与可选 Electron 客户端共享 Markdown 文章库、配置及受支持的持久化业务状态，并安全处理凭据、升级和并发访问。

### Modified Capabilities

## Impact

- ContentFerry 核心服务、文章与研究工作流、技能加载、平台账号和凭据、发布连接器与任务生命周期、数据库迁移、文件数据目录及 Electron 客户端接线。
- 在 ContentFerry 公共仓库中实现并维护 deepseek harness 插件及其 Host/Client 扩展；DeepSeek Harness 仓库作为本地集成验证目标，不承载本插件的源码。
- 需要评估现有 Electron `safeStorage` 凭据实现和 SQLite/WAL 生命周期，制定不要求 Electron 安装的安全替代方案及旧数据迁移路径。
- 不假设新增平台依赖或改变各平台现有的最终发布确认与回执语义。
