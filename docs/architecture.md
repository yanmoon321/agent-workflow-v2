# 工作流架构

agent-workflow 是一个本地命令行工具。你正在对话的编程助手负责判断任务范围、分工和复查。宿主管理内置子代理。工作流管理外部进程、文件归属、执行记录和复查依据。需求规格、用户验收和归档交给 Comet。

## 从一次任务看模块边界

下图按职责分组。模块名对应 `src/` 中同名的 TypeScript 文件。实线表示主要操作路径，虚线表示按需执行的操作。各条路径可以由不同的命令或宿主事件触发。

```mermaid
flowchart TD
  CLI["cli · 命令入口"] --> Host["host-cli · 项目操作与宿主事件"]
  CLI -.-> Comet["comet · 官方 CLI 和归档"]
  Host --> Setup["setup / install · 项目接入"]
  Setup --> Hosts["hosts / managed-instructions · 钩子和项目指引"]
  Setup --> Upgrade["state-upgrade · 本机数据迁移"]
  Host --> Session["session · 处理宿主事件"]
  Session --> Native["native · 检查内置任务"]
  Native --> Brief["policy / brief · 任务书与验收项"]
  Host --> Dispatch["dispatch · 派发外部任务"]
  Dispatch --> Admission["admission / ownership · 范围与并发"]
  Admission --> Brief
  Dispatch --> Worker["execution / attempt · 运行外部工具"]
  Worker --> Runtime["monitor / runtime · 进程与工作区"]
  Worker --> Jobs["jobs · 任务回执"]
  Host --> Review["lifecycle / verification · 复查与收尾"]
  Review --> Jobs
  CLI -.-> Knowledge["knowledge · 项目知识"]
  Knowledge --> Index["module-index / catalog · 当前入口"]
  Knowledge --> History["history / relevance · 检索历史"]
  History -.-> Comet
```

### 由谁管理一次任务

入口按命令加载项目知识或宿主操作。官方 CLI 透传不加载派发、宿主配置和执行器。只读检索无需解析角色设置，写入仍需有效配置。启动与工具 Hook 不运行知识查询或 Eval。

- **正式变更**由 Comet 管理阶段、确认和归档。Native 或 Classic 启用 Supervisor 后，它负责子任务依赖、工作树、认领、验证和恢复。同一子任务只在官方流程推进，主会话不要再为它创建外部任务。这里靠技能和任务书协调，宿主原有权限约束仍然生效。
- **普通任务**由主会话选择下面的执行方式。安装 Comet、存在项目配置或查询了知识都不会自动创建变更。

- **内置子代理**由宿主启动并返回结果。主会话在任务书中写清可以修改的范围和共享文件的负责人。工作流在启动时检查任务书，避免为同一子代理再管理一套进程状态。
- **外部任务**可能持续到当前对话结束以后。每个任务绑定 Git 工作树，有独立回执。写任务在同一工作树串行执行。要并行写入，需要分开工作树，并由主会话明确范围。
- **复查与用户验收**各有负责人。主会话核对代码、执行证据和必要的审查结果。工作流在完成外部任务前核对提交给它的依据。使用 Comet 时，用户继续通过 Comet 确认需求是否满足。

## 数据与状态所有权

