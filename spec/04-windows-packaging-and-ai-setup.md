# Windows 安装包与 AI 初始化设计

> 状态：Windows x64 的 NSIS 安装包与 Portable EXE 已实现；代码签名、干净机器验收与自动更新仍待完善。

## 1. 普通用户如何安装

一期提供一个 Windows x64 安装程序，例如 `ContentFerry-Setup-0.1.0.exe`。普通用户双击安装即可，不需要自行安装 Node.js、npm、Python、Visual Studio、Docker、WSL、OpenAI SDK 或 Hermes Agent。

安装包内包含：

- Electron 运行时与 ContentFerry 已编译的桌面界面、本地服务；
- 运行所需的 JavaScript 依赖；
- `better-sqlite3` 对应 Electron/Windows x64 的原生模块；
- Windows CLI 终端所需的 `node-pty` N-API 预构建 ConPTY 模块与其 `conpty.dll`、`OpenConsole.exe` 运行文件，解包到 `app.asar.unpacked`；
- OpenAI 官方 Codex SDK 及 SDK 自带的 Windows x64 内部运行组件；
- 数据库迁移、默认配置和应用资源。

这里的“内部运行组件”不是要求用户另行安装 Codex 软件，也不会出现一个需要用户维护的 Codex 应用。它和 SQLite 原生模块一样由安装包随 ContentFerry 一起部署、由 ContentFerry 在后台调用。`npm install`、原生模块重建和安装包构建只发生在开发/发布机器或 CI 中，不发生在最终用户电脑上。编辑器等前端依赖会被编译进应用资源，不以单独 SDK 的形式要求用户配置。

`node-pty` 使用上游提供的 N-API Windows 预构建文件并以未压缩资源随包分发；安装/构建阶段不编译 ConPTY C++ 工程，避免要求开发机配置 Visual Studio Spectre 库。Windows 安装包门禁检查三个必需文件都存在；Electron 44.9.0 启动验证和 Portable 中的真实控制台程序验收负责确认运行兼容性。`postinstall` 和 `rebuild:native` 仍为 `better-sqlite3` 执行 Electron ABI 重建；安装包门禁按打包 Electron 版本验证本机原生模块 ABI 并比对包内二进制哈希。

生产依赖的安全补丁以锁文件固定并在发布前复扫；当前 Undici 8 需要 Node.js 22.19+，须同时验证开发机 Node 与安装包内 Electron 的 Node 运行时满足要求。安全审计使用支持 npm audit 接口的仓库，不能把镜像站不支持审计接口误判为无漏洞。

Hermes Agent 的 `OpenAI Codex` provider 采用了另一条路径：Hermes 自行实现 ChatGPT OAuth、保存和刷新令牌，并直接请求 ChatGPT Codex 后端，因此不需要 Codex CLI 或 SDK 运行组件。该实现更轻，但它依赖的 ChatGPT 后端地址不是面向第三方应用承诺稳定的公开 API。ContentFerry 不应在没有兼容层、回退方案和持续维护承诺的情况下把这条路径作为唯一生产依赖。

一期保留两层选择：

1. 默认稳定路径：使用 OpenAI 官方 Codex SDK；内部运行组件随 ContentFerry 安装包部署，用户无感知、无需另行安装。
2. 实验性轻量路径：参考 Hermes 自行实现 OAuth provider；必须隔离在适配器后，并允许失效时切回官方 SDK。对外发布前需再次确认 OpenAI 的授权与接口政策。

## 2. 数据与升级边界

