# 第三方组件

安装包包含 [Comet](https://github.com/rpamis/comet) 的官方 npm 包 `@rpamis/comet` 0.5.9 及其运行依赖。`comet` 命令直接指向官方入口 `bin/comet.js`，`agent-workflow` 命令运行本项目的派发器。

Comet 使用 MIT 许可，原包许可文件位于 `node_modules/@rpamis/comet/LICENSE`。依赖版本和完整性摘要见源码 `package-lock.json`，第三方组件各自的许可文件随相应包保留。

工作流直接使用 yaml 2.9.1 读取项目中官方指引的语言设置，随包保留其许可文件。

模型发现使用 [@agentclientprotocol/sdk 2.15.0](https://github.com/agentclientprotocol/typescript-sdk) 的本机标准输入输出协议客户端（Apache-2.0）和 zod 4.6.7（MIT）。它只读取 CLI 报告的会话选项，不发送推理请求。派发通过用户本机已安装的命令行程序执行。
