# agent-workflow

面向 Claude Code、Codex 等 AI 编程助手的多代理协作工作流，支持**子代理任务派发**与**可恢复长程任务**。

- **子代理任务派发** — 当前会话中的助手按任务规模和职责分工，将开发和审查任务分派给内置子代理或外部命令行工具。相互独立的任务可以并行执行。
- **可恢复长程任务** — 工作流在本机保存外部任务的状态、执行报告和验证记录。新会话可以核对进度、复查已有交付，或重新派发已中断的任务。
- **项目知识沉淀** — 通过模块索引、工程笔记和任务历史，跨会话查找代码入口、设计依据和验证结果。
- **需求生命周期管理** — 集成 [Comet](https://github.com/rpamis/comet)，支持需求分析、规格设计、用户验收与归档。

例如，编辑器连续保存时偶尔丢失最后一次修改。你可以让 Claude Code 复现并修复问题，由 Codex 独立审查。即使更换会话，也可以根据执行报告和交接记录继续验证尚未覆盖的弱网场景。

[![Windows 和 Linux 测试](https://github.com/yanmoon321/agent-workflow-v2/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/yanmoon321/agent-workflow-v2/actions/workflows/ci.yml)
[快速开始](#快速开始) · [日常用法](#日常用法) · [下载 v2.4.7](https://github.com/yanmoon321/agent-workflow-v2/releases/tag/v2.4.7) · [升级指南](docs/upgrade.md)

## 快速开始

用能执行终端命令的编程助手打开你的 Git 项目。只用一个助手就可以开始。要让另一个助手参与审查，请先在本机安装并登录它的命令行工具。

支持 Claude Code、Codex、Antigravity、Gemini CLI、GitHub Copilot、Cursor、Kiro、Qwen Code 和 OpenCode。[查看各平台的接入方式](docs/hosts.md#平台列表)。

### 1. 让助手安装并接入

把下面这段发给当前助手。它需要 Git、npm 和 Node.js（22.x 至少 22.18.0，或 24 及以上版本）。

```text
请在当前项目接入 agent-workflow，按这个仓库的 README 操作。
https://github.com/yanmoon321/agent-workflow-v2

先检查本机环境和项目配置。如果已有旧版，先按升级指南核对未完成的任务。
需要安装时，从 GitHub 正式版下载 .tgz，核对 SHA256SUMS.txt 后再安装。
为当前编程助手完成接入，保留已有的 Comet 配置、项目指引和钩子。
检查接入结果，告诉我改了哪些文件、是否需要重启会话。
```

长期维护的项目建议再加一句“请同时接入 Comet，已有配置就沿用”。[什么时候用 Comet？](#我需要-comet-吗)

<details>
<summary>手动安装和检查（以 Claude Code 为例）</summary>

已经在用旧版？先按[升级指南](docs/upgrade.md)检查未完成的任务。本机已有独立安装的 Comet 时，请先[检查命令路径](docs/upgrade.md#已有独立的-comet)，避免覆盖原有程序。

下载 [agent-workflow-2.4.7.tgz](https://github.com/yanmoon321/agent-workflow-v2/releases/download/v2.4.7/agent-workflow-2.4.7.tgz)，与[校验文件](https://github.com/yanmoon321/agent-workflow-v2/releases/download/v2.4.7/SHA256SUMS.txt)核对后，在下载目录直接安装，无需解压。

```sh
npm install --global --offline --ignore-scripts ./agent-workflow-2.4.7.tgz
agent-workflow --version
```

版本应显示 `2.4.7`。进入要开发的 Git 仓库根目录，执行以下命令。使用 Codex 时将两处 `claude` 换成 `codex`。

```sh
agent-workflow init --host claude
agent-workflow status --pending --host claude
```

首次接入会写入项目指引、技能、配置和平台钩子。用 `git status --short` 查看变化。新项目通常会看到接入状态为 `installed`，随后显示“没有匹配的任务”，表示当前没有待处理的外部任务。

</details>

### 2. 试一次只读任务

按平台提示信任项目或启用钩子，重新打开会话。把“自动保存”换成你项目里的功能。

```text
请只读检查自动保存。找到代码入口、相关测试和以前的改动记录，列出文件路径。
如果没有历史记录，就根据当前代码说明保存流程，标出还不能确定的地方。
```

第一次使用时，项目里可能还没有记录。助手可以从源码和测试查起。以后再问，它还能检索团队保留的[工作记录和 Comet 归档](docs/history.md)。

## 日常用法

以下示例以 Claude Code 为主会话、Codex 为独立审查者。你可以按项目需要[调整角色和平台](docs/integrations.md#角色分工)。主会话负责分工，最终核对代码差异和测试结果。

**由 Claude Code 修复，交给 Codex 独立审查**

```text
连续保存两次，偶尔会丢掉最后一次修改。请先复现，再修复并补回归测试。
请让 Codex 独立审查，重点看第一次请求比第二次更晚返回的情况。最后告诉我怎么验证。
```

**并行处理两件事**

```text
修复导出文件名乱码，再给搜索框补键盘操作测试。
先判断两件事能否独立验证。可以的话分开做，最后一起检查改动和测试结果。
```

**查清以前为什么这样改**

```text
自动保存为什么要加版本号？请找出当时的记录、现在的实现和对应测试。
把记录里明确写过的原因和你根据代码推测的原因分开说。
```

**换个会话继续**

```text
今天先到这里。请写一份交接，记下复现步骤、已验证的结果和还没测的弱网场景，
再给我一段明天可以直接发给新会话的提示词。
```

**接手意外中断的长程任务**

```text
上次验证自动保存时会话中断了。请接着上次的进度，核对当前代码改动。
先看未结任务摘要，按需打开报告。测试还在运行就继续跟踪，已有结果的先复查。
确认进程已停止后，再判断中断的任务是否需要重派。
最后告诉我哪些场景已经通过，哪些仍需验证。
```

遇到需要反复查阅资料的长任务，助手可以[按需获取更新的上下文](docs/history.md#长任务如何避免重复阅读)。换人接手或上下文被压缩后，先重新读取相关资料。

### 复盘和纠错

从 2.4.7 开始，`reflect`、`correct` 和 `no-prose` 可以独立使用。直接告诉助手遇到了什么问题，或在请求中点名技能。已有项目请先[更新项目指引](docs/upgrade.md#3-更新项目并核对)，再打开新会话。

| 想解决的问题 | 可以这样说 |
| --- | --- |
| [reflect](skills/reflect/SKILL.md) 提炼经验 | 这次验收离线包才发现漏了资源。下次怎么避免，哪些经验值得留下？ |
| [correct](skills/correct/SKILL.md) 防止复发 | 导入和批处理又分别绕过了保存入口。找出共同原因，用旧例验证能挡住它。 |
| [no-prose](skills/no-prose/SKILL.md) 精简 AI 指令 | 只读审查项目里的 AI 指令。哪些已有自动检查，哪些仍需保留？ |

同一问题换了两种修法仍未通过同一检查，执行者先验证两种修法共同依赖的假设。已有证据确认两次独立事故根因相同，执行者在任务范围内用 `correct` 防复发。主会话沿用原来的复验步骤。[查看判定示例和报告规则](docs/integrations.md#返工时哪些内容会传给执行者)。

日常检查无需运行模型对照实验。只有明确要求评测时才使用[盲评方法](skills/no-prose/references/evaluation.md)。技能不会自行提交、发布或推进 Comet 阶段。

## 我需要 Comet 吗？

**推荐在长期项目中搭配 [Comet](https://github.com/rpamis/comet) 使用。** 改一句文案、补一条测试、修一个容易复现的小问题，直接告诉助手就行，无需为每件小事启动 Comet 流程。

比如给编辑器增加离线草稿，断网时怎么保存、恢复联网后如何处理冲突，都需要先和你确认。这类需求适合用 Comet 记录约定、跟进验收和归档。归档后，你可以把这次需求和日常修复放在一起检索。

```text
用 Comet 规划离线草稿功能。先和我确认断网保存、跨设备冲突和恢复失败时的行为，
整理出可验证的验收条件。等我确认方案后再开始实现。
```

**查资料无需创建变更。** 安装后，即使项目还没接入 agent-workflow，也能在 Git 仓库中检索已有的模块入口、普通任务记录和 Comet 归档。需要补充资料时，可以再查[本机项目知识](docs/history.md#使用-comet-深查)。

```text
请只读查一下离线草稿为什么采用当前的冲突处理方式。先找项目里的历史记录和归档，
如果证据不足，再按查到的代码路径补查 Comet 本机知识。列出依据和当前代码位置，不要创建变更。
```

启用 Comet 的 Supervisor 后，由它管理同一变更下的子任务、依赖和恢复。主会话按官方进度接手，避免重复派发。

安装包自带官方 Comet 0.6.0 命令行工具。接入 agent-workflow 时默认不启用 Comet。选择启用时，初始化可能需要联网下载额外组件。

<details>
<summary>手动接入 Comet</summary>

| 项目现状 | 在项目根目录执行 |
| --- | --- |
| 两者都没接入，希望一起用 | 首次安装时用 `agent-workflow init --host claude --comet` 代替普通初始化 |
| 已有 Comet，想增加任务分工 | `agent-workflow init --host claude`，保留原有 Comet 设置 |
| 已有 agent-workflow，想启用 Comet | `comet init` |

</details>

## 使用指南

[平台接入与排查](docs/hosts.md) · [角色、模型和权限](docs/integrations.md) · [交接与历史检索](docs/history.md) · [升级与卸载](docs/upgrade.md)

想了解外部任务的耗时、返工和用量，可在项目内运行 `agent-workflow stats`。[统计口径与数据范围](docs/hosts.md#查看执行效率与用量)

团队可以通过 Git 共享任务书、模块索引、工作记录和交接。外部任务的详细报告、日志和个人偏好默认保存在本机。换电脑前，请把需要共享的结论写进[项目文档](docs/history.md#哪些文件适合提交)。

遇到问题请[提交 Issue](https://github.com/yanmoon321/agent-workflow-v2/issues)，附上系统、版本、使用的平台和复现步骤，删去密钥和私人信息。项目由 [@yanmoon321](https://github.com/yanmoon321) 维护，欢迎[参与开发](CONTRIBUTING.md)。

## 许可

agent-workflow 采用 [MIT 许可证](LICENSE)。

`reflect`、`correct` 和 `no-prose` 改编自 [pstack](https://github.com/cursor/plugins/tree/main/pstack)，Copyright (c) 2026 Lauren Tan。随包和安装的技能保留[原始 MIT 许可](skills/LICENSE.pstack)。

随包提供的 [Comet](https://github.com/rpamis/comet) 同样采用 [MIT 许可证](https://github.com/rpamis/comet/blob/master/LICENSE)，Copyright (c) 2026 rpamis。安装包保留了 Comet 和其他第三方组件的原始许可声明。