- 当前开发版默认把内部数据保存在 Electron `userData/data` 目录；在本机对应 `C:\Users\<用户名>\AppData\Roaming\contentferry\data`。其中包括 SQLite 数据库、ContentFerry 内部素材、AI 沙箱和诊断日志。用户单独配置的 VitePress 文章库仍保存在用户选择的原目录，不会复制进系统盘。除 `userData/data` 业务数据外，Electron 的 `userData` 根目录还保存启动定位配置 `app-settings.json`（记录数据目录位置、首次启动标记与 AI 初始化状态）与框架自动维护的运行时文件（`Preferences`、会话存储、缓存、`GPUCache` 等）；这些位于 `userData` 根、不随数据目录迁移，重装或换盘时由本地应用重新生成或重新写入。
- 当前开发版可通过 `CONTENTFERRY_DATA_DIR` 环境变量覆盖内部数据目录，但这不是面向普通用户的最终交互。
- 正式安装版首次启动时提供“使用推荐位置”和“选择其他位置”两个选项。选择其他位置后，数据库、内部素材、日志、缓存和备份都写入该目录；系统盘只保留很小的启动定位配置和 Windows 必需的应用配置。
- 设置页后续允许迁移数据目录。迁移必须在暂停写入后执行“复制到临时目录 → 校验数据库和文件数量 → 原子切换位置 → 保留旧目录供回退”，不得直接移动后立即删除原数据。
- 历史 Windows `safeStorage` 凭据由 Electron 迁移：先尝试 `safeStorage`，对其无法读取的 Chromium `v10` 密文，再使用 Electron `userData/Local State` 中由当前用户 DPAPI 包装的 AES 密钥进行认证解密。只有用户确认迁移后才把凭据重新保护为带格式标记的 Windows DPAPI `CurrentUser` 密文；其他格式、密钥解包失败或认证失败时保留原密文并提示重新连接。DPAPI 密文仍绑定当前 Windows 用户，不能复制到另一台电脑或另一用户后期待自动解密。
- 程序文件安装在 Windows 应用目录；升级不得覆盖文章、数据库、检测结果或账号配置。
- AppSecret、token、Cookie 和 OpenAI 登录凭据不得打入安装包、不得复制到 Git 备份，也不得由开发者预置。
- 只提供稳定版，用户手动触发升级；升级前自动备份数据库和必要文件。
- 自主实践任务表的首个有序迁移在旧数据库首次启动前使用 SQLite `VACUUM INTO` 生成一致性备份，放在所选数据目录的 `backups/` 中；新库与旧库都按同一迁移建立任务表。迁移与版本记录在同一事务内，外键检查失败则停止启动；数据库版本比程序支持的版本新时拒绝写入。回退旧程序须恢复升级前数据库备份，不能直接打开新版库。此项仅覆盖这次任务表升级，不代表完整的升级/一键回退流程已实现。
- 正文深度设置的 v11 修复迁移会先为旧库生成一致性备份，再检查 `content_briefs` 实际列结构；即使迁移台账已记录 v10，只要缺少 `draft_depth_preference` 就会补齐，避免开发版重新生成提纲时报 `no such column`。列和迁移版本在同一事务中提交。
- 后续数据库迁移会先按同样方式备份，再将可可靠归属文章的旧版手动执行记录链接到待核查历史任务；原运行输出、产物、实验观察和授权记录留在旧表，不会转成新结论或重新执行。
- schema v9 数据库迁移会重建内容评审记录表以允许最多 5 轮修订，同时保留既有评审记录；数据库会在迁移前备份，迁移失败则停止开放业务服务。
- schema v13 为正文运行增加独立候选稿表；升级前会在所选数据目录的 `backups/` 生成一致性数据库备份。回退旧版程序时须先关闭文渡并恢复升级前备份，不能让旧版直接写入新 schema。
- schema v14 将遗留结构协调与有序迁移放在一个事务内执行；Electron 或 Harness 首次启动独立运行时时，会在获得数据目录所有权后只读预览现有数据库。只有在 Electron 确认升级，或 Harness 插件先展示 `preview_database_upgrade` 结果再收到 `confirm_database_upgrade` 的明确写入确认后，运行时才创建一致性备份并迁移；暂缓时不改写业务数据库或创建迁移备份。迁移失败时事务回滚并停止开放服务。Electron 首次发现旧凭据时也会先征求用户确认；旧 Chromium `v10` 密文先由 Electron `safeStorage` 解密，若失败则由当前用户 DPAPI 解包 `userData/Local State` 密钥后进行 AES-GCM 认证解密。选择迁移后，运行时先生成一致性备份，再批量重新保护为 DPAPI。用户可暂缓，原密文保留，后台任务保持暂停并可在下次启动再次确认；所有安全解密路径均失败的凭据保留原样并提示重新连接。
- 一键回退保留上一个可用程序版本，并在数据库迁移允许回退时恢复；不可逆迁移必须先完成兼容性预检。
- 首个安装包只支持 Windows x64。Windows ARM64 需要单独构建并验证 Codex 与 SQLite 原生模块。

