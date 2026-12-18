# 执行器和 Comet 接入

## 如何看当前配置

`agent-workflow config show --json` 返回检测到的程序、模型和档位参数支持情况、角色与来源、实际配置路径。未配置 primary 时按可执行程序查找顺序选择 Codex、agy 或本机已注册的 generic。没有执行器时可继续使用主会话和模板，外派前要配置可用通道。默认模型和推理档位由所选 CLI 处理。程序检测只能说明本机能找到程序。账号、模型权限和真实推理能力要以实际运行结果为准。

| 范围 | 操作 |
| --- | --- |
| 团队 | .agent-workflow/config.json 记录共享角色和项目策略。简短职责用 config role 添加。复杂规则可另写 .agent-workflow/roles/名称.md，项目说明优先于包内同名说明 |
| 本机当前项目 | 除 native.* 外，config set 和 config unset 管理 Git 公共目录下的 agent-workflow/local.json。与同仓库关联的工作树共享，独立克隆各自生效 |
| 当前任务 | run 的 --provider 和 --model，或 flow start 的 --build-model 和 --review-model。当前流程恢复保留这些选择 |

本机可调 defaults.primary、defaults.fallback、defaults.timeoutMinutes、defaults.capacityRetries、roles.名称.primary、roles.名称.fallback、roles.名称.model、roles.名称.effort、providers.通道.model、providers.通道.effort、providers.通道.limit、preferences.stallMinutes、preferences.rethinkAfter。角色的显式选择优先于通道默认值，选择具体参数时优先本机同名键。备用设为 null 关闭。删除本机键会恢复继承。程序执行超时的初始值为 60 分钟，容量忙暂时重试 2 次，空闲提示和返工提醒默认关闭。只有明确的额度故障且配置了备用通道，才尝试切换。重试前会比对工作区，已部分写入时交给主会话核对。

```shell
agent-workflow config show --json
agent-workflow config set defaults.primary agy
agent-workflow config set roles.review.model MODEL_ID
agent-workflow config unset roles.review.model
agent-workflow config role database "核查迁移和回滚" --readonly
```

示例中的通道和模型需替换为本机可用值。配置了跨通道复查的项目需要给实际审查角色选择其他通道。正式任务会按实际实现通道检查复查资格。普通流程可在共享配置的 preferences.crossReview 和 independentReview 填入受约束的实现角色名，分别要求关联其他通道的 review 和独立 final。默认无需第二个执行器。

### 配置生效范围

`config show --json` 的 comet 字段给出包版本、配置文件、启用状态和实际参数。读取不会创建文件。`config set native.clarification_mode sequential` 等操作用 YAML 修改指定字段，经官方 `comet workflow resolve` 验证后写入共享的 .comet/config.yaml。新项目采用 Comet 的 automatic 默认值。已有项目保留原策略。使用 `config unset native.字段` 恢复本工作流新项目的该项默认值。

| Native 项目设置 | 新项目 | 用途 |
| --- | --- | --- |
| native.language | en | 新建的 Comet 文档和官方指引可选 en 或 zh-CN。切换不翻译已有文档或用户原话 |
| native.clarification_mode | batch | 可改为 sequential，供主会话按官方指引澄清 |
| native.archive_confirmation | automatic | 可选择 required 等待用户验收，本轮临时授权另用 --accept-on-pass |
| native.max_parallel_children | 2 | Comet 0.5.9 的并行子任务上限 |
| native.max_verify_failures | 5 | Comet 0.5.9 对同一验收目标的复验失败上限 |

按用户需要用 `config set guards.maxCriteria 数值`、`guards.maxFiles` 和 `guards.subagentContextTokens` 设置本机检查，默认均关闭。普通任务书达到指定验收项或文件数时提示拆分，确需整体交付可写明不可拆分理由。上下文检查依赖宿主提供 token 计数。恢复默认用 config unset。

### 可选的分工

并行计划的 children 可以带 role。每个角色使用各自的本机设置。省略 role 交给 build，子任务复验使用 review，集成使用 build，最终复验使用 final。一次性的 --build-model 会覆盖本轮所有实现角色的模型，--review-model 覆盖本轮复验和终审。

例如，用 `agent-workflow config role api "维护接口与数据契约"` 新增实现角色，再在对应的子任务中填入 `{"name":"api-work","task":"实现接口","covers":["A1"],"role":"api"}`。只有当前用户提出模型偏好时才写入 `roles.api.model`。

### agy

