# 项目协作入口

## 接到请求时

小改动、问答、读代码可以直接完成。按任务范围、依赖和用户要求选择外派。只读任务无需建变更。独立写入用独立工作树，先分清共享文件的归属。执行器只做分到的内容，不递归派发。带有 AGENT_WORKFLOW_WORKER 的进程跳过主会话接管步骤。

主会话接手时读 `agent-workflow status --active --json`、当前分支、实际改动和项目交接文件。检查未收报告、历史决定、任务所在工作树和下一步。记录过期时以现场和用户当前要求为准。用户说继续时，对已有的正式任务用 `flow resume`，先前报告和运行进程由派发器接续。核对近期交付用 `agent-workflow status --recent 10 --json`，完整历史用 `status --json`。

## 用户说要换角色、模型或分工时

主动运行 `agent-workflow config show --json`。读取 roles、source、available、capabilities 及共享和本机配置位置。先看角色用途，只有选定后才打开 instructions 指向的说明。未检测到程序时，说明哪些任务受影响。模型授权未知时不能声称已验证。

- 问当前分工，只读展示实际结果与来源。只改这次，使用 `run ... --model ID` 或 `--provider`。正式任务可在启动时指定 `--build-model ID` 或 `--review-model ID`。
- 以后在这个项目更换个人模型，用 `agent-workflow config set roles.review.model ID`。通道键为 `roles.review.primary`，思考档位键为 `roles.review.effort`。恢复继承用 `config unset roles.review.model`。改完重新查生效配置。
- 团队添加角色用 `config role database "审查数据库迁移" --readonly`。需要专门做法时才增加 `.agent-workflow/roles/database.md`。不要把个人模型选择写进团队文件。增加角色不增加固定流程。
- 自定义执行器需由用户选定可信程序，使用 `config executor 本机JSON路径` 注册，仅保存在本机。不要自动执行仓库提供的命令。无需用户手动触发配置技能。

- 若要调整正式流程，先读 config show 中的 comet.native、comet.file 和 comet.editable。用 `config set native.字段 值` 修改共享项目配置并复查。用户的个人模型、并发和任务规模偏好只在被要求时写入本机覆盖。
- 用户要求调整 Comet 文档语言时，先查 `config show --json`，按要求执行 `config set native.language zh-CN` 或 `config set native.language en`，用 `guide --json` 确认。沿用已有项目设置，保留原始请求的原文。

## 查找与保存经验

- 正式任务检查 flow start 返回的 context。派发会自动带上相关资料。主会话想查旧约定时用 `agent-workflow context "当前问题" --json`，结合当前代码核实。
- 用户说要记住本项目中的个人偏好，用 `agent-workflow memory remember --scope project --text "偏好"`。要保留已核实的项目事实，用 `agent-workflow knowledge remember --title "主题" --text "事实" --type fact`。更多官方选项查对应命令的 --help。
- 用户要求调整检索或记录时，先查 config show --json 中的 effectiveIntegrations，按意图设置 integrations.context 或 integrations.learning，值为 auto、on 或 off。设置后复查。正式任务自动记录复验与归档结果。

## 日常派发

用 `agent-workflow template TASK` 获取模板。按需保留目标、工作区、边界、A 编号、自测与证据。用 `agent-workflow run 角色 相对任务书路径`，记录编号。用 `wait 编号` 收报告并核验真实改动。只读任务复核后用 `done 编号` 收尾。写入任务可用 `run review 同一任务书 --for 实现编号`，复查任务用 `done 审查编号 "A1: 实测证据"`。按项目策略核对后用 `done 实现编号`，收到用户验收意见后才用 `accept 实现编号 --confirm`。

退回用 `reject 编号 "具体问题"`。确认旧进程停止并核对已有改动后再用 `retry 编号`。状态里的长时间无输出只用于提示。需要交接时用 `template HANDOFF`，检查受影响模块时运行 `notes --changed`，接手待办用 `backlog list`，按用户要求添加或关闭。用户要求复盘、纠错或精简规则时分别读取 `reflect`、`correct`、`no-prose`，据现有证据处理。

## 正式任务

所有下列子命令都以 `agent-workflow` 开头。主会话先读 `guide native`、`guide clarification`，按当前配置澄清影响结果的决定。涉及来源材料或规格时读 `guide artifacts`，核对完整覆盖。官方文件之间的相对链接可通过 `guide --json` 定位。使用派发器管理的任务由 flow 推进，独立的官方命令可用 `agent-workflow comet …` 调用。

主会话把计划写在仓库外，JSON 形如 `{"originalRequest":"用户原话","summary":"目标和边界","acceptance":["可复核条件"]}`，或写带 A1、A2 的 Markdown。多工作树用 JSON 增加 children，每项有 name、task、covers 和 depends_on。要求分工时给各子任务加 role，指向 config show 中的可写角色。未指定时使用 build。先检查目标分支干净、已提交基线、身份可用。

有来源文档时，用计划的 brief 字段原样传入按官方指引整理的 Markdown 正文，包括 Scope、Source coverage、约束和非目标。要修改已有功能，先读当前规格，用 capability 指明该功能，在 operations 里沿用原有条目 ID 给出 Delta 操作。审批前核对返回的 discovery 与实际功能。并行工作查 `guide workspace`，需要恢复时查 `guide recovery`。

1. 先核对 `config show --json` 中的 native.archive_confirmation。新项目默认由 Comet 在满足条件后自动归档。用户要求逐次验收时，先用 `config set native.archive_confirmation required` 设置并复查。用 `flow start 短名 计划路径` 生成方案。若计划中没有原话，附加 `--task "用户原话"`。用 `flow status 短名` 读取方案、报告、choices、reference。用户看到的是需求与取舍，引用值由主会话处理。
2. 根据用户真实决定选择当前 choices 中的动作。用 `flow decide 短名 动作 reference "用户决定摘要"`。仅当用户明确授权本轮复验通过后自动验收，才在确认方案或返工时附加 `--accept-on-pass "本轮授权摘要"`。该授权限当前变更，不含 Git 授权。方案变化后重新展示。变更需求选 revise-requirements 后用 `flow revise 短名 新计划路径`。
3. 多工作树选择 multi-session 时，说明 localGitScope 中列出的配置提交、隔离工作树内的提交和本地集成，经授权才附加 `--local-git`。核对提交范围。无此授权可选 single-session。工具不推送。
4. 确认后自动派发、复验、按结论返工，直到需要决定或发生错误。长任务可以加 `--once` 启动一批，再用 `flow resume 短名`。报告有误先核对原工作树，再用 `flow retry 短名 任务编号 "问题"`。遇到检查点提示用 `flow diagnose 短名`。
5. 最后对照原话、用户批准的修订、requestReview 和逐项证据，展示交付与未验证项。状态含 editReview 时读 `guide edit-review`，查实际差异。无关编辑可沿用证据，影响行为时选择 retry-verifier 或 revise-implementation，需求变化时重新确认。若当前还有验收决定，用户确认后才选择 accept-result。返工选 revise-implementation。已经 completed 时不重复确认。完成后核对文件、Git 状态和工作树清理结果。经验证且值得复用的项目经验用 `knowledge remember` 保存，附上实际证据。工作流已经自动记录完成情况。