## 3. 为什么当前电脑没有要求配置 AI

当前开发机此前已经通过 Codex/ChatGPT 登录，OpenAI 官方 Codex SDK 会复用本机已有的 Codex 授权状态，所以 ContentFerry 第一次生成提纲时可以直接调用模型。这只是开发阶段复用了现有登录，不代表 ContentFerry 内置了开发者账号或密钥。

任何安装包都不得携带当前开发机的授权文件。新电脑没有登录状态时，生成请求应被阻止并引导用户完成自己的登录。

## 4. 新电脑首次启动流程

首次启动增加“AI 服务”初始化卡片：

1. 检查安装包中的 Codex 运行文件是否完整；
2. 检查本机是否已经登录 OpenAI Codex；
3. 已登录时显示账号来源为“OpenAI Codex（ChatGPT 登录）”，并允许执行一次最小连接测试；
4. 未登录时显示“登录 OpenAI Codex”按钮，启动官方登录流程，由用户在浏览器中完成登录；
5. 登录完成后重新检查状态并运行最小连接测试；
6. 失败时区分未登录、无 Codex 权限、网络不可用、运行文件损坏和服务暂时不可用，给出对应操作；
7. 用户可以暂时跳过 AI 初始化，继续使用本地文章库和手工编辑能力。

一期不要求用户填写 OpenAI API Key，也不安装 Hermes Agent。后续如果增加平台统一计费的 SaaS 模式，由服务端模型网关处理计费与租户隔离，不能复用单机版用户的本地 Codex 登录。

## 5. 安装包构建方案

采用 Electron 的标准打包工具生成 NSIS 安装程序。发布流水线至少执行：

1. 锁定并安装依赖；
2. 类型检查，并为目标 Electron 版本重建 `better-sqlite3`；
3. 单元测试和生产构建；
4. 打包应用并确保 Codex 可执行文件和原生模块位于 ASAR 外可执行位置；
5. 在一台未安装 Node.js、未安装 Codex CLI 的干净 Windows x64 虚拟机上验证安装；
6. 分别验证“从未登录”“已有 Codex 登录”“断网”“升级”“回退”；
7. 对应用与安装程序进行 Windows 代码签名，再发布稳定版。

本地构建命令按目标选择产物：`npm run dist:portable` 必须显式把 `portable` 目标传给 electron-builder，只生成 Portable EXE；`npm run dist:win` 不限定单一目标，按 Windows 构建配置生成 NSIS 安装包与 Portable EXE。打包时生成一次 UTC 构建时间，产物文件名在语义版本号后附 `YYYYMMDDTHHMMSSZ`；同一构建标识写入包内 `dist/build-info.json`，显示在“关于文渡”，并作为运行日志字段。历史版本产物保留在 `release/`，本次构建报告只列当前构建及目标对应的文件。

### 5.1 GitHub Actions 发布

推送与 `package.json` 版本一致的 `v<版本号>` tag 时，GitHub Actions 在 `windows-latest` 执行完整 `npm run dist:win`，保存绑定 tag、提交和运行次数的候选 artifact。发布 job 在 `release-production` 等待 `weiluliaokeji` 审批后下载同一 artifact，复验环境、批准记录、tag 与文件哈希，不重新构建。先创建草稿并核对远端资产摘要，再公开同名 Release；已有 Release 不自动覆盖。Release 包含 NSIS、Portable EXE、blockmap、SHA-256 校验文件及候选清单。环境需单独配置且禁止绕过；完整步骤见 [审批门](../docs/agents/approval-gates.md)。流程不携带开发机凭据，也不默认签名；拿到证书后再以 GitHub Secrets 注入。

当前工程仍处于开发运行阶段。生成第一个对外安装包前必须补齐：AI 初始化界面、打包配置、应用图标与版本信息、代码签名和干净机器安装测试。Electron 已升级到 44.9.0；每次发布前仍需确认所用版本处于 Electron 支持周期并复查安全公告。
