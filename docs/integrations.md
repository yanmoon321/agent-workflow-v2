# 设置执行平台、角色和权限

如果你只是想让某个助手接手审查，可以直接说“以后审查用 Claude Code，其他任务沿用默认设置”。使用默认模型时不必填写模型名称。第一次接入项目请先看[平台指南](hosts.md)。

## 如何看当前配置

```sh
agent-workflow config show --host codex
agent-workflow config show --host codex --json
```

第一条适合看分工，第二条还会显示配置来源、平台能力和覆盖关系。`--host codex` 指的是当前对话在 Codex 里进行。

| 你想改什么 | 怎么做 | 生效范围 |
| --- | --- | --- |
| 这一次让 Claude 审查 | 主会话派发时指定 `--platform claude` | 本次外部任务 |
| 以后我的审查都用 Claude | `agent-workflow config set roles.review.platform claude` | 本机当前项目的所有关联工作树 |
| 撤销个人偏好 | `agent-workflow config unset roles.review.platform` | 恢复继承项目设置 |
| 给团队设定角色和要求 | 在 `.agent-workflow/config.yaml` 中维护 `roles` | 共享该配置的项目成员 |
| 调整需求流程、个人记忆或 Comet 归档 | 查阅项目里的 [Comet](https://github.com/rpamis/comet) 指引和官方 CLI 帮助 | 由 Comet 管理 |

首次接入时也可以提供一份配置文件。例如，将[只读数据库审查角色示例](../examples/preferences.json)放到项目的 `examples/` 目录后，运行 `agent-workflow init --host codex --config examples/preferences.json`。已有配置的项目请直接[调整角色分工](#角色分工)。

### 工具是怎么选出来的

1. **先看你这次的要求。** 临时指定的执行平台和模型只作用于当前任务。
2. **再看角色和项目。** 例如审查优先使用 `roles.review.platform`，留空时继承 `defaults.platform`。同名设置以本机偏好为先。
3. **没有固定偏好时自动选择。** 内置子代理使用当前编程助手。外部派发优先查找同平台 CLI，再查其他已安装的 CLI。只找到程序还不能证明账户已登录。

当前平台按命令的 `--host`、环境变量 `AGENT_WORKFLOW_HOST`、唯一可识别的会话标记依次确定。无法唯一识别时，直接传入平台 ID。切换会话不会改变项目默认平台。

例如你在 agy 里临时指定 Claude 审查已有的任务书，可以运行下面的命令。前提是已安装相应 CLI，并将任务书放在指定位置。

```sh
agent-workflow run review docs/workflow/tasks/api.md --host agy --platform claude --wait
```

## 角色分工

默认角色包括 `research` 调研、`build` 实现、`review` 独立审查和 `final` 终检。内置子代理或外部 CLI 需要满足角色的权限与模型要求。主会话只在当前工作需要时才派发。

在项目配置的 `roles` 下，审查角色的默认值如下。编辑已有配置时，修改对应的条目，避免重复定义 `roles`。

```yaml
roles:
  review:
    description: 独立审查与复验
    readOnly: true
    platform: null
    model: ""
    effort: ""
    fallback: ""
```

| 字段 | 如何选择 |
| --- | --- |
| `platform` | 默认 `null` 继承项目的执行平台。可填[平台 ID](hosts.md#平台列表) |
| `model`、`effort` | 留空时，外部 CLI 在目标目录使用自己的模型和推理档位。团队写入平台专属模型时一并指定平台 |
| `fallback` | 留空继承项目备用平台，`null` 单独关闭。主备相同时不会切换 |

下面把本机的审查任务交给 Claude，额度用尽时允许使用 Codex。两者都需要事先安装并登录。

```sh
agent-workflow config set roles.review.platform claude
agent-workflow config set roles.review.fallback codex
agent-workflow config show --host codex
```

只想沿用默认分工时，用 `config unset` 分别移除这两项。外部 CLI 不会继承主会话临时选择的模型。通过命令设置的本机模型和档位带有平台归属，切换平台后不会把旧参数传给新程序。备用平台沿用它自己的默认设置。

需要新角色时，可以用 `agent-workflow config role database "核查迁移和回滚" --readonly` 定义只读角色。较长的项目职责可写到 `.agent-workflow/roles/名称.md`，项目说明优先于包内同名说明。团队要求跨平台审查或独立终检时，用 `preferences.crossReview` 或 `preferences.independentReview` 指定受约束的实现角色。跨平台审查还需要给 `review` 指定其他平台。默认不要求第二个平台。

### 按需查询模型

```sh
agent-workflow config show --models codex --json
```

省略 `codex` 可以查全部平台。普通启动和日常派发不会逐一查询模型。`roles[].model` 与 `effort` 是显式设置，`discovery` 是平台给出的信息和来源，`effective` 汇总选中平台的可用信息。查询不到的值留空，仍能正常派发。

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

使用 [ACP](https://agentclientprotocol.com/protocol/v1/session-config-options) 时，工具通过本机 CLI 的标准输入输出读取会话配置，不发送推理请求。部分 CLI 会留下空会话。Claude Code 显示的配置只是线索，组织策略或模型自己的设置仍可能改变实际值。

## 派发配置的生效范围

| 文件或目录 | 保存的内容 |
| --- | --- |
| `.agent-workflow/config.yaml` | 项目策略和团队角色 |
| `~/.agent-workflow/workspaces/<仓库键>/local.yaml` | 通过 `config set` 写入的个人偏好 |
| 同一目录下的 `executor.json`、`executors.json` | 本机自定义程序 |
| 同一目录下的 `runs/`、`hosts/` | 外部任务回执、日志、报告和平台接入记录 |

同一用户的关联工作树共用本机设置。独立克隆各自保存。本机目录由 Git 公共目录的真实路径和文件系统身份确定，移动仓库、重建 Git 目录或更换数据根可能改变查找位置。先处理现有任务并备份本机资料。需要自定义时，各平台统一把 `AGENT_WORKFLOW_DATA_DIR` 设为工作区外专用目录的完整绝对路径，指向 `workspaces/` 的上一级。请使用完整目录名，避开短路径别名、符号链接和共享目录。

从旧版本迁移时，工具先在目标盘临时目录复制偏好、执行平台、接入记录、回执与备份，成功后切换位置。旧文件保留。运行锁、单次授权和会话判断不会迁入。更早的 Git 公共目录记录也可以导入。受 Git 跟踪的旧本机设置不能直接作为可信配置迁入。详见[升级与卸载](upgrade.md)。

本机还可调整 `defaults.platform`、`defaults.fallback`、`defaults.timeoutMinutes`、`defaults.capacityRetries`、`providers.平台.limit`、`preferences.stallMinutes` 和 `preferences.rethinkAfter` 等。旧 JSON、`primary`、`executor`、`gpt` 和模型偏好的兼容规则见[旧配置与命令](upgrade.md#旧配置与命令)。

## 运行检查和回收

### 为什么还没有输出

外部任务默认不限时。每 20 分钟记录一次进程状态、运行时长、最近活动和空闲时间，写入任务也会比较工作区。用 `agent-workflow status --pending --json` 查看 `lastCheck`。`wait` 会把运行摘要写到标准错误，保留标准输出给报告。安静一段时间不会自动终止任务。

- 需要限制单次执行时长时，设置 `defaults.timeoutMinutes` 为 1 到 1440 的整数。省略或设为 `null` 表示不限时。
- 平台暂时繁忙时默认重试两次。只有明确的额度故障且已配置备用平台才会尝试切换。已部分写入时交给主会话核对，避免重复修改。
- 执行者每次使用独立的 `TEMP`、`TMP` 和 `TMPDIR`。任务结束后回收该次临时目录和所属进程。Windows 使用作业对象，其他系统使用进程组。退出前将交付物写到任务指定的位置，需要保留的预览服务由主会话启动。

### 怎样写任务书

把正式的 A 编号、负责路径、引用和拆分说明写在正文。顶层围栏代码块仅用作示例。可写任务的负责路径如果只在示例里出现，需要移到正文。可以用 `agent-workflow check-task examples/task.md` 检查[示例任务书](../examples/task.md)。

外部写入和 `check-task` 默认在 8 个不同的验收编号或 10 个范围条目时提醒。达到默认值仍可继续。设定 `guards.maxCriteria` 或 `guards.maxFiles` 后，达到显式阈值时需要在任务书正文说明分工或不能拆分的原因。设为 `null` 可单独关闭，`config unset` 恢复继承。统计包括引用的 Markdown 文档。只读派发跳过这项检查。`guards.subagentContextTokens` 默认关闭，需要平台提供 token 计数。

内置子代理的权限由当前编程助手控制。可写或权限不明确的子代理需要单独一行 `任务书：docs/workflow/tasks/名称.md`。默认角色为 `build`，其他角色另写一行 `角色：角色名`。仅 agy 的内置 research 和 Claude 的内置 Explore、Plan 可以在轻量只读调研时直接使用简短说明。自称只读不会改变工具权限。

主会话负责分配共享文件和业务依赖。可选的 `agent-workflow check-task --parallel --group src/a test/a --group src/b` 只比较显式给出的路径是否同名或互相包含。内置派发无需额外执行该命令。外部任务复查还会检查负责路径上级目录中的已知共享配置。

### 返工时哪些内容会传给执行者

外部任务返工时沿用当前任务书，完整附带本次退回原因和上一轮报告或节选。可写任务连续退回两次后，能核对同一任务链时再附前一次退回原因的前 320 个 UTF-16 码元。轮数只用于提供线索。`preferences.rethinkAfter` 仍只控制原有的轮数提醒。

执行者根据已有证据决定下一步，无须主会话标注错误类型或额外查历史。

- **同一次事故**。延长等待和轮询重读都没能解决空表，且都假定数据只是晚到。第三次改动前，先对照同一请求的实际返回值和导出器输入，检验这个假设。换平台、重复跑同一命令或两次退回涉及不同验收项，不满足条件。
- **两次独立事故**。导入和对账各有独立样本，均能定位到长编号转浮点数丢失精度。此时执行者须用 `correct`，在授权内验证防复发措施。相同症状、重复反馈或只有旧工单标题都不足以确认复发。

这两条是执行者指引，外部写入任务随派发收到，原生子会话由宿主在能识别子会话的启动事件中提供。只读任务保持只读。CLI 不自动判断根因，也不增加 `done` 门槛。

自动收取和返工复用同一节选规则。报告不超过 4,096 个 UTF-16 码元时保留全文。更长时保留首尾各 1,024 个码元，中间至多 1,536 个码元，先列失败和风险，再列验收等线索。节选可能漏项，完整报告仍可按输出路径或用 `agent-workflow wait 任务编号` 查看。

## 配置来源与执行权限

- **Codex** 写入使用 `workspace-write`，只读使用 `read-only`。自动审批默认关闭。仅在本机明确需要时用 `agent-workflow config set providers.codex.autoApproval true` 开启，设为 `false` 或用 `unset` 恢复关闭。历史共享开关和 Git 跟踪的设置不能授权。计划与启动之间若审批、角色、时限或重试策略发生变化，任务会暂停在失败状态，请核对后重派。
- **agy** 写入沿用本机模式并保留 `--sandbox`，只读固定使用 `--mode plan`。可以用 `config set providers.agy.mode auto` 或 `accept-edits` 选择模式，后者可自动允许文件编辑。终端命令仍受平台权限限制。参见 [agy 执行模式](https://antigravity.google/docs/cli/modes/)。
- **其他程序** 用 `config show --json` 的 `capabilities[].readOnly` 和 `readOnlyMode` 查看实际约束。支持的方式包括命令行参数、沙箱参数、工作区检查和自定义程序声明。Kiro 使用工作区检查。这只能发现检查范围内的变化，不能替代操作系统隔离。

## 本机自定义程序

如果团队有自己的命令行工具，可以让主会话用 `agent-workflow config platform 名称 本机文件.json` 注册，再给角色设置该平台。旧的 `config platform 本机文件.json` 会注册为 `generic`。

```json
{
  "executable": "/absolute/path/to/program",
  "args": ["run"],
  "readOnlyArgs": ["--read-only"],
  "modelArgs": ["--model", "{value}"],
  "effortArgs": ["--effort", "{value}"]
}
```

将示例中的路径和参数换成实际值。只接受可执行文件的绝对路径和参数数组。Windows 可用 `node.exe` 的绝对路径加脚本完整路径。程序在目标工作树中启动，从标准输入读任务，向标准输出写最终报告，日志写到标准错误。支持 ACP 时可设置 `acpArgs`，查询模型时会替换常规 `args`。

没有 `readOnlyArgs` 的程序不能接收只读任务。只有程序自身保证只读时才应声明空数组。请勿把密钥写进参数、项目配置或任务书。只对可信项目启用自定义 Git 检查和钩子。

如果程序已经拿到单次尝试的结构化用量，可以在标准错误的最后一行输出如下 JSON。此项可选，工作流不要求模型生成用量。标准输出仍留给任务报告。

```json
{"type":"agent-workflow.usage","inputTokens":1200,"cachedInputTokens":800,"outputTokens":150,"costUsd":0.01}
```

`inputTokens` 包含缓存命中数，总量为输入加输出。未知的缓存和费用字段直接省略。`stats` 只读取每次尝试日志的末尾 4 KiB，无法识别的用量不影响任务状态。
