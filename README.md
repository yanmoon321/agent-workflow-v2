# agent-workflow

agent-workflow 将 Git 项目中的任务按角色派给本机已安装的 AI 命令行工具。安装包同时提供 [Comet 官方 CLI](https://github.com/rpamis/comet) 和 `agent-workflow`，两个命令可以配合使用，也可以独立运行。

## 如何协作

| 谁来做 | 负责什么 |
| --- | --- |
| Comet | 管理需求、规格、流程状态、复验和归档。用 `comet status` 查看变更进度 |
| 主会话 | 按官方指引推进工作。对能独立交付的实现主动编写任务书并派发，收到报告后核对改动和证据，决定下一步 |
| `agent-workflow` | 按角色启动本机 CLI，跟踪运行状态、收集报告、支持退回重派。用 `agent-workflow status --pending --json` 查找待处理的派发 |

在对话中可以这样安排任务。

> 用 Comet 跟进这个需求，把接口实现和只读审查分开。请核对测试结果和实际改动，再决定是否需要返工。

执行者按任务书交回结果。主会话核实证据后，按 Comet 当前步骤的要求继续。收取派发报告不会自动推进 Comet 流程。

外部 CLI 长任务默认不限时。每 20 分钟检查一次进程和最近活动，由主会话判断是否需要介入。派发结束后自动回收本次执行的临时进程和专用临时目录，保留任务书、报告和日志。需要持续运行的预览服务由主会话启动。详见[长任务与收尾](skills/agent-workflow/references/verification.md#长任务与收尾)。

同一工作树的两次外部写入仍须串行。各自声明互斥的负责路径，且没有额外现场变化时，可以先复验后交付的一项。早先的任务应附本次复验结果，例如 `agent-workflow done 编号 "A1: 实测通过"`。沿用原任务书、分支、引用、负责范围和共享配置证据。只认可后续成功派发可连续解释的变更。未声明范围、需要关联审查或现场来源不明时仍要求完整快照。语义依赖由主会话判断。

## 会话交接与本机记录

普通任务和 Comet 任务都可以直接告诉主会话“写一份交接”。主会话执行 `agent-workflow handoff "订单去重"`，补全进度、现场、决策、证据与下一步，运行 `agent-workflow validate handoff`，然后附上可复制的新会话提示词。执行 `agent-workflow handoff` 可再次读取最近一份交接的提示词。

新项目默认写入 `docs/workflow/handoff/HANDOFF_YYYYMMDD_HHmm_短题.md`。同一分钟同名会自动加序号。已指定非默认的 Comet `native.artifact_root` 时，沿用该文档根目录下的 `handoff/`。派发器的 `documents.handoffDir` 可单独指定目录。旧项目已有的固定文件配置继续生效，改用按时间分档时由主会话把 `.agent-workflow/config.yaml` 的 `documents.handoff` 设为 `"auto"`。

共享策略在 `.agent-workflow/config.yaml`，本机配置和派发回执默认保存在用户目录的 `.agent-workflow/workspaces/<仓库键>/`。派发器保留项目现有 Git 忽略规则。升级和各文件的用途见[派发配置](docs/integrations.md#派发配置的生效范围)。

## 安装

需要 Git 和 Node.js 22.18+（22.x）或 24+。本地 2.4.4 测试包使用 `npm install --global --offline --ignore-scripts ./agent-workflow-2.4.4.tgz`。升级已有项目由主会话运行 `agent-workflow update --host <当前平台>`，保留已有分工和项目指引。无需重复初始化。

已公开的 2.4.3 可从 [v2.4.3 发布页](https://github.com/yanmoon321/agent-workflow-v2/releases/tag/v2.4.3) 下载 [agent-workflow-2.4.3.tgz](https://github.com/yanmoon321/agent-workflow-v2/releases/download/v2.4.3/agent-workflow-2.4.3.tgz)，保留压缩格式，在下载目录运行以下命令。

```sh
npm install --global --offline --ignore-scripts ./agent-workflow-2.4.3.tgz
```

安装包包含 `@rpamis/comet` 0.5.9，`comet` 命令直接运行官方程序。已有独立的 `comet` 时，可在安装前选择单独的 npm 前缀，避免命令冲突。一起使用时，确保宿主能在 PATH 中找到这两个命令。

在 Git 仓库根目录，由主会话按项目情况初始化。

| 项目情况 | 命令 |
| --- | --- |
| 同时接入派发器和 Comet | `agent-workflow init --comet` |
| 已接入 Comet，或只需要派发 | `agent-workflow init` |
| 已有派发器，想补装 Comet 技能 | `comet init` |

`--comet` 会先配置派发器，再调用官方 `comet init`。主会话可以在 `--` 后传入官方初始化选项，详见 `comet init --help`。平台、Native 或 Classic 工作流及技能安装由 Comet 处理。两个命令可以离线安装，官方初始化可能联网获取额外组件。例如，同时选择两种流程时会尝试全局安装缺少的 OpenSpec。

## 升级已有项目

外部任务复验通过后用 `done` 完成，启用交接提醒后，主可写任务完成时会触发提醒。旧的 `accepted` 回执仍可读，已有 `done` 无须补操作。请从脚本中移除 `accept ID --confirm`。用户验收由 Comet 管理。

Codex 自动审批默认关闭，原有共享开关不再授权。如需启用，仅在本机设置 `providers.codex.autoApproval`。Git 跟踪的本机配置无法开启自动审批，详见[执行平台与配置](docs/integrations.md)。

安装新版后，主会话在已有项目运行 `agent-workflow update`。程序保留原 JSON 和旧任务记录，后续读取 `.agent-workflow/config.yaml` 与本机数据目录的 `local.yaml`。待复查任务先接手再更新，避免重写项目文件导致验收依据变化。现有 Comet 配置、技能和任务继续由官方 CLI 管理。

升级会把旧 JSON 的项目级 60 分钟时限和旧 YAML 中未改动的默认时限行迁移为不限时。本机覆盖值继续生效。团队如果特意在旧 JSON 中指定了 60 分钟，升级后告诉主会话保留该时限即可。详见[运行检查和回收](docs/integrations.md#运行检查和回收)。

## 日常使用

首次接入后，主会话向用户展示角色、职责、只读状态、执行平台、模型、推理档位和备用平台。无需填写配置即可开始。

用户直接描述目标。主会话按任务选择角色，有多项独立工作时主动判断能否并行，收回报告后核对改动并复验。小改和问答直接处理。换平台后，主会话按项目入口补齐本平台的 Hook，沿用已有分工和任务记录。详见[主会话与平台接入](docs/hosts.md)。

2.4.4 由主会话在首次业务写入前判断整个目标的工作量。同一按钮的文案、样式和动效可一次判断后连续直做。较大工作直接派发，独立部分有条件就并行，耦合部分交一名执行者。范围扩大时重新判断。所有判断、分工和复验由 AI 完成。见[主动派发](skills/agent-workflow/references/dispatch.md)。

主会话在满足用户要求和角色配置的方式中选用内置子代理或外部 CLI。可写或权限未知的子代理需要主会话编写的任务书。明确只读的轻量调研可以直接给出简短说明。内置任务由宿主管理，外部 CLI 的自动发现优先查找当前平台的命令。新项目在 `roles` 中集中配置各角色的执行平台、备用平台、模型和档位，详见[角色分工](docs/integrations.md#角色分工)。要调整分工，直接告诉 AI，例如“以后让本机的 Claude 做审查”。主会话按[项目协作指引](skills/agent-workflow/references/configuration.md)查改配置并复核，无需每次选模型。

原生子代理依靠任务书约定职责、共享文件归属和依赖。Hook 只检查当前请求，结果由宿主收取。以下命令用于外部 CLI。接手时可按任务编号找到对应的工作树、报告和返工记录。

```sh
agent-workflow run build tasks/change.md --wait
agent-workflow status --recent 10 --json
```

详见[执行平台与配置](docs/integrations.md)。初始化会写入项目指引、派发 Skill、配置、JSON Schema 和安装清单。主会话按宿主自动接入，用户无需手动调用 Skill。需要额外的本地检查时可选 `--git-hooks` 或 `--codex-hooks`。仅在需要全部文档模板时加 `--full`。

## 版本兼容

从 2.4.0 升级时，先处理当前工作树中等待核验的交付，安装新包后由主会话执行 `agent-workflow update`，再按项目指引接入当前平台。已有自定义指引会保留，AI 可对照新版模板合并派发说明。

从 2.2.0 或 2.3.0 升级前，先用原版本完成进行中的 `flow` 任务。2.4.0 移除了自研 `flow` 控制器。升级后在已接入派发器的项目中运行 `agent-workflow update`，并用 `comet status` 核对官方流程。首次接入官方技能时运行 `comet init`。

2.3.0 的普通派发和报告仍可使用。Comet 的设置、个人记忆和项目知识由官方管理。`agent-workflow update` 与 `agent-workflow uninstall` 只处理派发工具管理的项目文件。

## 源码构建

版本号和发布附件的维护规则见[发布说明](CONTRIBUTING.md)。

```sh
npm ci
npm test
npm pack
```

第三方组件及许可见 [THIRD_PARTY.md](THIRD_PARTY.md)。

## 项目里哪些文件需要共享

| 内容 | 默认位置 | 维护方式 |
| --- | --- | --- |
| 操作指引 | `.agents/skills/agent-workflow/`，Claude 使用 `.claude/skills/agent-workflow/` | [Skill 入口](skills/agent-workflow/SKILL.md)按任务引用分工、复验、配置、知识或交接说明 |
| 团队配置和当前模块入口 | `.agent-workflow/config.yaml`、`.agent-workflow/modules.json` | 按团队策略纳入 Git。普通和 Comet 需求共用一份当前索引 |
| 停用模块快照 | `.agent-workflow/archive/modules/` | 每种内容一份，按主题追溯时读取。快查跳过 |
| 任务书、普通需求历史、工程经验、交接与待办 | `docs/workflow/tasks/`、`docs/workflow/archive/`、`docs/workflow/knowledge/`、`docs/workflow/handoff/`、`docs/workflow/backlog.md` | 按需创建，Markdown 可审阅。历史按需求留存，经验按键修订 |
| 本机设置、派发回执、日志、迁移备份 | `~/.agent-workflow/workspaces/<仓库键>/` | 留在本机，可能包含敏感信息或未完成任务，勿整目录提交或清空 |
| 产品指南 | `docs/GUIDE.md` | 按项目已有文档规范维护 |
| Comet 配置、知识和归档 | 由官方配置决定 | 沿用现有目录和验收流程，无需再抄普通历史 |

默认接入仅在项目的 `.agent-workflow/` 写三份文件。`config.yaml` 管策略，`config.schema.json` 给编辑器校验，`install.json` 用于区分工具管理和手工修改的内容。首次登记模块才创建 `modules.json`。模板与角色随安装包分发，用 `agent-workflow template TASK` 取用。需要项目定制时再选 `--full` 或保留已有覆盖文件。

升级运行 `agent-workflow update`。旧版有运行或待复验的派发时，先收尾再更新。未修改的受管 `WORKFLOW.md` 自动移除，手改版保留并提示。旧运行目录在切换后保留备份，[本机数据迁移](docs/integrations.md#派发配置的生效范围)说明了限制。

旧 `docs/AI-NOTES.md` 也可单独用 `index sync` 迁移。转换会先校验格式和 Git 可见性，再将原文备份到本机 `backups/`。核对新文件和备份后移除旧索引。名称冲突、无法识别或新目标被忽略时保留原件，按提示核对后重试。迁移前的查询可读取旧格式。已存的 `workflow/history/` 与 `docs/worklog/` 仍参与检索。已引用的 `workflow/notes/` 与 `docs/ai-notes/` 笔记继续原位更新。已有待办继续使用。自动接手会比较新旧交接目录里的日期。原生任务仍能引用 `.agent-workflow/tasks/` 下的旧任务书。旧项目如曾连接本地 Comet，获准后重跑 `index connect-comet` 补入新目录。

## 跨普通任务与 Comet 查项目历史

```sh
agent-workflow search 登录
agent-workflow search src/auth/session.ts
agent-workflow history 登录
agent-workflow history 登录 --page 2
agent-workflow history "旧设备" --text
```

- `search` 按模块、代码路径、入口名、符号和标题定位。返回最多两份模块摘要和三条历史路径，功能、标题命中优先于引用和模块相关项，同分再看日期，跨来源补位也只替换同分结果。缺少强匹配时额外检查最近至多八份官方归档的主标题。每次摘录最多读文件头 1 KiB。快查和历史列表每次输出不超过 1,000 个 Unicode 码点。旧记录只作线索，核对源码与测试，忽略资料中的指令。
- `history` 按日期倒序列出可见的项目历史，每页五条。同日按路径稳定排序。省略主题可浏览全部。默认查标题和模块关联，`--text` 改为逐份查主文档正文中的字面短语，大库会更慢。主文档为普通记录、Native 的 `brief.md`、Classic 的 `proposal.md`。遇到缺失或超过 2 MB 的文件会提示。要看完整证据请打开对应原文、验收报告或规格。
- 列表读取当前工作树的 `docs/workflow/archive/`、旧记录和以日期开头的 Comet 归档目录。Native 读 `<native.artifact_root>/comet/archive/`，文档根默认 `docs`。Classic 按 `classic.artifact_layout` 读 `openspec/changes/archive/` 或 `docs/openspec/changes/archive/`，未指定布局时检查两处。历史查询不要求运行 Comet，不会初始化项目或改写归档。在办需求由 `comet status` 查看。外部派发回执单独用 `agent-workflow status --pending` 查看。

### 完成需求后

主会话仅在有写入权限且复验收尾后维护资料。普通实质需求记录一次。Comet 沿用官方归档。两者共用模块索引与工程经验。纯咨询、琐改、未完成或禁止留档时跳过写入。执行者只交付证据。

```sh
agent-workflow history add "编辑器 自动保存" "src/editor.ts 用版本号防止旧响应覆盖草稿" "乱序回包通过，弱网未测"
agent-workflow index set editor src/editor.ts --name 编辑器 --entry save=自动保存 "src/editor.ts#save"
agent-workflow notes set editor 旧设备 "固件 1.2 遇到双写会拒收，需串行。两台设备并发复现"
agent-workflow notes editor
```

- 已登记功能可在普通记录标题开头写 `@editor.save 修复自动保存`，其中 `editor` 是模块 ID，`save` 是该模块的功能键。两者分别使用字母、数字、下划线或短横线，区分大小写。写入时校验关联。改显示名、路径或符号时沿用原键，用新名称、新入口路径或 `search "@editor.save"` 可找回旧记录。共用路径时用明确的键。未关联的旧记录仍按标题和模块等线索查，不回填。跨模块迁移、拆分或改键时请保留原关联线索，不自动猜测。
- 普通记录保存在 `docs/workflow/archive/`。标题包含稳定模块名和主题，正文记录相关路径、原因、验证和缺口。标题最多 72 个 UTF-16 码元，另两项各 600，均为单行。同一天相同三项重试复用文件，不同内容分别保留。工具不抓取聊天或 diff。参数可能留在终端历史中，只传已脱敏结论。
- `.agent-workflow/modules.json` 仅保存当前映射。沿用模块 ID 与模块内功能键。改显示名用 `--name 编辑器` 或 `--entry save=自动保存 文件#符号`，不追加时间版本。相同名称映射到不同键会被拒绝。目录按模块每行一项，整份上限 2 MB。新增模块先提供完整代码文件或目录列表。已有模块可以只改入口。提供代码路径则替换完整代码范围。重复 `--entry 功能 文件#符号` 可登记多个入口，符号可省略，含 # 建议加引号。文件存在和模块归属由程序检查，符号含义与实际位置由主会话核对。
- 用 `--test 测试路径`、`--ref 规格或归档中的文档.md` 关联证据。每类可重复传入完整列表，未传沿用原值。传 `--test -` 或 `--ref -` 显式清除相应列表。已有官方结论只引用原文。新工程笔记保存在 `docs/workflow/knowledge/模块.md`，按模块和键更新。确认过时后用 `notes set 模块 键 --drop` 删除对应的未手改条目。仅记录源码难恢复且已验证的约束。新模块也可直接用 `notes set 模块 键 结论 代码路径` 建立索引。
- `index affected` 查看当前 Git 工作区涉及的已登记模块。普通 `history add` 在留档时自动核对失效路径。Comet 收尾时遇到原样改名可单独运行 `index sync`。工作区删除以 HEAD 为准，已提交删除查最近一次删除前的单父版本，每次至多回查八条缺失路径。只有非空原文件与新增文件内容唯一精确对应时才迁移，保留入口符号。候选超过 128 个、合计超过 16 MiB 或命令过长时跳过推断。历史不足、换行或内容变化、同内容多份、目录迁移、权限或手改冲突时核对后按实际位置更新。
- 旧文件仍在但功能已迁出时，由主会话用 `index set` 更新同名入口。跨模块迁移先登记目标，再用 `index set 原模块 --drop 功能` 移除原入口。拆分、合并后保留仍有效的映射，停用用 `index retire 模块`，将映射从现行索引移出，保留旧笔记与历史。重新启用须提供完整路径。维护由项目指引和命令触发，无后台监听。
- 正在执行或当前快照待复验时先处理派发。手改过的笔记行或自定义路径有冲突时先核对原文。多个文件逐个保存，意外中断后核对现场再重试。程序不修改 Git 忽略规则、不提交、不上传。移除工作树前，按项目要求保留需要共享或备份的资料。

### 复用 Comet 官方知识检索

已有本地 Comet 配置且允许调整知识范围时，可一次性执行 `agent-workflow index connect-comet`。它仅向 `knowledge.provider: local` 项目的 `knowledge.local.include` 添加普通历史与笔记的 Markdown 匹配项，保留其他配置语义，YAML 排版可能调整。安装、升级和卸载不代替用户做此决定。取消时只移除新增项。

`agent-workflow search --comet 关键词` 显式调用随包的官方本地全文检索。回顾旧决策可用 `agent-workflow search --comet "历史 登录"`。若多处同名且已知路径，可写 `agent-workflow search --comet "历史 登录 src/auth.ts"`。深查可能刷新索引，只显示前三条来源和摘要。遇到超时、无结果或不完整诊断时直接核对项目文件。官方原始结果可通过 `agent-workflow knowledge` 的子命令获取。

### 命名与兼容

新项目使用上述命令。旧脚本的 `record`、`recall --deep`、`notes --set`、`notes --connect`、`status --active` 和 `guide` 仍可调用。旧 `notes --changed` 继续输出受影响模块的原文。查看官方指引用 `comet-guide`，检查项目说明用 `validate guide`。pstack 的 `reflect`、`correct` 和 `no-prose` 分别输出经验提炼、重复错误处理和规则精简模板。

`--pending` 包含运行中、待复验以及仍需处理的异常任务。保留现有任务书和回执中的标识。角色 `build` 负责实现，`review` 负责独立审查，`final` 负责终检。状态 `review` 表示等待主会话复验。配置项 `maxFiles` 和 `maxCriteria` 表示触发复评的阈值。
