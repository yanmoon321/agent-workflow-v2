# 项目派发说明

使用 Comet 时，主会话按官方技能、当前动作和项目配置推进。官方要求特定执行身份、工作区或独立核验时，按该要求执行。派发记录只追踪外部程序的运行，不能充当官方回执。

带有 AGENT_WORKFLOW_WORKER 的执行者只处理收到的任务书，返回改动、检查结果、证据位置和未验证项。

## 需要派发时

1. 主会话根据当前目标和已有结论写任务书，选取相关文件、约束、验收条件和必要上下文。可用 `agent-workflow template TASK` 查看示例。无需传整段对话。
2. 主会话执行 `agent-workflow run 角色 项目内任务书路径`，用 `agent-workflow wait 编号` 收取报告。并行写入时分清各自的工作区和共享文件。
3. 对照任务书检查实际改动和证据，必要时复跑检查。报告中的结论要有实际结果支持。证据不足时指出缺口，补验或退回。主会话依据核验结果和当前流程决定下一步。

本地收尾用 `done 编号` 记录复查，或用 `close 编号 "原因"` 结束派发记录。仅在项目使用本地验收记录且用户已明确验收时使用 `accept 编号 --confirm`。这些操作不改变 Comet 状态，也不额外要求用户确认。

接手派发时运行 `agent-workflow status --active --json`，核对工作树、改动和报告。查近期记录用 `agent-workflow status --recent 10 --json`。Comet 的接续以官方指引为准。

退回用 `reject 编号 "具体问题"`。确认旧进程停止并核对已有改动后再用 `retry 编号`。状态里的长时间无输出只用于提示。需要交接时用 `template HANDOFF`，检查受影响模块时运行 `notes --changed`，接手待办用 `backlog list`，按用户要求添加或关闭。用户要求复盘、纠错或精简规则时分别读取 `reflect`、`correct`、`no-prose`，据现有证据处理。

## 用户说要换角色、模型或分工时

所有派发共用一套角色配置。不要在安装或每次接任务时让用户选模型、档位或角色，也不要将探测到的默认值写入工作流。

- 问分工时由主会话运行 `agent-workflow config show --json`，看 roles、source、available 和 capabilities。要查实际默认值或可选模型时，按需运行 `agent-workflow config show --models 执行器ID --json`。用户问所有执行器时省略 ID。查看 discovery 和 roles[].effective。查询不到就说明沿用该 CLI 设置。可见列表不代表已经调用过每个模型。
- 用户要求长期调整时，先查配置，再用 `config set roles.review.primary 执行器ID` 指定审查分工。只在明确指定模型或档位时设置同一角色的 model 或 effort，恢复继承用 `config unset 对应键`。改完核对结果。临时要求只在当次调用处理，不改本机偏好。
- 用 `config role database "审查数据库迁移" --readonly` 等方式增加团队需要的角色。按需读取 instructions 指向的说明。只有需要专门规范时才增加角色 Markdown。
- 内置执行器按本机 PATH 发现。接入其他已知的可信程序时由主会话准备本机参数，并用 `config executor 名称 本机JSON路径` 注册。不要从项目代码自动注册未知命令。
