# agent-workflow

agent-workflow 将 Git 项目中的任务按角色派给本机已安装的 AI 命令行工具。安装包同时提供 [Comet 官方 CLI](https://github.com/rpamis/comet) 和 `agent-workflow`，两个命令可以配合使用，也可以独立运行。

## 如何协作

| 谁来做 | 负责什么 |
| --- | --- |
| Comet | 管理需求、规格、流程状态、复验和归档。用 `comet status` 查看变更进度 |
| 主会话 | 按官方指引推进工作。对能独立交付的实现主动编写任务书并派发，收到报告后核对改动和证据，决定下一步 |
| `agent-workflow` | 按角色启动本机 CLI，跟踪运行状态、收集报告、支持退回重派。用 `agent-workflow status --active --json` 查找待处理的派发 |

在对话中可以这样安排任务。

> 用 Comet 跟进这个需求，把接口实现和只读审查分开。请核对测试结果和实际改动，再决定是否需要返工。

执行者按任务书交回结果。主会话核实证据后，按 Comet 当前步骤的要求继续。收取派发报告不会自动推进 Comet 流程。

## 安装

需要 Git 和 Node.js 22.18+（22.x）或 24+。从 [v2.4.1 发布页](https://github.com/yanmoon321/agent-workflow-v2/releases/tag/v2.4.1) 下载 [agent-workflow-2.4.1.tgz](https://github.com/yanmoon321/agent-workflow-v2/releases/download/v2.4.1/agent-workflow-2.4.1.tgz)，保留压缩格式，在下载目录运行以下命令。

```sh
npm install --global --offline --ignore-scripts ./agent-workflow-2.4.1.tgz
```

安装包包含 `@rpamis/comet` 0.5.9，`comet` 命令直接运行官方程序。已有独立的 `comet` 时，可在安装前选择单独的 npm 前缀，避免命令冲突。一起使用时，确保宿主能在 PATH 中找到这两个命令。

在 Git 仓库根目录，由主会话按项目情况初始化。

| 项目情况 | 命令 |
| --- | --- |
| 同时接入派发器和 Comet | `agent-workflow init --comet` |
| 已接入 Comet，或只需要派发 | `agent-workflow init` |
| 已有派发器，想补装 Comet 技能 | `comet init` |

`--comet` 会先配置派发器，再调用官方 `comet init`。主会话可以在 `--` 后传入官方初始化选项，详见 `comet init --help`。平台、Native 或 Classic 工作流及技能安装由 Comet 处理。两个命令可以离线安装，官方初始化可能联网获取额外组件。例如，同时选择两种流程时会尝试全局安装缺少的 OpenSpec。

## 日常使用

用户直接描述目标。主会话判断哪些工作能独立交付，自行拆分、派发、收回报告并复验。小改和问答直接处理。换平台后，主会话按项目入口补齐本平台的 Hook，沿用已有分工和任务记录。详见[主会话与平台接入](docs/hosts.md)。

派发默认沿用各 CLI 的模型和档位。要调整分工，直接告诉 AI，例如“以后让本机的 Claude 做审查”。主会话按[项目协作指引](templates/WORKFLOW.md)查改配置并复核，无需每次选模型。

下面是主会话派发、收取报告和查看近期任务时使用的命令。接手时可按任务编号找到对应的工作树、报告和返工记录。

```sh
agent-workflow run build tasks/change.md --wait
agent-workflow status --recent 10 --json
```

详见[执行器与配置](docs/integrations.md)。项目默认新增 AGENTS.md 的协作说明与 .agent-workflow 下的配置、指引和安装清单。需要额外的本地检查时可选 `--git-hooks` 或 `--codex-hooks`。仅在需要全部文档模板时加 `--full`。

## 版本兼容

从 2.4.0 升级时，先处理当前工作树中等待核验的交付，安装新包后由主会话执行 `agent-workflow update`，再按项目指引接入当前平台。已有自定义指引会保留，AI 可对照新版模板合并派发说明。

从 2.2.0 或 2.3.0 升级前，先用原版本完成进行中的 `flow` 任务。2.4.0 移除了自研 `flow` 控制器。升级后在已接入派发器的项目中运行 `agent-workflow update`，并用 `comet status` 核对官方流程。首次接入官方技能时运行 `comet init`。

2.3.0 的普通派发和报告仍可使用。Comet 的设置、个人记忆和项目知识由官方管理。`agent-workflow update` 与 `agent-workflow uninstall` 只处理派发工具管理的项目文件。

## 源码构建

版本号和发布附件的维护规则见[发布说明](CONTRIBUTING.md)。

```sh
npm ci
npm test
npm pack
```

第三方组件及许可见 [THIRD_PARTY.md](THIRD_PARTY.md)。
