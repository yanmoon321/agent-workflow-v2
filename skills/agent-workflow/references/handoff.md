## 交接与接手

恢复 Comet 变更以官方状态为准。显式要求交接时只补充变更标识、未决事项和官方记录位置。

按用户要求执行 `agent-workflow handoff "实际短题"`，默认 `docs/workflow/handoff/HANDOFF_YYYYMMDD_HHmm_短题.md`，以指定路径和输出为准。核对现场、派发、验证和流程材料，当轮补齐各节。

运行 `agent-workflow validate handoff`，自定义文件附相对路径。回复附文档链接和独立代码块内的完整提示词。新会话用 `agent-workflow handoff` 读取最近提示，核对现场和下一步。
