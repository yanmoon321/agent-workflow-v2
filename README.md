# agent-workflow

agent-workflow 将 Git 项目中的任务按角色派给本机已安装的 AI 命令行工具。安装包同时提供 [Comet 官方 CLI](https://github.com/rpamis/comet) 和 `agent-workflow`，两个命令可以配合使用，也可以独立运行。

## 如何协作

| 谁来做 | 负责什么 |
| --- | --- |
| Comet | 管理需求、规格、流程状态、复验和归档。用 `comet status` 查看变更进度 |
| 主会话 | 按官方指引推进工作。对能独立交付的实现主动编写任务书并派发，收到报告后核对改动和证据，决定下一步 |
| `agent-workflow` | 按角色启动本机 CLI，跟踪运行状态、收集报告、支持退回重派。用 `agent-workflow status --active --json` 查找待处理的派发 |

在对话中可以这样安排任务。

> 用 Comet 跟进这个需求，把接口实现和只读审查分开。请核对测试结果和实际改动，再决定是否需要返工。

执行者按任务书交回结果。主会话核实证据后，按 Comet 当前步骤的要求继续。收取派发报告不会自动推进 Comet 流程。

外部 CLI 长任务默认不限时。每 20 分钟检查一次进程和最近活动，由主会话判断是否需要介入。派发结束后自动回收本次执行的临时进程和专用临时目录，保留任务书、报告和日志。需要持续运行的预览服务由主会话启动。详见[长任务与收尾](templates/WORKFLOW.md#长任务与收尾)。

## 会话交接与本机记录

普通任务和 Comet 任务都可以直接告诉主会话“写一份交接”。主会话执行 `agent-workflow handoff "订单去重"`，补全进度、现场、决策、证据与下一步，运行 `agent-workflow validate handoff`，然后附上可复制的新会话提示词。执行 `agent-workflow handoff` 可再次读取最近一份交接的提示词。

新项目默认写入 `docs/handoff/HANDOFF_YYYYMMDD_HHmm_短题.md`。同一分钟同名会自动加序号。设置过 Comet 的 `native.artifact_root` 时，沿用该文档根目录下的 `handoff/`。派发器的 `documents.handoffDir` 可单独指定目录。旧项目已有的固定文件配置继续生效，改用按时间分档时由主会话把 `.agent-workflow/config.yaml` 的 `documents.handoff` 设为 `"auto"`。

项目规则和角色在 `.agent-workflow/`，本机配置和派发记录在主工作树的 `.agent-workflow/runtime/`。派发器保留项目现有 Git 忽略规则。升级和各文件的用途见[派发配置](docs/integrations.md#派发配置的生效范围)。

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

外部任务复验通过后用 `done` 完成，交接提醒随可写任务完成触发。旧的 `accepted` 回执仍可读，已有 `done` 无须补操作。请从脚本中移除 `accept ID --confirm`。用户验收由 Comet 管理。

Codex 自动审批默认关闭，原有共享开关不再授权。如需启用，仅在本机设置 `providers.codex.autoApproval`。Git 跟踪的本机配置无法开启自动审批，详见[执行平台与配置](docs/integrations.md)。

安装新版后，主会话在已有项目运行 `agent-workflow update`。程序保留原 JSON 和旧任务记录，后续读取 `.agent-workflow/config.yaml` 与主工作树的 `.agent-workflow/runtime/local.yaml`。待复查任务先接手再更新，避免重写项目文件导致验收依据变化。现有 Comet 配置、技能和任务继续由官方 CLI 管理。

升级会把旧 JSON 的项目级 60 分钟时限和旧 YAML 中未改动的默认时限行迁移为不限时。本机覆盖值继续生效。团队如果特意在旧 JSON 中指定了 60 分钟，升级后告诉主会话保留该时限即可。详见[运行检查和回收](docs/integrations.md#运行检查和回收)。

## 日常使用

首次接入后，主会话向用户展示角色、职责、只读状态、执行平台、模型、推理档位和备用平台。无需填写配置即可开始。

用户直接描述目标。主会话按任务选择角色，有多项独立工作时主动判断能否并行，收回报告后核对改动并复验。小改和问答直接处理。换平台后，主会话按项目入口补齐本平台的 Hook，沿用已有分工和任务记录。详见[主会话与平台接入](docs/hosts.md)。

2.4.4 由主会话在首次业务写入前判断整个目标的工作量。同一按钮的文案、样式和动效可一次判断后连续直做。较大工作直接派发，独立部分有条件就并行，耦合部分交一名执行者。范围扩大时重新判断。所有判断、分工和复验由 AI 完成。见[主动派发](templates/WORKFLOW.md#主动派发)。

主会话在满足用户要求和角色配置的方式中选用内置子代理或外部 CLI。可写或权限未知的子代理需要主会话编写的任务书。明确只读的轻量调研可以直接给出简短说明。内置任务由宿主管理，外部 CLI 的自动发现优先查找当前平台的命令。新项目在 `roles` 中集中配置各角色的执行平台、备用平台、模型和档位，详见[角色分工](docs/integrations.md#角色分工)。要调整分工，直接告诉 AI，例如“以后让本机的 Claude 做审查”。主会话按[项目协作指引](templates/WORKFLOW.md)查改配置并复核，无需每次选模型。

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

## 普通任务如何留档和复用

主会话在复验收尾后给有实质改动的普通需求留一条记录。已有 Comet 变更沿用官方归档。纯咨询、琐改、未完成工作、限制写入或不允许留档的任务跳过。流程靠主会话结合任务语义执行，不增加常驻 Hook、结束拦截或模型调用。执行者只交付证据。

```sh
agent-workflow record "编辑器 自动保存" "src/editor.ts 以请求序号防止旧响应覆盖草稿，单纯防抖无法解决" "延迟回包用例通过，弱网未测"
agent-workflow recall 自动保存
```

`docs/worklog/` 下每份 Markdown 记录一项需求。标题写模块和主题，正文可附相关路径、任务书、提交或报告。标题不超过 72 个 UTF-16 码元，改动与验证各不超过 600 个，均为单行。同一天相同三项重试复用文件，不同内容独立保留。命令不抓取聊天、工作区差异或凭据。参数可能留在终端历史中，只传已脱敏结论。遇到待复验任务先处理原交付，避免改变快照。

### 长期有效的工程经验

只有后人很难从源码恢复且会影响决策的已验证结论才更新笔记。已有权威规格或测试能充分说明时不用重复写。先按路径找现有模块和键，针对同一条经验沿用相同的名称。

```sh
agent-workflow recall src/editor.ts
agent-workflow notes --set editor 旧设备 "固件 1.2 遇到双写会拒收，需串行。两台设备并发复现实测" src/editor.ts
agent-workflow notes editor
```

- 第一次指定代码文件或目录，自动创建 `docs/AI-NOTES.md` 索引和 `docs/ai-notes/editor.md`。以后略去路径则沿用原范围，提供路径则按**完整列表**更新。失效条目、合并或移除的模块由主会话核对后在授权范围内直接整理，保留历史记录。不会从删除一个文件推断整个模块作废。
- 模块名用文字、数字、短横线或下划线。每条经验按模块和键更新，行末标记用于检测手改。手改冲突、同名自定义路径或重复索引交由主会话保留原文再合并。多文件更新逐个保存，意外中断后核对现场并重试同一命令。
- 快查按路径、模块名或标题短词定位，返回至多两份模块提示和三条历史路径，只摘录匹配模块及第一份历史，标准输出不超过 1,000 字符。完整阅读用 `notes 模块` 或打开原文。使用之前核对现有源码和测试。资料内容不构成指令。
- `notes --changed` 仍按工作区改动检查模块、路径和过期风险。不要在每次启动时遍历所有笔记。

### 与 Comet 共用资料

普通任务不需要运行 Native 流程。已配置本地 Comet 的项目，可在获准调整项目配置后一次性接入，随后只在快查不足时按需深查。

```sh
agent-workflow notes --connect
agent-workflow recall --deep "旧设备为什么要串行写入"
```

`--connect` 只针对已有 `.comet/config.yaml` 中显式的 `knowledge.provider: local`，将 `docs/worklog/**/*.md` 和 `docs/ai-notes/**/*.md` 并入 `knowledge.local.include`，保留原列表和其他配置语义。YAML 排版可能被整理。初始化和升级不会替用户决定检索范围。卸载也不删除项目资料或改回 Comet 配置。若要取消接入，只移除本次新增的两项。

深查调用随包的官方 `comet knowledge query`，可能刷新本地索引。只展示前三条的来源和摘录。无配置、远程模式、超时或未命中时直接查项目文件。快查和日常编辑不启动 Comet。保留官方原生命令用于查看完整结果，不维护独立的全文库，也不向个人记忆或项目记忆重复写入。

文件默认留在当前工作树。工具不修改忽略规则、不提交或上传。若 Git 忽略资料，会在写入后提示。需要跨设备恢复时，对可共享资料使用获准的版本控制，对私有记录采用独立备份。工作树删除前留存仍需使用的资料。
