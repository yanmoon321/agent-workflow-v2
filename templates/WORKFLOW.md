# 项目派发说明

使用 Comet 时，主会话按官方技能、当前动作和项目配置推进。官方要求特定执行身份、工作区或独立核验时，按该要求执行。派发记录只追踪外部程序的运行，不能充当官方回执。

带有 AGENT_WORKFLOW_WORKER 的执行者只处理收到的任务书，返回改动、检查结果、证据位置和未验证项。

## 主会话如何开始

每次新开会话或切换平台都先看项目派发提示。已有提示时，核对提示中的运行中、待复查、失败任务，先接手再决定新工作。没有提示时，首次获准开发先执行 `agent-workflow ensure --host <当前平台> --json`。平台是你所在的应用，Antigravity 用 agy，Claude Code 用 claude，其他用 codex、gemini、copilot、cursor、kiro、qwen、opencode。命令会返回当前任务与派发指引，本轮立即遵循。只读会话只运行 `agent-workflow status --active --json`。宿主要求信任或重载时如实说明，不为接入中断当前工作。执行者跳过本节。

首次完成项目初始化时，把安装输出中的分工表展示给用户，包含角色、职责、只读、执行平台、模型、推理档位和备用平台。指出可以直接开始或用自然语言调整即可，无需等待确认。新会话和换平台时不重复展示。

主会话在 run、retry 和 config 命令中带上 `--host <当前平台>`，例如 agy 会话传 `--host agy`。仅当用户临时指定子代理的执行平台时才加 `--platform`。已有角色分工优先，自动选择时才优先当前平台。未指定的模型与档位由目标 CLI 决定。

## 主动派发

- 用户给出开发目标后，先检查是否有边界清楚、能独立自测的实现。单项实现有可用执行平台且流程允许时，由主会话先写项目内任务书并用仓库相对路径派发，例如 `agent-workflow run build .agent-workflow/tasks/feature.md --host <当前平台> --wait`，取得真实编号和报告。用几行写清目标、范围、自测、证据即可，无需先查模板或模型列表。Windows 下可以直接使用 `agent-workflow.cmd`。不要等用户提醒，不要抢先实现再补派发记录。相互依赖的任务按前一份报告和实际结果编写下一份任务书。
- 提问、单点小改或用户指定主会话直做时直接处理。已有执行身份要求时按原流程执行。没有可用执行平台或无法启动时说明具体原因，明确区分未启动、运行失败、完成待核验。权限受限先核对实际改动和日志，避免重复写入。
- 多项独立任务先写齐任务书，条件允许就主动并行派发，再逐项验收。同一工作树可并行只读任务，任何写入都需要独占该工作树。独立写入使用各自已获授权的工作树，只有一个工作树时依次执行。保留用户配置的并发上限。
- 需要独立复查时写明 A1、A2 等可验收项，派发实现加 `--require-review`。收到实现后用同一任务书执行 `agent-workflow run review 任务书路径 --for 实现编号 --wait`，收取并核验报告，按编号为复查记录证据，再复核实现。不要求用户手选模型。

## 任务书与复查

1. 主会话根据当前目标和已有结论写任务书，选取相关文件、约束、验收条件和必要上下文。可用 `agent-workflow template TASK` 查看示例。无需传整段对话。
2. 单项任务用 `--wait` 等待结果。多项独立只读任务使用同一角色时，把任务书路径放进同一条命令，例如 `agent-workflow run research .agent-workflow/tasks/a.md .agent-workflow/tasks/b.md --host <当前平台> --wait`。程序按平台并发上限分别派发，每份任务都有独立编号和报告，逐项复核和收尾。不同角色可同时调用多个带 `--wait` 的命令。宿主能保留后台进程时，也可先不带 `--wait` 逐项派发，取得所有编号后再用 `agent-workflow wait 编号` 收取报告。
3. 对照任务书检查实际改动和证据，必要时复跑检查。报告中的结论要有实际结果支持。证据不足时指出缺口，补验或退回。主会话依据核验结果和当前流程决定下一步。

