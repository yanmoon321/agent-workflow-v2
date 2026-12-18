# agent-workflow

一次安装提供两个命令。用 `comet` 运行官方工作流，用 `agent-workflow` 把主会话写好的任务书派给本机 CLI。两者可以单独使用。

## 安装

需要 Git 和 Node.js 22.18+（22.x）或 24+。从 [v2.4.0 发布页](https://github.com/yanmoon321/agent-workflow-v2/releases/tag/v2.4.0) 下载 `agent-workflow-2.4.0.tgz`，保留压缩格式，在下载目录运行以下命令。

```sh
npm install --global --offline --ignore-scripts ./agent-workflow-2.4.0.tgz
```

安装包包含 @rpamis/comet 0.5.9。已有独立的 `comet` 时，使用单独的 npm 安装前缀或保留原环境，避免覆盖已有命令。两个命令都需要在宿主的 PATH 中可用。

在项目根目录由主会话完成初始化。已有 Comet 的项目只需 `agent-workflow init`。新项目一起接入时用以下命令。

```sh
agent-workflow init --comet
```

这会先安装派发配置，再调用官方 `comet init`。已有平台信息时，AI 可在 `--` 后直接传递官方初始化选项。可用选项见 `comet init --help`。平台、工作流和技能安装由官方处理，派发器不预设平台。离线安装覆盖两个命令本身。官方初始化可能联网安装额外组件，例如同时选择两种流程时会尝试全局安装缺少的 OpenSpec。宿主加载项目指引后，用户直接在对话中提出需求即可。

## 日常使用

- 使用 Comet 时，主会话遵循官方技能和当前动作要求。只在需要派发时准备任务书、选择相关材料、核对结果。工作流记录、复验、恢复和归档走官方命令。
- 派发默认沿用本机 CLI 配置。需要调整时直接告诉 AI，例如“以后让本机的 Claude 做审查”。主会话按[项目协作指引](templates/WORKFLOW.md)查改配置并复核，无需每次选模型。
- 接手时分别查看 `comet status` 和 `agent-workflow status --active --json`。前者显示官方流程，后者定位派发记录、报告和返工情况。

```sh
agent-workflow run build tasks/change.md
agent-workflow wait <任务编号>
agent-workflow status --recent 10 --json
```

详见[执行器与配置](docs/integrations.md)。项目默认新增 AGENTS.md 的协作说明与 .agent-workflow 下的配置、指引和安装清单。需要额外的本地检查时可选 `--git-hooks` 或 `--codex-hooks`。仅在需要全部文档模板时加 `--full`。

## 版本兼容

从 2.2.0 或 2.3.0 升级前，先用原版本完成进行中的 `flow` 任务。2.4.0 移除了自研 `flow` 控制器。升级后在已接入派发器的项目中运行 `agent-workflow update`，并用 `comet status` 核对官方流程。首次接入官方技能时运行 `comet init`。

2.3.0 的普通派发和报告仍可使用。Comet 的设置、个人记忆和项目知识由官方管理。`agent-workflow update` 与 `agent-workflow uninstall` 只处理派发工具管理的项目文件。

## 源码构建

```sh
npm ci
npm test
npm pack
```

第三方组件及许可见 [THIRD_PARTY.md](THIRD_PARTY.md)。
