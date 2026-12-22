# 让编程助手接入项目

先选你**正在对话的平台**。如果你在 Codex 里让 Claude Code 审查代码，当前平台是 `codex`，审查任务的执行平台才是 `claude`。这两个选项可以不同。

| 你现在的情况 | 在项目根目录运行 | 会发生什么 |
| --- | --- | --- |
| 第一次接入 | `agent-workflow init --host codex` | 写入项目指引、技能和当前平台的钩子，显示角色分工 |
| 想先看看已有配置 | `agent-workflow status --pending --host codex --json` | 只读查看接入状态和待处理的外部任务 |
| 同一项目改用 Claude Code | `agent-workflow ensure --host claude --json` | 补齐当前平台入口，沿用项目分工和本机记录 |
| 项目用过旧版 | [先检查旧任务，再运行更新](upgrade.md) | 保留原配置和报告，避免打断进行中的工作 |

能识别唯一平台时，主会话可以省略 `--host`。从普通终端操作时建议写清平台。早先装过哪个工具、电脑上能找到哪些命令，都不足以说明此次对话使用的平台。

## 平台列表

点击平台名称可查看对应工具的钩子或插件说明。钩子是编程助手在打开会话或调用工具时触发的项目检查。

| 平台 ID | 项目入口 | 触发方式 |
| --- | --- | --- |
| [codex](https://developers.openai.com/codex/hooks/) | .codex/hooks.json | SessionStart 和 PreToolUse。已有 `--codex-hooks` 继续保留文档、压缩和确认等检查 |
| [claude](https://code.claude.com/docs/en/hooks) | .claude/settings.json | SessionStart 和 PreToolUse |
| [agy](https://antigravity.google/docs/hooks/) | .agents/hooks.json | SessionStart 提供分工提示，PreToolUse 检查写入 |
| [gemini](https://geminicli.com/docs/hooks/reference/) | .gemini/settings.json | SessionStart 和 BeforeTool |
| [copilot](https://docs.github.com/en/copilot/reference/hooks-configuration) | .github/hooks/agent-workflow.json | sessionStart 和 preToolUse |
| [cursor](https://cursor.com/docs/agent/hooks) | .cursor/hooks.json | sessionStart 和 preToolUse |
| [kiro](https://kiro.dev/docs/hooks/types/) | .kiro/hooks/agent-workflow.json | V3 独立 Hook，SessionStart 和 PreToolUse |
| [qwen](https://qwenlm.github.io/qwen-code-docs/en/users/features/hooks/) | .qwen/settings.json | SessionStart 和 PreToolUse |
| [opencode](https://opencode.ai/docs/build/plugins/server) | .opencode/plugins/agent-workflow.js | 使用支持 @opencode/plugin 的服务端，session context 和 tool execute.before |

<details>
<summary>各平台的项目技能目录</summary>

[Claude Code](https://code.claude.com/docs/en/skills) 使用 `.claude/skills/`。[Codex](https://learn.chatgpt.com/docs/build-skills)、[Gemini CLI](https://geminicli.com/docs/cli/skills/)、[Copilot](https://docs.github.com/en/copilot/concepts/agents/about-agent-skills)、[OpenCode](https://opencode.ai/docs/skills/)、[Cursor](https://cursor.com/docs/context/skills)、[Qwen Code](https://qwenlm.github.io/qwen-code-docs/en/users/features/skills/) 和 [Kiro CLI 3.7.1 及以上版本](https://kiro.dev/docs/skills/) 均可使用 `.agents/skills/`。主技能中的 `agents/openai.yaml` 提供显示信息。

</details>

## 第一次打开项目

打开仓库后，请按平台提示信任项目、启用钩子或重启会话。正常情况下，助手会从项目指引找到 [agent-workflow 技能](../skills/agent-workflow/SKILL.md)。若所用工具没有自动读取 `AGENTS.md`，可以直接让它先读这个文件。

- 新会话开始时，助手会得到简短的分工指引和可用平台。当前工作树有未结任务时，启动提示给出总数和最近一项的编号。执行者只收到自己的职责提示。OpenCode 使用请求上下文事件。
- Claude Code 使用 `.claude/skills/`，其余平台共用 `.agents/skills/`。项目协作、复盘、纠错和精简指令分别安装在 `agent-workflow/`、`reflect/`、`correct/`、`no-prose/`。版本较旧或未启用技能时，还可以通过项目指引和钩子接入。已有同名自定义技能会保留。
- `init --comet` 先配置 agent-workflow，再运行官方 `comet init`。需要传给 Comet 的选项放在 `--` 后面，先用 `comet init --help` 核对。选择工作流、安装 Comet 技能都由官方工具处理。某些选择会尝试联网安装额外组件，例如 OpenSpec。
- 默认使用随包提供的任务书和角色模板。用 `agent-workflow template TASK` 查看模板。需要放到项目里定制时再加 `--full`。`--git-hooks` 与 `--codex-hooks` 用于额外检查，基础接入不要求开启。

## 哪些工作可以并行

“检查自动保存的竞态”和“检查错误提示的文案”可以同时调研。如果两个人都要改同一段保存逻辑，应先确定由谁负责，另一个人可以独立审查。

| 执行方式 | 谁管理运行过程 | 并行边界 |
| --- | --- | --- |
| 编程助手内置的子代理 | 当前编程助手 | 主会话在任务书里分配职责、文件和先后顺序。是否能并行由平台决定 |
| 外部 CLI 的只读任务 | agent-workflow | 同一工作树可并行，在平台并发限额内执行 |
| 外部 CLI 的写入任务 | agent-workflow | 写入独占工作树。在同一工作树串行执行，同时写入要用不同的 Git 工作树 |

内置子代理由编程助手收取结果，没有外部任务编号。内置与外部任务都要写文件时，分开工作树或按顺序执行。需要多个工作树时，先确认分支和文件归属，参考[并行任务示例](../skills/agent-workflow/references/dispatch.md#启动与收取)。

### 跟着一项外部任务看结果

平时可以直接让主会话操作。要自己试命令，先准备任务书。下面的只读示例假设你在本仓库，且本机已有可执行只读调研的 CLI。其他仓库请先放入一份[示例任务书](../examples/task.md)，替换对应路径。

```sh
agent-workflow run research examples/task.md --host codex --wait
agent-workflow status --recent 10 --json
```

`--wait` 和多任务派发会自动显示报告路径和内容。超过 4,096 个 UTF-16 码元时显示带标记的节选，未展示的检查不能视为通过。需要全文时直接打开该路径，或用 `agent-workflow wait 任务编号` 读取。若平台允许保留后台进程，单个任务可省略 `--wait`，之后用同一条 `wait` 命令收取。多任务派发会等所有任务结束，一项失败不会丢掉其他项的结果。

| 你看到的状态 | 下一步 |
| --- | --- |
| `running` | 查看最近进度。长任务默认不限时，约每 20 分钟检查一次运行情况 |
| `review` | 报告已交回，主会话核对改动和测试。这里的状态与担任独立审查的 `review` 角色含义不同 |
| `failed`、`cancelled` 或 `rejected` | 先确认进程已停止并检查已有改动。需要继续时用 `agent-workflow retry 任务编号` |
| `done` | 主会话已核对外部任务。是否合并、提交，以及 Comet 的用户验收和归档，仍按项目要求处理 |

`status --pending` 按工作树列出运行中、待复查和异常任务。根据编号打开对应报告，先核对任务书、退回原因和当前改动。执行器退出后，子进程可能仍在运行，确认现场前请勿重派。交接过期提示只针对当前工作树。

查完整原因、运行检查和报告路径时用 `status --pending --json`。其中 `attempts` 统计该任务的执行尝试次数。外部任务出现问题时，主会话可以用 `reject` 说明返工原因，或用 `close` 说明不再继续的原因。[查看完整收尾步骤](../skills/agent-workflow/references/verification.md)。

### 查看执行效率与用量

在仓库内运行 `agent-workflow stats` 查看本机外部任务汇总。需要分平台的用量和时长明细时用 `agent-workflow stats --json`。统计包含同仓库的关联工作树，不含宿主内置子代理或其他机器的会话。只有查询时才汇总，无需修改任务书或执行者报告。

- **交付**按 `previous` 串联同一任务的续派，实现与只读任务分列。同名任务书可用于不同任务。首次通过率的分母是已完成的有效任务链，分子是其中未退回、未续派的链。退回次数取各链最大的累计轮数。缺失、分叉和成环的链排除在完成率之外。未结包含失败和待处理记录，不代表进程还活着。
- **时长**从首次派发到最终 `done` 确认，包含复查等待。旧记录缺少确认时间时跳过该时长。平台耗时按每次执行尝试分别统计，成功退出后仍需复验。并行任务的耗时之和不能当作实际等待时间。
- **用量**只汇总能识别的日志末尾数据，同时显示样本覆盖数。Codex 的 `tokens used` 只计入报告总量，无法从中拆分输入、缓存和输出。[自定义程序](integrations.md#本机自定义程序)可提供分项和美元金额。缺失值显示为未知或 `null`，部分覆盖时只展示已报告的小计。日志内容未经计费平台核对，不应用作账单。

### 需要额外审查时

在任务书中用 A1、A2 标记验收条件。对重要实现加 `--require-review`，主会话再用 `run review 任务书路径 --for 实现编号 --wait` 关联审查。核对报告后，先完成审查，再复验实现。已配置的跨平台审查和独立终检要求仍生效。

同一工作树先后完成两项写入时，可以先复查后完成的一项。前提是双方声明的路径互不重叠，后续成功派发能解释全部变化，原任务、分支、引用、负责范围和共享配置仍一致。早先任务需附本次实测结果。未声明范围、需要关联审查或出现来源不明的变化时，工具会要求重新核对完整工作区。任务间的业务依赖由主会话判断。

## 写入检查的范围

小改可以直接做。主会话首次写入前用 `assess` 登记目标和涉及的文件，在同一请求的已登记范围内可以连续编辑。范围扩大时重新判断。见[小改直做](../skills/agent-workflow/references/dispatch.md#小改直做)。

平台报告写入时，钩子会检查执行身份、只读要求和已声明的文件归属。外部任务结束时还会比对工作区变化，发现越界时保留现场供检查。钩子只能检查平台上报的事件和部分可识别的终端写入。任意脚本副作用和项目外操作没有完整覆盖，请按平台能力设置权限。

同一请求中更换目标名称无法清空已登记的范围。继续原目标时用相同目标描述。缺少轮次、用户请求或会话标识时，工具区分不同请求的能力有限，换会话后请先核对已有任务。本机 `assessments/` 只保存摘要和请求计数。计数包含尝试，不能证明文件已改动。

## 接入排查

```sh
agent-workflow status --pending --host codex --json
agent-workflow doctor --host codex
```

| 结果 | 如何处理 |
| --- | --- |
| `installed` | 已找到配置。若没有反应，确认编程助手的 PATH 能找到 `agent-workflow`，并按平台要求启用钩子或重启 |
| `missing` 或 `unknown` | 检查路径和平台 ID。确认允许写入项目后，用 `ensure --host 平台ID --json` 补齐入口 |
| `disabled` 或 `customized` | 现有配置被禁用或经过手改。工具会保留它，请先查看差异 |
| `deferred` | 当前写入可能影响进行中或待复查的任务。先收尾，再重新接入 |
| “未检测到外部 CLI” | 检查对应平台的命令是否已安装、已登录并可从助手的终端运行。符合要求的内置子代理仍然可用 |

`host.lastSessionStart` 表示当前工作树、当前配置收到过启动事件。它也可能来自测试回放。要验证一次真实分工，请让主会话说明本轮用了哪种执行方式、查过哪些文件、得到哪些结果。