写入任务默认沿用本机 agy 的模式，保留 --sandbox。只读任务固定使用 --mode plan。希望在这个项目显式指定写入模式时，使用 `config set providers.agy.mode auto` 或 `config set providers.agy.mode accept-edits`。使用 `config unset providers.agy.mode` 恢复继承。accept-edits 可自动允许文件编辑，执行终端命令仍受 agy 的权限设置约束。参见 [agy 执行模式](https://antigravity.google/docs/cli/modes/)。

## Comet 资料和经验记录

`flow start` 返回方案相关的 context，派发器为实现、复验和集成分别查询。运行 `status --json` 可在每个任务的 context 下查看命中来源。资料随任务发给选定的执行器。Comet 根据当前项目和任务挑选相关内容。

| 用户意图 | 主会话可用的命令 |
| --- | --- |
| 查之前的接口约定 | `agent-workflow context "订单接口" --phase build --json` |
| 记住这个项目中的个人偏好 | `agent-workflow memory remember --scope project --text "订单接口改动先给请求样例"` |
| 保存有依据的项目事实 | `agent-workflow knowledge remember --title "订单金额" --text "金额按分存储" --type fact` |
| 查看更多官方命令 | `agent-workflow comet --help`、`agent-workflow memory --help`、`agent-workflow knowledge --help` |

`integrations.context` 控制自动检索，`integrations.learning` 控制流程经验记录。两项各自支持 auto、on、off。默认 auto 在有 .comet/config.yaml 时开启。正式流程会初始化该文件。设置只保存在本机当前仓库。明确使用 context、memory、knowledge 或 comet 时按指定命令执行。

```shell
agent-workflow config set integrations.context off
agent-workflow config set integrations.learning on
agent-workflow config show --json
agent-workflow config unset integrations.context
agent-workflow config unset integrations.learning
```

Comet Native 在推进时记录经验。用户单独确认时，Native 已记录完成事件。随复验直接归档时，由工作流调用 `comet task --complete` 记录完成。工作流通过 `@rpamis/comet/plugins/comet` 补记已归档的规格和目录、复验通过和实际返工解决情况。每个事件的标识与本版 Comet 一致，重复提交同一事件只保留一条。项目标识来自 `knowledge get --id generated-project-map`。如果知识服务不提供该记录，工作流会提示补记未完成，已归档成果仍可读取。关闭学习时，`native next` 在临时用户目录中运行并清理本次插件记录，保留原来的项目运行目录。日常只读任务在 done 后、写入任务在 accept 后提交完成事件。需要长期保留的偏好与事实可通过上表中的 remember 明确写入。

## 本机自定义程序

用户选定可信执行器后，用 `agent-workflow config executor 本机文件.json` 注册，再按需用 `config set defaults.primary generic` 选用。执行器在目标工作树以独立进程启动，从 stdin 读任务，向 stdout 写最终报告，在 stderr 写日志。命令只接受绝对可执行文件路径和参数数组。Windows 可选 node.exe 加脚本完整路径。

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

普通派发可以输出纯文本报告。正式任务的提示词含 AW_INPUT 行、分工、验收项和 AW_RESULT_TEMPLATE 行。优先填写 Comet 提供的完整结果模板，输出单个 JSON 对象。旧版扁平报告同样可用。实现者给出 summary、checks、risks。复验者还要给出 verdict 和按编号逐项列举的 acceptance。每次复验独立启动。工具核对结构、编号、检查结论和现场变化，再把报告转换成 Comet 的实际结果模板。对模型能否识别业务错误仍须结合真实测试和人工判断。

## 如何升级 Comet

- `src/comet.ts` 只通过安装包的 bin 入口调用 Comet。官方技能和参考手册直接读取包内 Markdown。执行 `agent-workflow guide --json` 可列出具体文件。直接使用官方命令的入口为 `agent-workflow comet <参数>`。
- 构建脚本从独立项目中的 `comet native init` 获取默认配置。派发器按官方的文件约定写入需求、验收项、子任务和规格变更。Native 负责校验、推进、复验裁决和归档。工作流按 CLI 返回的 commandArgs 提交结果。
- `src/outcome.ts` 使用公开插件接口。升级时检查项目标识、归档路径、复验历史、事件标识和证据字段，并用自动归档、单独确认、返工、重复执行和关闭学习的测试复核。事件成功写入与提炼出可复用知识分别判断。
- 维护者同步更新 package.json、锁文件和版本断言，执行 npm ci、npm test、npm run test:flow、npm pack，再从空缓存离线安装并复测。升级时检查 CLI 参数、JSON 回执、文件格式和手册路径。安装包锁定版本，升级机器上的独立 Comet 不会替换它。用户安装新版工作流后可在目标项目运行 agent-workflow update 刷新受管指引。
- 工作流的派发记录和报告保存在 Git 公共目录。官方 Native 的恢复和迁移只处理其管理的材料，跨设备另行交接派发记录与未提交改动。
