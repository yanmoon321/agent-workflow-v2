# 主会话与平台接入

日常使用只需告诉主会话要完成什么。执行平台沿用项目角色配置和本机 CLI 默认值。Comet 的配置、工作流、技能和验收规则继续由[官方 CLI](https://github.com/rpamis/comet)维护。

## 接入一次，换会话沿用

1. 主会话用 `agent-workflow init` 初始化项目。能从会话环境识别唯一平台时，安装该平台的项目级 Hook。主会话也可在初始化时加 `--host agy` 等平台 ID。首次接入后，主会话将实际分工表展示给用户，说明可直接用自然语言调整，无需确认。仅在需要时用 `--comet` 同时启动官方初始化。
2. 每次新会话，已生效的启动事件向主会话提供派发原则、可用执行平台及本工作树近期未结任务。执行者只收到自己的职责提示。OpenCode 使用请求上下文事件。
3. 换到没有 Hook 的平台时，由主会话读取仓库的 AGENTS.md，在首次获准开发时主动执行 `agent-workflow ensure --host 平台ID --json`。本次响应含协作指引、接入结果和当前任务。重复执行不会重复安装。仅做只读检查时使用 `agent-workflow status --pending --host 平台ID --json`。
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

- 单项实现由主会话派发，例如 agy 会话使用 `agent-workflow run build tasks/feature.md --host agy --wait`。本次调用打印编号并等待报告。同角色的独立只读任务可把多份任务书一次交给 `agent-workflow run research a.md b.md --host agy --wait`，按该平台的并发上限分别运行。一次传入多份时，即使省略 `--wait` 也会等到全部结束。每项保留独立编号、报告和复核状态。某项失败时，其余结果照常返回，命令最终报告失败。不同角色的独立任务可并发调用带 `--wait` 的命令。一个工作树内允许多项只读任务同时运行，写入需要独占工作树。在能保留后台进程的宿主中可省略 --wait，随后用 `agent-workflow wait 编号` 取回报告。任务中断后先查询状态、检查改动，再决定是否重试。
- 编号表示任务登记。attempts 表示执行尝试次数。review 表示收到待核验报告。主会话检查实际差异、自测输出和验收项，依据结果处理 done、reject、retry 或 close。程序不能替主会话判断证据质量。
- 某项实现需要额外复查时，任务书用 A1、A2 标明条件，实现命令加 `--require-review`。使用 `agent-workflow run review tasks/feature.md --for 实现编号 --wait`，核对结果后执行 `agent-workflow done 复查编号 "A1:证据一; A2:证据二"`，然后复核实现。已有跨平台和终检要求继续生效。
- 主会话可以一次把多份任务书交给 `run build`。每份位于同一仓库不同的已配置工作树，声明独占的文件或目录。缺少归属、共用工作树或路径重叠会在启动前返回原因。单个工作树依次派发即可。各自的任务书和命令见[主动派发](../skills/agent-workflow/references/dispatch.md#启动与收取)。
- 派发器拒绝递归、同工作树冲突派发、失效的现场及缺失的必需复查。声明了负责路径时，对比运行前后路径以外的工作区快照，异常任务保留现场并报告失败。主会话在对应工作树复验，带上结果执行 done。

### 写入检查的范围

启动提示取自随包 SKILL.md 的分工摘要。AGENTS.md 只指明技能位置和责任边界。收到文件写入事件时，Hook 先检查当前工作树内运行的任务。执行者标记必须对应运行中的编号，只读执行者禁止写入，有归属的执行者只能写声明的路径。运行期间主会话等待该工作树空闲，随后再核对结果。

会话启动时，Hook 发送当前工作树和主会话的编号。主会话先判断整个目标的工作量。派发用原有 run 命令，正式启动的写入任务保存单项或分组记录，核对并行看实际开始、结束时间。只读调研、预演与失败记录不授予主会话直接实现权限。待复验的实现先按真实结果复验或退回。

局部工作由主会话执行一次 assess，写清目标、工作、理由和预计改动的相对文件，见[直做和复评](../skills/agent-workflow/references/dispatch.md#小改直做)。同一请求在声明的范围内连续编辑无需重新登记。宿主提供可区分的轮次或用户请求时，新请求即使写同一文件也要单独判断。每次写入前检查全部目标路径。新增文件需要说明扩大工作量后仍适合直做的原因。记录保存在本机数据目录的 `assessments/`，仅保存摘要、写入请求计数及涉及文件的摘要。计数包含尝试，不代表工具最终成功写入。没有执行平台时也可判断后直做。

同一宿主请求不能更换目标清空已记录的改动。多轮继续原目标时使用相同目标原文，对应的历史和范围会累积。没有轮次标识时使用宿主提供的本轮输入摘要，两者都没有时依靠当前会话和 AI 显式区分新目标。缺少会话标识时无法区分同一工作树同一平台上的不同会话。换会话先核对已有派发记录，直做重新登记。

Hook 能检查接入平台报告的写入、补丁及部分可识别的 Shell 写入，例如直接重定向、Set-Content 和常见写文件调用。未上报的写入、任意脚本的副作用和项目外操作没有完整覆盖。程序检查登记内容、文件范围和执行身份，语义、工作量、依赖关系及报告质量由主会话复核。使用 Comet 时继续遵守其官方流程，工作流不替它审批或推进。

## 接入状态

- `installed` 表示已发现配置。`lastSessionStart` 仅在当前工作树、当前配置内容收到启动事件后显示，时间记录存放在本机数据目录的 `hosts/`。该时间可以来自测试回放，不能单独证明模型遵循了规则。
- `missing` 给出待执行的接入命令。`unknown` 表示缺少唯一平台标记。AI 按自己所在的宿主提供 --host 即可。
- `disabled` 或 `customized` 保留已禁用或用户修改的内容。`deferred` 表示本次已经返回协作指引，写入配置会影响进行中或待复查的工作树快照，先核验并收尾，再由主会话重试。
- `uninstall` 只撤回仍匹配的托管项。用户已有的其他项目指令、Hook、Comet 文件和派发报告继续保留。
