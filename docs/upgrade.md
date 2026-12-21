# 升级、迁移与卸载

如果你第一次接入这个项目，请从[快速开始](../README.md#快速开始)安装。下面的步骤适用于已经在用 agent-workflow 的项目。

## 升级到 2.4.6

从 2.4.5 升级时，原有任务、模块索引和归档都可以沿用。新版 `status --pending` 按工作树汇总未结任务，脚本请继续使用 `--json` 读取完整回执。补查本机知识时可[指定代码路径](history.md#使用-comet-深查)。

随包的 Comet 仍为 0.6.0。若从 2.4.4 升级，Comet 会从 0.5.9 更新到 0.6.0。升级不会自动启动 Comet 变更或扩大文档检索范围。本机已有独立版 Comet 时，请先[核对安装位置](#已有独立的-comet)。

可以把下面这段交给编程助手。

```text
请按项目升级指南将 agent-workflow 升级到 2.4.6。先核对未完成的外部任务、
Comet 变更和本机命令来源。如有正在执行或待复查的任务，先向我说明。
从正式发布页下载并校验安装包，保留已有指引、钩子和个人设置。
更新后检查两个命令的版本、当前平台接入状态和项目差异。
```

### 1. 用旧版本检查未完成的工作

在项目根目录运行下面两条命令。如果用了多个 Git 工作树，请分别核对各自的任务。

```sh
agent-workflow --version
agent-workflow status --pending --json
```

如果仍在使用 2.4.3，请把 `--pending` 换成 `--active`。已启用 Comet 的项目还应按官方流程核对进行中的变更。

有正在执行或等待复查的外部任务时，先在原工作树收尾。请主会话检查实际改动和测试结果。贸然更新项目文件可能改变复查时需要比对的工作区快照。

### 2. 更新本机命令

下载 [agent-workflow-2.4.6.tgz](https://github.com/yanmoon321/agent-workflow-v2/releases/download/v2.4.6/agent-workflow-2.4.6.tgz)。安装前请将文件的 SHA-256 与[校验文件](https://github.com/yanmoon321/agent-workflow-v2/releases/download/v2.4.6/SHA256SUMS.txt)比对。在下载目录执行以下命令。

```sh
npm install --global --offline --ignore-scripts ./agent-workflow-2.4.6.tgz
agent-workflow --version
comet --version
```

随包提供的两个命令应分别显示 `2.4.6` 和 `0.6.0`。如果版本没有变化，请先检查终端和编程助手用的是哪一份程序。PowerShell 可用 `Get-Command agent-workflow,comet -All`，macOS 或 Linux 可用 `command -v agent-workflow comet`。

### 3. 更新项目并核对

回到已有的 Git 项目根目录。以 Codex 为例，其他平台请替换[平台 ID](hosts.md#平台列表)。

```sh
agent-workflow update --host codex
agent-workflow status --pending --host codex --json
agent-workflow config show --host codex
git status --short
```

检查角色、模型偏好和旧任务是否都在，再按编程助手的提示重新加载项目。已接入 Comet 的项目可以运行 `comet status` 查看原需求。无需重新执行 `init`。项目中已有的 Comet 技能由官方工具更新。

## 从 2.4.3 或更早版本迁移

| 原先的用法 | 升级后怎么做 |
| --- | --- |
| 在 `.agent-workflow/runtime/` 找个人配置和任务报告 | 更新时迁到用户目录，旧文件保留。用 `config show` 和 `status` 先核对结果 |
| 手工执行 `accept ID --confirm` | 主会话复查外部任务后用 `done` 完成。旧的 `accepted` 和 `done` 记录仍可读。请从脚本移除额外的 `accept` 步骤 |
| 在共享配置里打开 Codex 自动审批 | 默认关闭。只有本机设置的 `providers.codex.autoApproval` 可以生效。升级不会替你开启 |
| 通过项目里的 `WORKFLOW.md` 找协作指引 | 从 [Skill 入口](../skills/agent-workflow/SKILL.md)按需读取。工具会移除未改动的旧版托管文件，保留手改版本并提示核对 |
| 依靠固定交接文件继续工作 | 已配置的固定路径可以沿用。新项目按时间与主题生成[交接文档](history.md#换个会话继续) |

如果升级提示暂缓，请先在原工作树核对正在运行或待复查的任务，再重复 `update`。本机数据切换后，避免与旧版 CLI 交替使用。迁移不会复制一次性授权。详见[本机目录与迁移限制](integrations.md#派发配置的生效范围)。

## 旧资料去哪里找

- 旧的 `docs/AI-NOTES.md` 在迁移前仍可查。运行 `agent-workflow index sync` 会校验格式及 Git 可见性，并在本机 `backups/` 保存原文。新索引与备份核对无误后，再决定是否移除旧文件。名称冲突、无法识别或目标被忽略时，请先处理提示。
- `workflow/history/` 和 `docs/worklog/` 中的记录仍参与检索。已引用的 `workflow/notes/`、`docs/ai-notes/` 笔记继续原位更新。已有待办继续使用。读取交接时会比较新旧目录中的日期。
- 新文档默认写在 `docs/workflow/`。内置子代理仍可引用旧的 `.agent-workflow/tasks/`。如果原来已将普通记录接入本地 Comet，请确认允许扩大检索范围后再运行 `agent-workflow index connect-comet`。
- 原 JSON 会保留供核对，生成 YAML 后以 YAML 为准。旧 JSON 中的项目级 60 分钟时限，以及未修改过的旧 YAML 默认时限会迁为不限时。本机覆盖值保留。如果团队需要 60 分钟上限，请在升级后明确设置。详见[配置说明](integrations.md#运行检查和回收)。

## 更早的版本

从 2.4.0 或 2.4.1 升级，同样先处理待核验的交付，再更新项目。自定义指引会保留，可以与新模板逐项对照。

从 2.2.0 或 2.3.0 升级，先用原版完成进行中的 `flow` 任务。自 2.4.0 起，需求流程由 Comet 负责。2.3.0 的普通派发和报告仍可用。首次使用官方技能时运行 `comet init`。

## 旧配置与命令

升级时，旧平台的专属模型和推理档位会随使用它们的角色迁移。原来自动选平台的角色如果已有专属偏好，会同时保留对应平台。其余角色继续自动选择。旧的 `primary`、`executor` 和 `gpt` 会按新配置识别，旧 YAML 里的 `executor` 变为 `platform`。尚未分配角色的 CLI 不会自动绑定模型。旧的 `providers.名称.model` 和 `providers.名称.effort` 改用[角色字段](integrations.md#角色分工)。

| 旧用法 | 现在怎么做 |
| --- | --- |
| `status --active` | 新脚本用 `status --pending`，旧参数仍可用 |
| `record`、`recall --deep`、`notes --set`、`notes --connect` | 旧脚本仍可运行，新用法见[项目历史](history.md)。`notes --changed` 继续输出受影响模块的原文 |
| `guide` | 兼容保留。用 `comet-guide` 看官方指引，`validate guide` 检查项目说明 |
| `--provider`、`config executor` | 兼容保留。新配置用 `--platform` 和 `config platform` |
| `config set native.*`、`config set integrations.*` | 已停用。相应流程和集成设置由 Comet 管理 |

从 2.4.6 升级到包含独立技能的版本后，运行 `agent-workflow update --host codex`（Claude Code 使用 `claude`），重新打开项目会话。已有同名技能会保留。若项目指引由你维护，可以直接点名使用[复盘和纠错技能](../README.md#复盘和纠错)。

`reflect`、`correct`、`no-prose` 及对应的 `template` 命令仍能显示指引，`template RETRO` 沿用 `reflect`。命令本身不会调用模型。旧版 `--full` 生成的四份模板只在内容未改时移除。你修改过的模板仍对原 CLI 入口生效，独立技能读取各自的 `SKILL.md`。如需统一，请核对差异后把定制内容迁入项目技能。

## 已有独立的 Comet

agent-workflow 的安装包同时提供 `agent-workflow` 和 `comet`。两个安装来源可能会争用同一个命令名。若希望保留现有全局程序，可用独立的 npm 前缀安装本包。

```sh
npm install --global --prefix ./workflow-tools --offline --ignore-scripts ./agent-workflow-2.4.6.tgz
```

示例将工具放入当前目录的 `workflow-tools`，请选一个会长期保留的位置。在 Windows 上，命令位于该前缀目录，在 macOS 和 Linux 上位于它的 `bin/`。将相应路径加入编程助手的 PATH 后，检查命令来源和版本。不要强制覆盖已有程序。

## 卸载

在需要退出协作的项目中先处理未完成的外部任务。仍能使用 CLI 时，运行 `agent-workflow uninstall`，再用 `git status --short` 查看改动。程序只撤回仍可识别为工具管理的内容。你自己的指引、其他钩子、Comet 文件和已有任务报告会保留。

所有项目都不再需要这份全局安装后，可运行 `npm uninstall --global agent-workflow`。使用独立前缀安装时，卸载也要传入同一 `--prefix`。卸载本包会同时移除这份安装提供的 `comet` 命令。
