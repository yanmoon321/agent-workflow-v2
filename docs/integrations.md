# 执行平台与配置

## 配置归属

角色分工、执行平台和模型偏好由 `agent-workflow config` 管理。主会话选择符合要求的宿主内置子代理或本机 CLI，执行者按任务说明返回结果。

工作流选择、项目知识、个人记忆和归档设置由 [Comet 官方工具](https://github.com/rpamis/comet) 管理。需要修改这些设置时，主会话先查阅项目里的 Comet 指引和对应命令的 `--help`。从旧版迁移时，原有的 `config set native.*` 和 `config set integrations.*` 已停用。

## 如何看当前配置

首次初始化显示实际角色分工表。主会话按工作内容选择角色，只有派发时才启动对应的子代理。主会话负责写任务书、核对结果和安排下一步。

执行平台的选择顺序如下。

1. 用户点名的当次平台，主会话用 `run --platform` 传递。
2. 角色的 `platform`，其次是明确配置的 `defaults.platform`。
3. 原生调用的 `auto` 使用当前宿主。外部派发的 `auto` 优先查找同平台 CLI，再查其他已安装的 CLI。未发现 CLI 仍可使用满足要求的原生工具。只有两种方式均不可用时，主会话才按实际条件重新判断。

工作流通过本次调用的 `--host`、`AGENT_WORKFLOW_HOST` 或唯一宿主环境标记识别主会话，按此顺序取值。标记缺失或冲突时，主会话按会话指引在命令中携带自己的平台 ID。直接运行且缺少身份信息时使用原有发现顺序。不会把上次会话的平台写成项目默认值。

例如 agy 会话运行 `agent-workflow run review tasks/api.md --host agy --platform claude --wait`，本次让 Claude 审查。省略 `--platform claude` 时按已有分工派发。即使主会话与子代理使用同一平台，主会话临时切换的模型和档位也不会自动传给子代理。

主会话通过 `agent-workflow config show --host <当前平台> --json` 查看角色、覆盖来源和可用程序。执行时不传未指定的模型或档位，由该 CLI 在目标目录自行应用用户偏好、项目配置和登录状态。发现的模型不会自动写入项目，也不会自动选取列表第一项。

### 按需查询模型

下面的命令供主会话在用户问起时调用。只查一个执行平台用 `agent-workflow config show --models codex --json`，查全部时省略 codex。普通启动、派发和配置检查不会逐一启动这些程序。

| 平台 | 运行的本地命令 | 模型信息来源 |
| --- | --- | --- |
| codex | codex exec | [本地 App Server](https://developers.openai.com/codex/app-server/) 的 config/read 与 model/list |
| agy | agy -p | [当前模型](https://antigravity.google/docs/cli/commands/model/) 和 agy models |
| claude | claude -p | [本机与项目配置](https://code.claude.com/docs/en/model-config)及环境变量提供的线索 |
| gemini | gemini -p | gemini --acp |
| opencode | opencode run | opencode acp，必要时用 opencode models 补充列表 |
| copilot | copilot -p | copilot --acp --stdio |
| kiro | kiro-cli chat --no-interactive | kiro-cli chat --list-models --format json |
| cursor | cursor-agent 或可识别的 Cursor agent | models 命令 |
| qwen | qwen -p | qwen --acp |

`discovery` 返回 CLI 提供的当前值、目录和来源。`roles[].model` 与 `effort` 表示工作流显式设置，留空即继承。`effective` 汇总选中平台可获得的信息。查询不到的值留空，仍能正常派发。Claude Code 的配置仅作提示，组织策略或按模型保存的设置可能改变实际值。可见模型不代表已验证账户权限。

[ACP](https://agentclientprotocol.com/protocol/v1/session-config-options) 查询只通过本机 CLI 的标准输入输出读取会话配置，不发送任务或模型推理请求。有些 CLI 会保存空会话。日常任务直接启动对应命令，保留本机权限。只读角色使用 CLI 支持的规划或工具限制、任务书和工作区变化检查。Kiro 沿用本机权限。工作区检查用于发现改动，无法替代操作系统隔离。

## 派发配置的生效范围

| 范围 | 操作 |
| --- | --- |
| 团队 | .agent-workflow/config.yaml 记录共享角色和项目策略。简短职责用 config role 添加。复杂规则可另写 .agent-workflow/roles/名称.md，项目说明优先于包内同名说明 |
| 本机当前项目 | config set 和 config unset 管理本机数据目录下的 `local.yaml`。同仓库的关联工作树共用这份配置 |
| 当前任务 | run 的 --platform 和 --model，只作用于这次派发 |

本机数据目录默认是 `~/.agent-workflow/workspaces/<仓库键>/`。键来自 Git 公共目录的真实路径和文件系统身份，同一用户的关联工作树共用，独立克隆互相隔离。仓库整体移动、重建 Git 目录或变更数据根会改变查找位置。迁移前先完成派发并备份本机数据。需要自定义时，所有宿主和命令统一设置 `AGENT_WORKFLOW_DATA_DIR` 为工作区外的专用绝对路径，指向 `workspaces/` 的上一级，避开符号链接和共享目录。

`executor.json` 和 `executors.json` 保存本机程序配置。`runs/` 保存派发回执、日志和报告，`hosts/` 保存接入时间。包含本机路径和任务内容，按私有资料保管。工具不改 Git 忽略规则。

旧版项目先统一升级 CLI。原工作树中 `.agent-workflow/runtime/` 的待办可继续接手。有运行或待复验的任务时，先在对应工作树收尾，然后再次运行 `agent-workflow update`。更新在目标盘临时目录复制偏好、执行平台、接入记录、回执与备份，成功后统一切换。新位置优先，旧原件保留，核对后自行决定备份去留。不要交替使用旧 CLI 或直接清空新位置。Git 跟踪的旧本机偏好或执行平台须先核对来源，不能直接作为可信设置迁入。更早的 Git 公共目录记录也可导入。运行锁、单次授权和会话判断不会迁入。若显式启用了 `--git-hooks`，Git 调用的钩子入口仍按 Git 约定安装。

### 角色分工

`defaults.platform` 和 `defaults.fallback` 只管默认执行平台和备用平台。新项目在 `roles` 中集中展示模型配置。以下是审查角色的默认值。

~~~yaml
roles:
  review:
    description: 独立审查与复验
    readOnly: true
    platform: null
    model: ""
    effort: ""
    fallback: ""
~~~

| 字段 | 含义 |
| --- | --- |
| `platform` | 执行平台 ID。默认的 `null` 继承项目的执行平台 |
| `fallback` | 备用平台 ID。留空或省略时继承项目备用，`null` 单独关闭。主备相同时不切换 |
| `model`、`effort` | 模型和推理档位。留空时使用该执行平台的默认值。为团队填写平台专属模型时一并指定 `platform` |

用户只需说清角色和偏好。例如“审查用 Claude，额度用完就换 Codex”，主会话将 `roles.review.platform` 设为 `claude`、`roles.review.fallback` 设为 `codex`，保留模型和档位为空。备用平台沿用自己的默认值。

项目角色在 `.agent-workflow/config.yaml` 中定义，个人要求由 AI 使用 `config set roles.名称.字段 值` 修改，本机文件在本机数据目录的 `local.yaml`。两个 YAML 文件均带有编辑器 Schema 引用。本机通过命令设置的模型和档位会记录对应的执行平台，切换到其他 CLI 时不传入原参数。用户临时指定的模型仅用于本次派发。

`agent-workflow update` 首次升级时识别旧的 `primary`、`executor`、`gpt` 和 JSON 配置，把旧平台的专属模型和档位迁入当前使用它的角色。旧配置若采用自动选择，这些角色同时保留该平台，避免换主会话后误传模型名。没有专属偏好的角色继续自动选择。原 JSON 保留供核对，生成 YAML 后只读取 YAML。旧 YAML 中的 `executor` 会原位迁移成 `platform`。旧命令中的 `--provider` 与 `config executor` 继续可用。尚未分配给角色的 CLI 不会自动绑定模型，切换备用平台时沿用该 CLI 自己的默认值。旧的 `providers.名称.model` 和 `providers.名称.effort` 写入命令会提示改用角色字段。

切换角色或默认执行平台时，工作流会停止使用上一执行平台的角色模型和档位。共享配置保留不动。

本机可调 defaults.platform、defaults.fallback、defaults.timeoutMinutes、defaults.capacityRetries、roles.名称.platform、roles.名称.fallback、roles.名称.model、roles.名称.effort、providers.平台.limit、preferences.stallMinutes、preferences.rethinkAfter。同名设置优先取本机值。删除本机键会恢复继承。容量忙暂时重试 2 次，空闲提示和返工提醒默认关闭。只有明确的额度故障且配置了备用平台，才尝试切换。重试前会比对工作区，已部分写入时交给主会话核对。

### 内置派发和路径检查

主会话负责写任务书。可写或权限未知的工具必须在启动消息单独一行引用 `任务书：docs/workflow/tasks/名称.md`。角色默认 build，非默认角色在消息另起一行给出 `角色：角色名`，由启动 Hook 核对声明的角色。不能从自然语言自动认定角色。只读前缀、角色描述或自称只读都不能让通用工具免检。轻量调研仅对 Agy 内置 research 和 Claude 内置 Explore、Plan 支持内联简短指令。自定义覆盖、权限不明时请用正式任务书。权限由宿主执行。

Agy、Codex、Claude 的项目 Hook 按启动工具名检查当前调用。可选用 `check-task` 独立校验一份任务书。没有内置派发状态表。内置子代理的结果由主会话通过宿主收取、复验；下文的进程编号、等待与回收适用于外部 CLI。

可选命令 `agent-workflow check-task --parallel --group src/a test/a --group src/b` 只比较传入的路径是否同名或相互包含。它不参与原生派发，也不记录任务。同工作区原生写入须有清晰的独立分工，混用外部写入时分开工作树或串行。

任务书中的 A 编号、引用、负责路径和拆分说明写在正文中。顶层围栏代码块仅作示例，原文仍供执行者阅读。若可写任务的负责路径只在示例中出现，请移到正文。外部任务复验还检查负责路径上级目录中的已知共享配置。跨目录的业务依赖由主会话写明并验证。

## 运行检查和回收

外部 CLI 返工沿用当前任务书和完整退回原因。前一轮报告不超过 4,096 个 UTF-16 码元时全文附带。更长时保留首尾各 1,024 和中间匹配风险、验收等线索的至多 1,536 个码元。报告原件保留，节选可能漏项。主会话应把必须修正的内容写入退回原因，证据不足时核对原件。

`defaults.timeoutMinutes` 省略或设为 `null` 时不限时。主动设为 1 到 1440 的整数时，按单次执行计时。升级会将旧项目 JSON 的 60 分钟默认值、旧 YAML 原样保留的 60 分钟模板行改为不限时。保留旧 JSON 备份、本机设置和其他自定义时限。

每项外部派发从启动起每 20 分钟检查一次。最近一次结果保存在任务的 `lastCheck`，包括进程存活、运行时长、最近活动、空闲时间和日志位置。写入任务还对比工作区快照。没有新输出时保持运行。主会话用 `status --pending --json` 查看。单项 `--wait`、并行等待和 `wait 编号` 将检查摘要写入标准错误，报告仍写入标准输出。能否在等待中调度主会话由宿主决定。

每次执行使用独立的 `TEMP`、`TMP` 和 `TMPDIR`。成功、失败、取消和重试换平台时清理该次临时目录。Windows 使用独立作业对象，无法创建时给出警告。其他系统清理该次独立进程组。子代理负责清理自行转移到组外的资源，持久化成果和证据写到任务指定的交付位置。主会话单独启动需保留的服务。

```shell
agent-workflow config show --json
agent-workflow config set defaults.platform agy
agent-workflow config set roles.review.model MODEL_ID
agent-workflow config unset roles.review.model
agent-workflow config role database "核查迁移和回滚" --readonly
```

示例中的平台和模型需替换为本机可用值。配置了跨平台复查的项目需要给实际审查角色选择其他平台。可在共享配置的 preferences.crossReview 和 independentReview 填入受约束的实现角色名，分别要求关联其他平台的 review 和独立 final。默认无需第二个执行平台。

外部写入和 check-task 默认在 8 个不同验收编号或 10 个范围条目时提醒，可直接继续。原生启动不为默认数量阻塞。显式设置某一项阈值后，达到该项时必须在任务书说明分工或不可拆分的理由。范围清单可用反引号引用路径，也可在列表中逐行列出文件。派发和 check-task 会合并统计任务书及其 Markdown 引用，拆分说明须在本份任务书中。只读派发跳过。举例见[主动派发](../skills/agent-workflow/references/dispatch.md)。

需要调整时让主会话设置 `guards.maxCriteria` 或 `guards.maxFiles`，例如 `agent-workflow config set guards.maxFiles 15`。设为 `null` 单独关闭，`config unset` 恢复项目配置。上下文检查 `guards.subagentContextTokens` 默认关闭，依赖宿主提供 token 计数。

### 可选的分工

用 `agent-workflow config role api "维护接口与数据契约"` 增加角色。派发时用 `agent-workflow run api tasks/api.md`。只有用户提出具体的模型偏好时才写入 `roles.api.model`。

### agy

写入任务默认沿用本机 agy 的模式，保留 --sandbox。只读任务固定使用 --mode plan。希望在这个项目显式指定写入模式时，使用 `config set providers.agy.mode auto` 或 `config set providers.agy.mode accept-edits`。使用 `config unset providers.agy.mode` 恢复继承。accept-edits 可自动允许文件编辑，执行终端命令仍受 agy 的权限设置约束。参见 [agy 执行模式](https://antigravity.google/docs/cli/modes/)。

## 本机自定义程序

用户需要接入其他程序时，主会话用 `agent-workflow config platform 名称 本机文件.json` 注册。可同时注册多个名称，沿用 `roles.角色.platform` 选择。旧的 `config platform 本机文件.json` 仍注册为 generic。支持 ACP 的程序可以提供 `acpArgs` 数组，查询时用该数组替换常规 args。执行平台在目标工作树以独立进程启动，从 stdin 读任务，向 stdout 写最终报告，在 stderr 写日志。命令只接受绝对可执行文件路径和参数数组。Windows 可选 node.exe 加脚本完整路径。

```json
{
  "executable": "/absolute/path/to/program",
  "args": ["run"],
  "readOnlyArgs": ["--read-only"],
  "modelArgs": ["--model", "{value}"],
  "effortArgs": ["--effort", "{value}"]
}
```

只声明程序实际支持的参数。省略 readOnlyArgs 时不能派只读任务。仅当程序自身已经保证只读时才可声明空数组。通用适配器提供进程参数和执行后的工作区变化检查，操作系统隔离取决于所选程序。不要将密钥写到参数、项目配置或任务书中。只对可信项目启用自定义 Git 检查和钩子。

执行平台通过标准输出返回报告。主会话按任务书核对实际结果。

### 配置来源与执行权限

`config show --json` 的 `capabilities[].readOnly` 表示工作流能否发出只读任务。`readOnlyMode` 说明采用的约束。Codex 使用 `sandbox-argument`，带只读参数的内置平台使用 `cli-arguments`，Kiro 使用 `workspace-check` 检查结束时的工作区。自定义平台的 `adapter-declared` 依赖用户声明，`unsupported` 表示未提供只读参数。工作区摘要只能发现覆盖范围内的变化。

Codex 写入默认使用 workspace-write，只读始终使用 read-only。历史共享 preferences.autoReview 已失效，升级不替用户授权。确认要启用时，仅在本机执行 agent-workflow config set providers.codex.autoApproval true。设为 false 或 unset 恢复关闭。关联工作树共享本机设置，Git 跟踪的本机配置不能授权。计划与后台启动之间如果角色、审批、时限或重试策略变化，任务会暂停在失败状态，请先核对配置再重派。
