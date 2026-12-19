# 模块索引

普通任务与 Comet 共用此索引。三级标题首词为稳定模块名。代码支持项目相对文件或目录。仅登记重要入口，符号名由主会话核对。测试、依据和笔记按需提供。

> ### example 示例模块
> - 代码：`src/example`
> - 入口：`导出` `src/example/export.ts#download`
> - 测试：`tests/example`
> - 依据：`docs/comet/specs/example/spec.md`
> - 笔记：`docs/ai-notes/example.md`

使用 `agent-workflow index set` 单独维护入口。已验证且难从源码恢复的约束再用 `agent-workflow notes set` 更新原条目，保留依据和适用范围。
