---
name: agent-workflow
description: 在已接入 agent-workflow 的项目中派发开发任务、调整本机 CLI 和角色分工、复验交付、接手未结任务或撰写交接。
---

# 项目协作

执行者只处理收到的任务书并交回报告。主会话先读 `.agent-workflow/WORKFLOW.md`，按用户要求和项目权限推进。Comet 验收遵循官方技能。

- 已有启动提示时先接手未结任务。无提示时，只读接手用 `agent-workflow status --pending --json`，获准开发用 `agent-workflow ensure --host <当前平台> --json`。仅首次初始化展示实际分工表，无需等待确认。
- 只读直接分析。小改先 assess，扩围先复评。大任务按独立成果写任务书，分清共享文件归属，先并行启动独立任务再收取。禁止拆小绕过或事后补派。
- 按角色条件选择原生子代理或外部 CLI。原生可写或权限未知时，消息单列 `任务书：.agent-workflow/tasks/feature.md`，非默认角色另列 `角色：角色名`。用宿主收取结果。
- 外部写入独占工作树。run、retry、config 带 `--host <当前平台>`。保留原进程，每 20 分钟查看运行检查。复验通过后仅外部任务执行 `agent-workflow done 编号`。
- 查分工用 `agent-workflow config show --host <当前平台> --json`，按需加 `--models`。临时要求不改长期设置。
- 交接用 `agent-workflow handoff "短题"`，补齐证据和下一步后执行 `agent-workflow validate handoff`。交付文档及可直接使用的提示词。
