# 执行器与配置

## 配置归属

角色分工、执行器和模型偏好由 `agent-workflow config` 管理。主会话通过本机 CLI 派发任务，执行者只需按任务书返回结果。

工作流选择、项目知识、个人记忆和归档设置由 [Comet 官方工具](https://github.com/rpamis/comet) 管理。需要修改这些设置时，主会话先查阅项目里的 Comet 指引和对应命令的 `--help`。从旧版迁移时，原有的 `config set native.*` 和 `config set integrations.*` 已停用。

## 如何看当前配置

安装时主会话检查本机 PATH。无需逐个配置模型。已有项目保留原有通道顺序。默认使用第一种能找到的 CLI，所有角色可以共用。没有外部程序时可直接在主会话工作。这个项目的分工只要设一次，各次派发共用。

主会话通过 `agent-workflow config show --json` 查看角色、覆盖来源和可用程序。执行时不传未指定的模型或档位，由该 CLI 在目标目录自行应用用户偏好、项目配置和登录状态。发现的模型不会自动写入项目，也不会自动选取列表第一项。

### 按需查询模型

下面的命令供主会话在用户问起时调用。只查一个执行器用 `agent-workflow config show --models gpt --json`，查全部时省略 gpt。普通启动、派发和配置检查不会逐一启动这些程序。

| 通道 | 运行的本地命令 | 模型信息来源 |
| --- | --- | --- |
| gpt | codex exec | [本地 App Server](https://developers.openai.com/codex/app-server/) 的 config/read 与 model/list |
| agy | agy -p | [当前模型](https://antigravity.google/docs/cli/commands/model/) 和 agy models |
| claude | claude -p | [本机与项目配置](https://code.claude.com/docs/en/model-config)及环境变量提供的线索 |
| gemini | gemini -p | gemini --acp |
| opencode | opencode run | opencode acp，必要时用 opencode models 补充列表 |
| copilot | copilot -p | copilot --acp --stdio |
| kiro | kiro-cli chat --no-interactive | kiro-cli chat --list-models --format json |
| cursor | cursor-agent 或可识别的 Cursor agent | models 命令 |
| qwen | qwen -p | qwen --acp |

`discovery` 返回 CLI 提供的当前值、目录和来源。`roles[].model` 与 `effort` 表示工作流显式设置，留空即继承。`effective` 汇总选中通道可获得的信息。查询不到的值留空，仍能正常派发。Claude Code 的配置仅作提示，组织策略或按模型保存的设置可能改变实际值。可见模型不代表已验证账户权限。

[ACP](https://agentclientprotocol.com/protocol/v1/session-config-options) 查询只通过本机 CLI 的标准输入输出读取会话配置，不发送任务或模型推理请求。有些 CLI 会保存空会话。日常任务直接启动对应命令，保留本机权限。只读角色使用 CLI 支持的规划或工具限制、任务书和工作区变化检查。Kiro 沿用本机权限。工作区检查用于发现改动，无法替代操作系统隔离。

## 派发配置的生效范围

| 范围 | 操作 |
| --- | --- |
| 团队 | .agent-workflow/config.json 记录共享角色和项目策略。简短职责用 config role 添加。复杂规则可另写 .agent-workflow/roles/名称.md，项目说明优先于包内同名说明 |
| 本机当前项目 | config set 和 config unset 管理 Git 公共目录下的 agent-workflow/local.json。与同仓库关联的工作树共享，独立克隆各自生效 |
| 当前任务 | run 的 --provider 和 --model，只作用于这次派发 |

切换角色或默认执行器时，工作流会停止使用上一执行器的角色模型和档位。共享配置保留不动。

本机可调 defaults.primary、defaults.fallback、defaults.timeoutMinutes、defaults.capacityRetries、roles.名称.primary、roles.名称.fallback、roles.名称.model、roles.名称.effort、providers.通道.model、providers.通道.effort、providers.通道.limit、preferences.stallMinutes、preferences.rethinkAfter。角色的显式选择优先于通道默认值，选择具体参数时优先本机同名键。备用设为 null 关闭。删除本机键会恢复继承。程序执行超时的初始值为 60 分钟，容量忙暂时重试 2 次，空闲提示和返工提醒默认关闭。只有明确的额度故障且配置了备用通道，才尝试切换。重试前会比对工作区，已部分写入时交给主会话核对。

```shell
agent-workflow config show --json
agent-workflow config set defaults.primary agy
agent-workflow config set roles.review.model MODEL_ID
agent-workflow config unset roles.review.model
agent-workflow config role database "核查迁移和回滚" --readonly
```

示例中的通道和模型需替换为本机可用值。配置了跨通道复查的项目需要给实际审查角色选择其他通道。可在共享配置的 preferences.crossReview 和 independentReview 填入受约束的实现角色名，分别要求关联其他通道的 review 和独立 final。默认无需第二个执行器。

按用户需要用 `config set guards.maxCriteria 数值`、`guards.maxFiles` 和 `guards.subagentContextTokens` 设置本机检查，默认均关闭。普通任务书达到指定验收项或文件数时提示拆分，确需整体交付可写明不可拆分理由。上下文检查依赖宿主提供 token 计数。恢复默认用 config unset。

### 可选的分工

用 `agent-workflow config role api "维护接口与数据契约"` 增加角色。派发时用 `agent-workflow run api tasks/api.md`。只有用户提出具体的模型偏好时才写入 `roles.api.model`。

### agy

写入任务默认沿用本机 agy 的模式，保留 --sandbox。只读任务固定使用 --mode plan。希望在这个项目显式指定写入模式时，使用 `config set providers.agy.mode auto` 或 `config set providers.agy.mode accept-edits`。使用 `config unset providers.agy.mode` 恢复继承。accept-edits 可自动允许文件编辑，执行终端命令仍受 agy 的权限设置约束。参见 [agy 执行模式](https://antigravity.google/docs/cli/modes/)。

## 本机自定义程序

用户需要接入其他程序时，主会话用 `agent-workflow config executor 名称 本机文件.json` 注册。可同时注册多个名称，沿用 `roles.角色.primary` 选择。旧的 `config executor 本机文件.json` 仍注册为 generic。支持 ACP 的程序可以提供 `acpArgs` 数组，查询时用该数组替换常规 args。执行器在目标工作树以独立进程启动，从 stdin 读任务，向 stdout 写最终报告，在 stderr 写日志。命令只接受绝对可执行文件路径和参数数组。Windows 可选 node.exe 加脚本完整路径。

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

执行器通过标准输出返回报告。主会话按任务书核对实际结果。
