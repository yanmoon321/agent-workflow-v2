---
name: agent-workflow
description: 在已接入 agent-workflow 的项目中安排开发分工、复验外部交付、调整角色和模型、查询项目历史或交接未完成工作。
---

# 项目协作

<!-- session -->
主会话按完整目标分工。只读直做，小改先 assess，扩围复评。大任务按角色派发，禁止拆小或事后补派。任务书写清共享文件归属，能并行就同时派发。
原生可写或权限未知时单列“任务书：docs/workflow/tasks/名称.md”，非默认角色另列“角色：角色名”。宿主收结果。外部写入独占工作树，agent-workflow run build docs/workflow/tasks/feature.md --host <当前平台> --wait，每 20 分钟查看运行检查。仅外部任务复验通过后执行 agent-workflow done 编号。
Comet 遵循官方技能，Supervisor 接管的任务不重复派发。
<!-- session -->

用户指令和项目权限优先。执行者只处理收到的任务书，返回改动、实测、证据和缺口。以下仅供主会话使用。

无启动提示时，只读接手用 `agent-workflow status --pending`，首次获准开发用 `agent-workflow ensure --host <当前平台>`。先核对未结任务，详情加 `--json`。Comet 变更从官方状态恢复，用户验收和归档遵循官方技能。

只读当前操作需要的说明。下列命令均用 `agent-workflow`。

- [安排开发](references/dispatch.md) 选择直做、派发或扩围，明确职责和依赖。
- [复验外部任务](references/verification.md) 查报告、返工、恢复中断或关闭任务。
- [配置角色和平台](references/configuration.md) 按需核对模型、档位和备用平台。
- [复用项目知识](references/knowledge.md) 回顾或改关键模块前查 `search`。长任务按需复用上下文。普通实质需求复验完成后用 `history add` 留档一次，Comet 沿用官方归档。关键入口改变时核对索引。
- [交接](references/handoff.md) 用户要求交接或接手时使用。
