# 第三方组件与许可

## Comet

安装包包含 [Comet](https://github.com/rpamis/comet) 的官方 npm 包 `@rpamis/comet` 0.5.9 及其运行依赖。`comet` 命令直接指向官方入口 `bin/comet.js`，`agent-workflow` 命令运行本项目的派发器。

下列声明原样转载自随包提供的 `node_modules/@rpamis/comet/LICENSE`。[查看上游许可证](https://github.com/rpamis/comet/blob/master/LICENSE)。

```text
MIT License

Copyright (c) 2026 rpamis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 其他组件

依赖版本和完整性摘要见源码 `package-lock.json`。第三方组件各自的许可文件随相应包保留。

工作流直接使用 yaml 2.9.1 读取项目中官方指引的语言设置，随包保留其许可文件。

模型发现使用 [@agentclientprotocol/sdk 2.15.0](https://github.com/agentclientprotocol/typescript-sdk) 的本机标准输入输出协议客户端（Apache-2.0）和 zod 4.6.7（MIT）。它只读取 CLI 报告的会话选项，不发送推理请求。派发通过用户本机已安装的命令行程序执行。

任务书使用 [marked 18.0.11](https://github.com/markedjs/marked) 识别顶层围栏代码块。模块索引用 [jsonc-parser 3.3.1](https://github.com/microsoft/node-jsonc-parser) 遍历成员，保留严格 JSON 语法和 Zod 校验。两者均为 MIT 许可，直接声明与随包 Comet 依赖树一致的版本。

[fast-check 5.0.1](https://github.com/dubzzz/fast-check)（MIT）仅用于开发测试，不随安装包分发。
