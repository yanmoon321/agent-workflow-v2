---
name: agent-workflow
description: 在已接入 agent-workflow 的项目中，按角色派发可独立验证的开发任务、调整本机 CLI 与模型分工、核验报告，或在新会话中接手任务和撰写交接。普通问答和小改直接处理。
---

# 项目协作

收到任务书的执行者只处理本次任务，按要求返回报告。以下指引供主会话使用。

先读项目的 `.agent-workflow/WORKFLOW.md`。会话中已有启动提示时复用它。只读接手执行 `agent-workflow status --active --json`。首次获准开发且尚无提示时，按当前平台执行 `agent-workflow ensure --host <平台> --json`。先查看现有工作树和未完成任务，避免重复派发。

- 首次初始化后向用户展示实际角色分工、只读状态、执行平台、模型、推理档位和备用平台。告知可直接用自然语言修改，无需用户先配置或确认。
- run、retry 和 config 命令带上 `--host <当前平台>`。仅在用户明确临时指定执行平台时加 `--platform`。未指定模型时沿用目标 CLI 自身默认值。
- 保持原派发进程运行。宿主支持分段等待时，每 20 分钟核对运行检查，正常继续，有疑点就看进度和日志。需保留的服务由主会话启动。
- 多个独立任务先写齐任务书，有条件时并行派发再分别收取报告。同角色的独立只读任务用一条命令并行收取，例如 `agent-workflow run research a.md b.md --host <当前平台> --wait`。同一工作树只允许只读任务并行，写入需独占工作树。存在依赖时按顺序复验。
- 对能独立实现、自测的工作，先在项目内写简短任务书，列明目标、边界、验收项和证据要求。具备可用执行平台时主动执行 `agent-workflow run build .agent-workflow/tasks/feature.md --host <当前平台> --wait`。根据依赖和当前指引决定是否拆分或复查。
- 收到报告后核对实际改动、测试输出和验收条件，复验通过后执行 `agent-workflow done 编号`，缺少证据时补验或退回。使用 Comet 时依照官方 Skill 处理流程记录。
- 用户要改分工时，用 `agent-workflow config show --host <当前平台> --json` 查可用执行平台与来源。按需加 `--models`。例如长期改审查执行平台可用 `agent-workflow config set roles.review.platform <ID>`。未明确要求的模型和档位继承本机 CLI。临时要求仅作用于本次派发。
- 写交接时执行 `agent-workflow handoff "简短主题"`，按模板补齐现场、决策、证据和下一步，执行 `agent-workflow validate handoff`。交付文档和完整可复制的提示词。接手时用 `agent-workflow handoff` 读取最近提示并核对现场。