| 概念 | 权威来源和写入者 | 读者与生命周期 |
|---|---|---|
| 项目路径、运行根、原子替换、派发锁 | workspace，Git 确定真实工作树与公共目录 | 关联工作树共享仓库外本机目录。state-upgrade 在旧派发收尾后迁移持久数据。任务仍绑定自己的 root，仓库级锁串行化关键变更，模型执行期间不持有这把锁 |
| 共享配置 | templates/config.yaml 提供默认值，schema 规定字段结构，yaml-config 编辑项目文件 | config 合并后检查平台引用、角色、文档路径等跨字段约束。项目设置和 YAML 注释保留 |
| 本机偏好与程序注册 | settings 写本机 local.yaml 和 executor(s).json，providers 验证本机适配器 | 单次命令参数优先。角色模型和推理档位绑定选择时的平台。共享配置不能注册任意执行程序。Codex 自动审批默认关闭，只有未被 Git 跟踪的本机设置可以授权。主备平台共用启动策略摘要 |
| 角色和平台 | roles.rolePolicy 计算主备和只读，providers 维护内置注册表与参数，host-context 识别宿主 | 首次分工、查询、诊断、预演、原生校验和外部执行共用。models 仅在明确查询时探测。平台可用不代表模型已授权 |
| 接入和文件所有权 | install 加锁读取 install.json。hosts 管理九宿主与扩展 Codex，managed-instructions 精确识别历史 AGENTS 段 | ensure、update、uninstall、doctor。仅操作有归属的内容，编辑过的文件保留。安装中途发生文件系统故障需核对清单后重试 |
| 专项技能 | 每个技能目录里的 SKILL.md 定义触发条件和处理方式。docs 管理命令别名，skills 按宿主安装、核对文件归属和卸载 | 主会话按需选择。模型盲评单独放在 no-prose 的 references 下。启动 Hook 不加载专项正文，Comet 继续管理自己的技能和阶段 |
| 身份与会话 | actor 读进程或子会话标记。session 负责事件分流，authority 写 assessments，approval 管理五分钟单次确认 | 主会话判断目标和文件范围。原生启动只核验当前输入。审批按工作树、会话、工具和参数摘要隔离，参数变化需要重新确认 |
| 任务书和并行归属 | brief 解析任务书，policy 核对正式验收项与引用摘要，size 管理规模提示，ownership 比较路径 | 原生并行以任务书分工，不建立额外记录。手动分组命令只比较路径。外部并行写入按工作树和归属互斥。外部写任务执行前后和复验时重新核验引用。审查不通过可退回和补审 |
| 外部回执 | jobs 维护版本、读写、活动状态和历史异常。dispatch 建立任务，execution 记录结果，lifecycle 变更复验状态 | 本机 runs/ 中每个任务一份 JSON。旧版缺字段按旧协议解释，扩展字段保留。查询可报告坏文件，有授权意义的全量检查需要完整历史 |
| 日志与进程 | attempt 管理每次执行的临时目录和进程作用域，monitor 采集每 20 分钟的活动信息，runtime 负责工作区摘要和进程核对 | 每次尝试单独记录日志和结果。额度不足可用备用平台，容量问题有限指数退避，工作区已变更不自动重派。孤立进程不凭 PID 盲目终止 |
| 文档和确认 | 技能入口提供分工摘要并指向按需说明。docs 使用随包模板和项目覆盖，负责待办、文档读取和校验。document-session 管理文档轮次。handoff 选择日期文件或固定路径 | 交接与任务回执分开，文档可能改变被复验的快照。交接按需创建，命令会提醒未收尾任务。新交接默认使用 docs/workflow/handoff，保留显式目录和非默认 Comet 根 |
| 普通历史与官方归档 | 主会话只为已复验的普通需求留档。Comet 保有官方流程、原始材料与状态 | relevance 按实际命中功能排序。history 按需读取工作记录和两种官方归档，按日期合并。快捷结果只展示入口与片段，正文筛查需要显式选择。comet 管理配置、官方目录位置和全文检索 |
| 模块索引与长期知识 | catalog 定义唯一模块数据契约，catalog-migration 负责旧格式导入，module-index 管理现行模块、入口和退役。knowledge 负责权限、复验锁和经验合并。index-sync 只为缺失路径计算唯一内容匹配 | 两种流程共用相同的模块、功能、规格和笔记映射。程序修正能确认的改名。入口变化、拆合、退役及经验有效性由主会话核实。停用保留原文 |
| Comet 变更和本机项目知识 | 规格、变更、归档和 Supervisor 状态由官方维护。本机知识由官方 knowledge 管理 | 按需查询或引用。项目索引以 Git 共享的模块和功能键为准，不从本机事实反向覆盖。Eval 仅用于评测，不消费派发回执 |
| 外部集成 | comet 调用随包分发的官方 CLI，git-workflow 处理 Git 检查和工作树 | 外部系统各有状态和权限。工作流不代替用户登录、合并、推送或发布 |

## 外部任务的生命周期

```mermaid
stateDiagram-v2
  [*] --> running
  running --> review : 报告有效且现场检查通过
  running --> failed : 错误或超时
  running --> cancelled : 已请求取消并停止
  review --> done : 完成复验
  review --> rejected : 退回
  done --> rejected : 撤回复验
  done --> [*] : 复验后完成
  rejected --> superseded : 新任务成功登记
  failed --> superseded : 新任务成功登记
  cancelled --> superseded : 新任务成功登记
  review --> closed : 附原因关闭
  done --> closed : 附原因关闭
  rejected --> closed
  failed --> closed
  cancelled --> closed
```

- **中断与重派。** 工具根据进程和工作区判断任务是否中断。相关进程确认停止后，主会话可以关闭或重新派发。新任务通过 `previous` 引用原任务，原任务转为 `superseded`。
- **复查与撤回。** 审查记录通过 `parent` 关联同一工作树中的同一版交付。主会话执行 `done` 时重新核对证据和必要的审查。实现任务完成后，不能单独撤回它依赖的审查。旧版 `accepted` 记录仍可读取。
- **工作区变化。** 若另一项独立任务改变了工作区，工作流只在能核对完整变更过程时复用前一项交付。前一项必须声明负责范围、附本次复查证据，且无需关联审查。后续成功任务的首尾快照需要衔接，分支、任务书、引用、负责路径和已知共享输入必须保持一致。证据不全时仍按完整工作区核对。业务上是否独立由主会话判断。

## 如何控制上下文和启动成本

宿主启动和常规派发不读取项目历史。CLI 在需要时加载项目知识模块。模块 ID 与功能键决定记录归属，历史通过 `@模块ID.功能键` 引用当前入口。普通记录与 Comet 归档各自保留原文，检索时合并结果。本机深查将明确给出的路径、阶段和操作交给 Comet 筛选。详见[历史与模块索引](history.md)。

主会话选择何时补充上下文。长任务沿用 Comet 的会话标识和交付记录，同一接收方仍持有上文时可以只取有变化的资料。工作流不维护第二份会话缓存。外部任务的接手摘要与 JSON 读取同一批回执，进程状态、关联复查和交接提醒都无需模型推断。

返工时，`invocation` 保留主会话写的退回原因，裁剪附带的长报告。需要核对原文时，主会话可以读取本机报告。执行进程、回执和工作区摘要只在同一轮核对中复用，下一次授权前会重新读取。

## 如何检查依赖方向

运行 `node --test test/architecture.test.mjs` 检查源码中的循环依赖、跨层导入、领域规则访问文件系统、身份变量读取和无意义的转发。静态检查覆盖 TypeScript 导入、字面量动态加载和类型引用。子进程与宿主回调需要通过集成测试验证。

需要逐个模块的依赖表时，设置环境变量 `AW_PRINT_GRAPH=1` 再运行同一条测试。依赖表从源码生成，列出每个模块的运行时依赖和仅用于类型的依赖。