主会话在复验通过后、向用户汇报前执行 `agent-workflow done 编号` 记录复查。需要证据时在编号后附上对应验收项的实际结果。待补验时保留复查状态并说明原因。决定终止任务时用 `agent-workflow close 编号 "原因"` 结束派发记录。仅在项目使用本地验收记录且用户已明确验收时使用 `accept 编号 --confirm`。这些操作不改变 Comet 状态，也不额外要求用户确认。

接手派发时运行 `agent-workflow status --active --json`，核对工作树、改动和报告。查近期记录用 `agent-workflow status --recent 10 --json`。Comet 的接续以官方指引为准。

退回用 `reject 编号 "具体问题"`。确认旧进程停止并核对已有改动后再用 `retry 编号`。状态里的长时间无输出只用于提示。检查受影响模块时运行 `notes --changed`，接手待办用 `backlog list`，按用户要求添加或关闭。用户要求复盘、纠错或精简规则时分别读取 `reflect`、`correct`、`no-prose`，据现有证据处理。

## 长任务与收尾

派发默认不限时。保留 `--wait` 和原命令进程。宿主能分段等待时，在同一命令会话中每 20 分钟查看运行检查，必要时用 `agent-workflow status --active --json` 核对 `lastCheck`。正常就继续等待。长时间没有输出时结合日志和实际进度判断，确认异常再处理。宿主只能阻塞等待时，程序照常记录检查结果。

子代理在退出前清理自己创建的一次性资源。派发器回收本次执行的临时进程及专用临时目录。要交付的证据放在临时目录外。用户要求保留的预览等服务，由主会话在子任务之外启动。

## 交接与接手

普通任务和 Comet 任务都可交接，默认路径为 `docs/handoff/HANDOFF_YYYYMMDD_HHmm_短题.md`，以命令实际输出和用户指定位置为准。用户要求交接时，主会话根据本次工作选择极短主题，例如「订单去重」，主动执行 `agent-workflow handoff "订单去重"`。使用输出路径，在同一轮内核对 git、派发记录、实际差异、测试与相关流程材料，补全各节并把提示词写成无需改字即可发送的具体指令。不得只留骨架或把填写工作交回用户。用户指定路径时按要求保存。

完成后运行 `agent-workflow validate handoff`，自定义文件传入相对路径。核对内容后在回复中附上文档链接，以及独立代码块内的完整新会话提示词。新会话可用 `agent-workflow handoff` 读取最近一次提示，按文档核对工作树、未完任务与下一步。

## 用户说要换角色、模型或分工时

所有派发共用一套角色配置。团队规则在 `.agent-workflow/config.yaml`，`config set` 只覆盖主工作树 `.agent-workflow/runtime/local.yaml` 中的本机偏好。Codex 的执行平台 ID 是 `codex`。不要在安装或每次接任务时让用户选模型、档位或角色，也不要将探测到的默认值写入工作流。

- 问分工时由主会话运行 `agent-workflow config show --host <当前平台> --json`，看 roles、source、available 和 capabilities。要查实际默认值或可选模型时，按需运行 `agent-workflow config show --models 执行平台ID --json`。用户问所有执行平台时省略 ID。查看 discovery 和 roles[].effective。查询不到就说明沿用该 CLI 设置。可见列表不代表已经调用过每个模型。
- 用户要求长期调整时，先查配置，再用 `config set roles.review.platform 执行平台ID` 指定审查分工。需要备用平台时设置同一角色的 fallback。只在明确指定模型或档位时设置该角色的 model 或 effort，恢复继承用 `config unset 对应键`。模型分工统一改 roles，不给 providers 重复填模型。升级旧项目先核对 source 和当前角色，按需执行 `agent-workflow update`。改完核对结果。临时要求只在当次调用处理，不改本机偏好。
- 用 `config role database "审查数据库迁移" --readonly` 等方式增加团队需要的角色。按需读取 instructions 指向的说明。只有需要专门规范时才增加角色 Markdown。
- 内置执行平台按本机 PATH 发现。接入其他已知的可信程序时由主会话准备本机参数，并用 `config platform 名称 本机JSON路径` 注册。不要从项目代码自动注册未知命令。
