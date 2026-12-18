# agent-workflow 2.2.0

这是面向 Git 项目的协作工具。小任务由主会话直接处理或按需派发。正式变更使用内置 Comet Native 0.5.9 管需求、复验、返工和归档。直接对 AI 说要调整谁负责审查、这次用哪个模型或从哪里继续即可。支持读取 AGENTS.md 的宿主可按项目指引操作。

## 安装一次

从 [v2.2.0 发布页](https://github.com/yanmoon321/agent-workflow-v2/releases/tag/v2.2.0) 下载 `agent-workflow-2.2.0.tgz`，保留压缩格式。安装时使用这个文件。GitHub 自动提供的 Source code 压缩包用于[从源码构建](#源码构建)。

需要 Git、Node.js 22.18 及以上的 22 系列或 Node.js 24 及以上版本，以及 npm。先准备一个自己能用的执行器。可用 Codex CLI、agy，或按[接入说明](docs/integrations.md)注册本机程序。主会话直接处理小任务无需外部执行器。包内包含 Comet 和运行依赖，不需要单独安装 Comet。

在安装包所在目录运行第一行，再到需要启用的 Git 项目中运行后两行。Windows PowerShell 可将 npm 换成 npm.cmd。

```shell
npm install --global --offline --ignore-scripts ./agent-workflow-2.2.0.tgz
agent-workflow init
agent-workflow doctor
```

全局安装只是使用示例。也可用 `npm install --prefix <独立目录> --offline --ignore-scripts <包路径>`，将该目录的 `node_modules/.bin` 加入宿主的 PATH。工具只在运行 init 的项目启用。全局已安装同名旧版时，优先用独立目录验证。

- 默认把使用指引合入 AGENTS.md，生成 .agent-workflow 下的配置、安装清单与 WORKFLOW.md。检测到 Codex 或已有钩子文件时会合并项目钩子，须由宿主信任后生效。默认不装 Git 钩子。
- `init --preset multi-role` 额外启用 architect 和 spec-review。默认四个角色共用可用执行器，模型和档位沿用执行器。日常派发不预设个人并发和拆分门槛。正式流程沿用 Comet 项目设置，`config show --json` 可查看并行和复验上限。
- `init --full` 把模板、已启用的角色说明和待办样例展开到项目。也可用 `template TASK`、`template HANDOFF` 直接读模板。
- `--git-hooks`、`--codex-hooks` 可按需开启。`--comet` 额外为普通派发启用旧版阶段检查，正式流程本身不依赖该开关。
- `update` 只更新项目受管内容。升级程序先安装新包。`uninstall` 移除受管内容，保留自定义文件、项目配置和任务记录。安装和更新后检查 Git 差异。
- 配置作用于整个 Git 仓库。在单仓库的子目录启动也会找到仓库根目录。只处理其中一个模块时，先在任务中写清允许变更的路径和验收范围。
- 正式流程的文档语言沿用项目配置。新项目采用 Comet 默认值 `en`。想让新建的文档和官方指引使用中文，可以直接告诉 AI “这个项目的 Comet 文档用中文”。工作流本身的命令提示和协作模板使用中文。

## 让 AI 操作

| 你可以直接说 | 主会话如何处理 |
| --- | --- |
| “帮我看看这个问题，先别改代码” | 直接只读分析或派 research，不建正式任务 |
| “这次换一个模型审查” | 只为当前派发指定模型 |
| “以后在这里让某模型审查” | 查询能力，写入当前仓库的本机设置，再核对生效值 |
| “给团队加一个数据库审查角色” | 增加共享角色用途，有专门规范时再增加同名 Markdown 文件 |
| “继续昨天没完成的事情” | 读取当前工作树、运行记录、待复验报告和用户决定，再接手未完成任务 |
| “这两个改动独立做，最后合起来给我验收” | 写明确的子任务范围和验收项，列出本地 Git 操作，获得授权后派发和集成 |
| “这个变更复验通过就直接归档” | 在确认方案时记录本次授权，核对通过后完成。其他变更沿用项目设置 |
| “按这份需求文档做，别漏条目” | 读取随包的官方澄清和产物指引，核对来源与验收项的对应关系，保留原始要求 |

## 记忆、项目知识和分工

正式任务在拟定方案和派发时，使用 Comet Context Director 从个人记忆和项目知识中取出相关资料。执行器会收到选中的内容。复验、返工解决和归档结果交给 Comet 记录。普通任务在未启用 Comet 的项目中保持轻量。

可以直接说“记住我在这个项目里的命名习惯”“把这个接口约定记进项目知识”或“查一下以前怎么定的”。主会话按项目指引操作。个人记忆与项目知识由 Comet 在本机管理，团队规范仍可放在仓库中。

并行子任务默认使用同一个实现角色。需要分工时，告诉 AI 哪个子任务交给哪个角色。角色可以使用同一执行器，也可以各自指定模型。详见[配置与示例](docs/integrations.md)。

## 手动试用日常任务

在项目中准备 task.md，可参考 [只读任务书](examples/task.md)。命令省略了提示符，ID 替换为上一条命令返回的任务编号。

```shell
agent-workflow config show
agent-workflow run research task.md --dry-run
agent-workflow run research task.md
agent-workflow wait ID
agent-workflow done ID
agent-workflow status
```

写入任务把角色换为 build，任务书写清允许修改的文件和自测要求。复核后用 done，得到用户验收意见后才运行 `agent-workflow accept ID --confirm`。退回用 `reject ID "具体问题"`，核对现场后用 `retry ID`。进程取消用 `cancel ID --confirm`，已写入的文件会保留。

## 正式任务

新项目沿用 Comet 的自动归档策略。完整复验通过且 Comet 允许时，流程自动归档。已有项目沿用现有设置。如果想在归档前看结果，直接告诉 AI “每次验收由我确认”，它会在正式任务开始前执行 `agent-workflow config set native.archive_confirmation required`。这项设置由项目共享。归档不会授予额外的 Git 权限。

先在仓库外写计划文件，详见 [单任务](examples/plan.json) 和 [双工作树](examples/multi.json)。单任务也接受带连续 A 编号的 Markdown。将示例的范围换成真实需求。首次启动会在目标项目创建 Comet 配置、忽略规则与 docs/comet 下的需求工件，已有配置优先。

```shell
agent-workflow flow start welcome ../plan.json --task "请在根目录增加 welcome.txt，内容为 Welcome 和一个换行。"
agent-workflow flow status welcome
agent-workflow flow decide welcome confirm-shape REF "用户同意当前方案" --once
agent-workflow flow resume welcome
agent-workflow flow status welcome
```

主会话用 `agent-workflow guide clarification` 和 `guide artifacts` 读取当前 Comet 原文。JSON 的 originalRequest 或 --task 保存原始请求，后者优先。旧计划缺失两项时以 summary 作为核对基准。来源覆盖表可用 brief 传入。验收时查看 review.requestReview，若有 editReview 提示，主会话按 `guide edit-review` 评估中途编辑是否影响证据。

如果流程显示 completed，直接核对交付。仅当 choices 中有 accept-result 且用户已接受结果时，执行 `agent-workflow flow decide welcome accept-result REF "用户已核对交付"`。每次 REF 都取当前状态中的 reference，由 AI 读取并提交。用户只需表达对当前方案或结果的意见。主会话负责如实转述，工具记录决定摘要和版本。需要调整时从当次 choices 选择，先看报告再验收。省略 --once 时自动推进到下一项决定。--pause 表示只记录本次决定。

用户明确授权本轮通过即验收时，在确认方案或返工的 decide 后面追加 `--accept-on-pass "用户授权本轮复验通过后验收"`。该选项不修改项目默认值。并行任务等父任务完成集成和复验。

同一项目不同功能分别保留规格。迭代已有功能时，主会话核对 capability 和稳定的需求 ID，按[增量示例](examples/delta.json)更新。例子假定已有 welcome 功能及 welcome.a1。默认新增条目使用本次变更名和序号，例如 welcome.a1。

多工作树要求 Git 已有基线和本地提交身份。先提交想给子任务使用的项目基线，计划最好放仓库外。检查 localGitScope 中的 init、other 和 staged。经授权使用 `multi-session REF "决定摘要" --local-git` 替代 confirm-shape 及其参数。此操作可能提交列出的 .gitignore 和 .comet/config.yaml，随后在专用工作树中对执行器改动生成本地提交，验收时把集成结果带回目标分支并清理临时工作树。不要在专用工作树混入私人文件。单工作树任务保留工作区改动供自行提交。工具不执行远程推送。

## 接手、恢复与排查

- `status --active --json` 查看待处理任务，`status --recent 10 --json` 分别查看最近十个变更和派发。`status --json` 显示工作树、任务、耗时、活动时间、报告、决定和下一步。`flow status 名称` 只看对应变更。关闭主会话后已启动的后台任务可以继续，重新进入时运行 `flow resume 名称` 收取结果并推进。没有常驻调度服务。
- `flow retry 名称 任务ID "核对后的原因"` 用于进程失败或报告格式错误。先核对残留进程、工作区和上轮报告。验证不通过时由 Comet 按实际结论返工。想变更已确认的交付可选 revise-implementation。想修改要求先选 revise-requirements，再运行 `flow revise 名称 新计划路径`。
- `flow cancel 名称 "原因" --confirm` 取消未完成流程，先停止活动派发。遇到 Comet 检查点提示，先 `flow diagnose 名称`，确认需要修复后用 `flow repair 名称 --confirm`。取消不删除工作成果。
- 记录和个人覆盖存于当前 Git 公共目录下的 agent-workflow，同一仓库的 worktree 共享，重新克隆时不会带走。报告和日志可能有项目内容，分享前先检查。

## 源码构建

```shell
npm ci --ignore-scripts
npm test
npm run test:flow
npm pack --ignore-scripts
```

首次源码安装需要能取得 npm 依赖。情景测试使用独立 Git 仓库与离线执行器，包含跨工作树合并、按文件验算和虚拟日期下的跨会话接手。正式派发使用 Native 的项目工件目录，默认 docs。Comet CLI 负责流程推进，公开插件 SDK 补记学习事件。升级包内 Comet 时需重新生成默认配置并核对事件去重和来源。详见[接入说明](docs/integrations.md)和[依赖说明](THIRD_PARTY.md)。
