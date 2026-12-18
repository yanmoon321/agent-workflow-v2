# 主会话与平台接入

日常使用只需告诉主会话要完成什么。执行平台沿用项目角色配置和本机 CLI 默认值。Comet 的配置、工作流、技能和验收规则继续由[官方 CLI](https://github.com/rpamis/comet)维护。

## 接入一次，换会话沿用

1. 主会话用 `agent-workflow init` 初始化项目。能从会话环境识别唯一平台时，安装该平台的项目级 Hook。主会话也可在初始化时加 `--host agy` 等平台 ID。首次接入后，主会话将实际分工表展示给用户，说明可直接用自然语言调整，无需确认。仅在需要时用 `--comet` 同时启动官方初始化。
2. 每次新会话，已生效的启动事件向主会话提供派发原则、可用执行平台及本工作树近期未结任务。执行者只收到自己的职责提示。OpenCode 使用请求上下文事件。
3. 换到没有 Hook 的平台时，由主会话读取仓库的 AGENTS.md，在首次获准开发时主动执行 `agent-workflow ensure --host 平台ID --json`。本次响应含协作指引、接入结果和当前任务。重复执行不会重复安装。仅做只读检查时使用 `agent-workflow status --active --host 平台ID --json`。
4. 平台需要项目授权或重启时遵循宿主提示。首次进入不自动读取 AGENTS.md 的宿主，可在其项目指令中引用 AGENTS.md，或让当前 AI 读取该文件。没有加载任何项目入口的应用无法自行执行项目代码。不要根据 PATH 中安装了哪些执行平台推测主会话。

| 平台 ID | 项目入口 | 触发方式 |
| --- | --- | --- |
| [codex](https://developers.openai.com/codex/hooks/) | .codex/hooks.json | SessionStart 和 PreToolUse。已有 --codex-hooks 继续保留文档、压缩和确认等检查 |
| [claude](https://code.claude.com/docs/en/hooks) | .claude/settings.json | SessionStart 和 PreToolUse |
| [agy](https://antigravity.google/docs/hooks/) | .agents/hooks.json | 原生分组，SessionStart 注入系统提示，PreToolUse 检查写入 |
| [gemini](https://geminicli.com/docs/hooks/reference/) | .gemini/settings.json | SessionStart 和 BeforeTool |
| [copilot](https://docs.github.com/en/copilot/reference/hooks-configuration) | .github/hooks/agent-workflow.json | sessionStart 和 preToolUse |
| [cursor](https://cursor.com/docs/agent/hooks) | .cursor/hooks.json | sessionStart 和 preToolUse |
| [kiro](https://kiro.dev/docs/hooks/types/) | .kiro/hooks/agent-workflow.json | V3 独立 Hook，SessionStart 和 PreToolUse |
| [qwen](https://qwenlm.github.io/qwen-code-docs/en/users/features/hooks/) | .qwen/settings.json | SessionStart 和 PreToolUse |
| [opencode](https://opencode.ai/docs/build/plugins/server) | .opencode/plugins/agent-workflow.js | 使用支持 @opencode/plugin 的服务端，session context 和 tool execute.before |

## Skill 入口

初始化时按平台生成独立的 `agent-workflow/SKILL.md`。Claude Code 使用 [.claude/skills](https://code.claude.com/docs/en/skills)，其他平台共用 [.agents/skills](https://learn.chatgpt.com/docs/build-skills)。[Gemini CLI](https://geminicli.com/docs/cli/skills/)、[Copilot](https://docs.github.com/en/copilot/concepts/agents/about-agent-skills)、[OpenCode](https://opencode.ai/docs/skills/)、[Cursor](https://cursor.com/docs/context/skills)、[Qwen Code](https://qwenlm.github.io/qwen-code-docs/en/users/features/skills/) 和 [Kiro CLI 3.7.1 及以上版本](https://kiro.dev/docs/skills/) 均支持这种项目路径。低版本或未启用 Skill 的宿主仍可用项目指引与 Hook。

技能的 `agents/openai.yaml` 只提供显示信息。换平台时主会话执行已有的 `ensure` 命令补齐缺少的入口。用户自建的同名技能保持原样，已有 Comet 技能不受影响。

## 派发和复核

- 单项实现由主会话执行，例如 agy 会话使用 `agent-workflow run build tasks/feature.md --host agy --wait`。本次调用打印编号并等待报告。同角色的独立只读任务可把多份任务书一次交给 `agent-workflow run research a.md b.md --host agy --wait`，按该平台的并发上限分别运行。一次传入多份时，即使省略 `--wait` 也会等到全部结束。每项保留独立编号、报告和复核状态。某项失败时，其余结果照常返回，命令最终报告失败。不同角色的独立任务可并发调用带 `--wait` 的命令。一个工作树内允许多项只读任务同时运行，写入需要独占工作树。在能保留后台进程的宿主中可省略 --wait，随后用 `agent-workflow wait 编号` 取回报告。任务中断后先查询状态、检查改动，再决定是否重试。
- 编号表示任务登记。attempts 表示执行尝试次数。review 表示收到待核验报告。主会话检查实际差异、自测输出和验收项，依据结果处理 done、reject、retry 或 close。程序不能替主会话判断证据质量。
- 某项实现需要额外复查时，任务书用 A1、A2 标明条件，实现命令加 `--require-review`。使用 `agent-workflow run review tasks/feature.md --for 实现编号 --wait`，核对结果后执行 `agent-workflow done 复查编号 "A1:证据一; A2:证据二"`，然后复核实现。已有跨平台和终检要求继续生效。
- 派发器拒绝递归、同工作树冲突派发、失效的现场及缺失的必需复查。平台明确上报文件写入工具时，Hook 可阻止主会话在外部写入任务运行期间改动同一工作树。Shell 中的任意命令不做语义拦截。问答、小改、用户要求直接处理或官方步骤限定执行身份时，以当次要求为准。

## 接入状态

- `installed` 表示已发现配置。`lastSessionStart` 仅在当前工作树、当前配置内容收到启动事件后显示，时间记录存放在主工作树的 `.agent-workflow/runtime/hosts/`。该时间可以来自测试回放，不能单独证明模型遵循了规则。
- `missing` 给出待执行的接入命令。`unknown` 表示缺少唯一平台标记。AI 按自己所在的宿主提供 --host 即可。
- `disabled` 或 `customized` 保留已禁用或用户修改的内容。`deferred` 表示本次已经返回协作指引，写入配置会影响进行中或待验收的工作树快照，先核验并收尾，再由主会话重试。
- `uninstall` 只撤回仍匹配的托管项。用户已有的其他项目指令、Hook、Comet 文件和派发报告继续保留。
