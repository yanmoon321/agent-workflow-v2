# agent-workflow

**agent-workflow 是一个在 Git 项目里协调 AI 编程助手的命令行工具。**

你可以在 Codex 里提需求，让 Claude Code 独立审查改动。第二天换个会话，还能查到上次改了什么、为什么改、哪些测试没跑。

[![Windows 和 Linux 测试](https://github.com/yanmoon321/agent-workflow-v2/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/yanmoon321/agent-workflow-v2/actions/workflows/ci.yml)
[下载 v2.4.4](https://github.com/yanmoon321/agent-workflow-v2/releases/tag/v2.4.4) · [快速开始](#快速开始) · [升级已有项目](docs/upgrade.md) · [支持的平台](docs/hosts.md)

## 一次任务怎么完成

假设你在 Codex 里开发一个编辑器。用户反馈，连续保存两次，偶尔会丢掉最后一次修改。你可以这样描述问题。

> 请复现连续保存时丢字的问题，修好后补一条回归测试。让 Claude Code 独立审查，再告诉我怎么验证、还有哪些情况没测。

你正在使用的 Codex 对话就是**主会话**。它负责分工和核对结果。agent-workflow 负责把任务交给指定的工具，跟踪进度并保存外部任务的报告。

1. **分工。** Codex 查找保存入口和历史记录，写下允许修改的文件和验收条件。实现任务可以交给内置子代理，也可以交给本机的 AI 命令行工具。
2. **复查。** 实现完成后，Claude Code 独立审查。主会话还要看代码差异，确认测试确实模拟了“先发出的请求后返回”。
3. **接着做。** 如果还有弱网场景没测，你可以说“写份交接，明天继续”。新会话可以从交接里看到如何复现、改了什么、还缺哪项验证。

只用一个编程助手也可以。问答和小改可以直接完成。要让另一个工具参与，先在本机安装并登录它的命令行程序（CLI）。

支持 Codex、Claude Code、Antigravity、Gemini CLI、GitHub Copilot、Cursor、Kiro、Qwen Code 和 OpenCode。[各平台的接入方式](docs/hosts.md#平台列表)有所不同。

## 快速开始

你需要一个 Git 仓库、一个可用的 AI 编程助手、npm 和 Node.js（22.x 至少 22.18.0，或 24 及以上版本）。下面以 Codex 为例。

**已有项目正在使用旧版？** 先[检查未完成的任务](docs/upgrade.md)，再升级。直接重写项目配置可能影响尚未核对的改动。

### 1. 安装命令行工具

如果本机已有独立安装的 Comet，请先看[如何避免命令冲突](docs/upgrade.md#已有独立的-comet)。

下载 [agent-workflow-2.4.4.tgz](https://github.com/yanmoon321/agent-workflow-v2/releases/download/v2.4.4/agent-workflow-2.4.4.tgz)，保留压缩格式，在下载目录执行下面两条命令。

```sh
npm install --global --offline --ignore-scripts ./agent-workflow-2.4.4.tgz
agent-workflow --version
```

看到 `2.4.4` 就装好了。安装包还提供官方 `comet` 命令。

### 2. 在自己的项目中启用

切换到你要开发的 Git 仓库根目录。下面两条命令会接入 Codex，再检查接入结果。使用 Claude Code 时，把两处 `codex` 换成 `claude`。[查看其他平台的名称](docs/hosts.md#平台列表)。

```sh
agent-workflow init --host codex
agent-workflow status --pending --host codex --json
```

首次接入会显示角色分工，并在项目中写入 `AGENTS.md` 的协作说明、技能、配置和平台钩子。可以用 `git status --short` 查看变化。新项目通常会看到 `host.state` 为 `installed`、`total` 为 `0`，表示已写入接入配置，当前没有待处理的外部任务。

### 3. 开始第一次对话

在编程助手中重新打开项目，按提示信任项目或启用钩子。第一次可以只让它查代码。

> 帮我查一下这个项目的保存功能从哪里进入，有哪些相关测试。只读检查，列出实际查到的文件和没法确认的地方。

把“保存功能”换成你关心的功能。新项目还没有历史记录，助手可以先从源码和测试查起。之后再遇到同一个问题，可以直接问助手，也可以在终端查以前的记录。

```sh
agent-workflow search 自动保存
agent-workflow history 自动保存
```

`search` 帮你定位当前入口和相关改动，`history` 按时间列出普通任务和 Comet 归档。具体能查到什么，取决于项目里已有的[模块索引和工作记录](docs/history.md)。

## 我需要 Comet 吗？

日常修复、独立审查和会话交接都可以单独使用 agent-workflow。需要把需求、规格、用户验收和归档串起来时，可以搭配 [Comet](https://github.com/rpamis/comet)。

| 你的项目 | 怎么开始 |
| --- | --- |
| 已有 Comet，想加任务分工 | 运行上面的 `agent-workflow init --host codex`，保留原有 Comet 设置 |
| 两者都没接入，希望一起用 | 第一次初始化时改用 `agent-workflow init --host codex --comet` |
| 已有 agent-workflow，想补上需求流程 | 在项目中运行 `comet init` |

安装包可以离线安装。Comet 初始化时可能联网获取所选流程需要的组件。外部任务通过复查后，Comet 仍按自己的流程处理用户验收和归档。

## 接下来可以做什么

| 你想做的事 | 可以直接告诉助手 | 说明 |
| --- | --- | --- |
| 调整分工 | “以后让 Claude Code 审查，其他任务沿用默认设置。” | [角色与模型](docs/integrations.md#角色分工) |
| 并行开发 | “这两个修复能独立验证吗？可以的话分开做。” | [哪些工作可以并行](docs/hosts.md#哪些工作可以并行) |
| 中途换会话 | “写一份交接，附上新会话可以直接用的提示词。” | [交接与接手](docs/history.md#换个会话继续) |
| 追溯旧决定 | “当初为什么给自动保存加版本号？找到原来的记录和测试。” | [项目历史与模块入口](docs/history.md) |
| 排查任务没启动 | “检查当前平台的接入状态和可用的命令行工具。” | [接入排查](docs/hosts.md#接入排查) |

**记录放在哪里？** 团队可以在 Git 中共享任务书、模块索引、项目历史和交接文档。外部任务的详细报告、日志和个人偏好默认保存在本机。换电脑时，请先把需要共享的结论写进[项目文档](docs/history.md#哪些文件适合提交)。

## 支持与贡献

遇到问题，请在 [Issues](https://github.com/yanmoon321/agent-workflow-v2/issues) 附上系统、Node.js 和 agent-workflow 版本、使用的平台以及最短复现步骤。请先删去密钥、私人路径和业务内容。

由 [@yanmoon321](https://github.com/yanmoon321) 维护。参与开发请看[从源码构建和测试](CONTRIBUTING.md)。随包组件及其许可见[第三方组件说明](THIRD_PARTY.md)。
