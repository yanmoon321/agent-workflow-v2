---
name: agent-workflow
description: 在已接入 agent-workflow 的项目中，按角色派发可独立验证的开发任务、调整本机 CLI 与模型分工、核验报告，或在新会话中接手任务和撰写交接。普通问答和小改直接处理。
---

# 项目协作

收到任务书的执行者只处理本次任务，按要求返回报告。以下指引供主会话使用。

先读项目的 `.agent-workflow/WORKFLOW.md`。会话中已有启动提示时复用它。只读接手执行 `agent-workflow status --active --json`。首次获准开发且尚无提示时，按当前平台执行 `agent-workflow ensure --host <平台> --json`。先查看现有工作树和未完成任务，避免重复派发。

- 首次初始化后向用户展示实际角色分工、只读状态、执行平台、模型、推理档位和备用平台。告知可直接用自然语言修改，无需用户先配置或确认。
- run、retry 和 config 命令带上 `--host <当前平台>`。仅在用户明确临时指定执行平台时加 `--platform`。未指定模型时沿用所选方式的默认设置。
- 外部 CLI 任务保持原派发进程运行。宿主支持分段等待时，每 20 分钟核对运行检查，正常继续，有疑点就看进度和日志。需保留的服务由主会话启动。
- 开发前按整个目标判断工作量。小改可多文件、多次编辑。按启动提示用 assess 登记目标、工作、理由和预计文件，范围扩大时重新判断。大需求直接按独立验收目标写任务书并实际派发。高耦合部分交一个执行者。禁止拆小绕过或事后补派。
- 主会话按角色要求自主选择宿主原生子代理或外部 CLI。原生通用或可写工具在启动消息单独一行写 `任务书：.agent-workflow/tasks/feature.md`，非默认角色另写一行 `角色：角色名`。明确只读的轻量调研可内联。原生任务由宿主管理，无需外部编号。
- 主会话在并行写入前自行运行 `agent-workflow check-task --parallel --group src/a --group src/b`，每组只传负责路径。独立任务先并行启动再收取，冲突路径只交给一组。外部写入独占工作树。单任务校验和工作树准备见 WORKFLOW.md。
- 所有交付都要核对改动、测试输出和证据。仅外部 CLI 使用 run、wait、status、done、reject。外部任务在对应工作树复验通过后执行 `agent-workflow done 编号`。Comet 流程按官方 Skill 推进。
- 用户要改分工时，用 `agent-workflow config show --host <当前平台> --json` 查可用执行平台与来源。按需加 `--models`。例如长期改审查执行平台可用 `agent-workflow config set roles.review.platform <ID>`。未明确要求的模型和档位继承本机 CLI。临时要求仅作用于本次派发。
- 写交接时执行 `agent-workflow handoff "简短主题"`，按模板补齐现场、决策、证据和下一步，执行 `agent-workflow validate handoff`。交付文档和完整可复制的提示词。接手时用 `agent-workflow handoff` 读取最近提示并核对现场。
