# 2.4.4 工作流架构地图

本图覆盖交付源码内的生产 TypeScript。项目是一个本地 CLI。主会话负责判断范围、分配、收取和复验，原生子代理由宿主管理，外部 CLI 进程及其回执由工作流管理。Comet 使用包内官方入口。没有驻留服务、账户库或远端缓存。

## 从真实操作进入代码

```mermaid
flowchart TD
  CLI[cli 命令入口] --> Setup[setup / install]
  Setup --> Migration[state-upgrade]
  Migration --> Jobs[jobs]
  Setup --> Host[hosts / managed-instructions]
  Setup --> Git[git-workflow]
  CLI --> Conf[settings / config-view]
  Conf --> Config[config / roles / schema]
  Config --> Yaml[yaml-config]
  Conf --> Models[models]
  CLI --> Session[session]
  Session --> Native[native / policy / size]
  Native --> Brief[brief]
  Run --> Policy[policy] --> Brief
  Session --> Write[write-intent / authority / ownership]
  Session --> Doc[document-session / approval / docs / handoff]
  CLI --> Run[dispatch]
  Run --> Admission[admission]
  Run --> Invocation[invocation / providers]
  Run --> Worker[execution / attempt / windows-runner]
  Worker --> Monitor[monitor / runtime]
  CLI --> Done[lifecycle]
  Done --> Verify[verification]
  Done --> Run
  CLI --> Read[job-query]
  Read --> Jobs[jobs]
  Admission --> Jobs
  Worker --> Jobs
  Done --> Jobs
  CLI --> Official[comet]
  CLI --> Knowledge[knowledge 按需加载]
  Knowledge --> Official
  Knowledge --> Jobs
  Knowledge --> Doc
  Knowledge --> History[history]
  Knowledge --> Sync[index-sync]
  Knowledge --> Index[module-index]
  History --> Relevance[relevance]
  Relevance --> Catalog[catalog]
  Relevance --> Migration[catalog-migration]
  Index --> Catalog
  Index --> Migration
  Migration --> Catalog
  Setup --> Migration
  Sync --> Index
  History --> Official
```

箭头表示主要调用方向。图中省略文件、身份与类型等公共依赖。完整导入表见下方。外部任务在本进程等待或通过 CLI 的内部 worker 命令启动，操作系统进程通信不会显示成 TypeScript 的 import 边。

## 数据与状态所有权

| 概念 | 权威来源和写入者 | 读者与生命周期 |
|---|---|---|
| 项目路径、运行根、原子替换、派发锁 | workspace，Git 确定真实工作树与公共目录 | 关联工作树共享仓库外本机目录。state-upgrade 在旧派发收尾后迁移持久数据。任务仍绑定自己的 root，仓库级锁串行化关键变更，不覆盖整段模型执行 |
| 共享配置 | templates/config.yaml 提供默认值，schema 规定字段结构，yaml-config 编辑项目文件 | config 合并后执行平台引用、角色、文档路径等跨字段检查。项目设置和 YAML 注释保留 |
| 本机偏好与程序注册 | settings 写本机 local.yaml 和 executor(s).json，providers 验证本机适配器 | 单次命令参数优先。角色模型和档位绑定选择时的平台。共享配置不能注册任意执行程序。Codex 自动审批默认关闭，只有未被 Git 跟踪的本机设置可以授权。主备平台共用启动策略摘要 |
| 角色和平台 | roles.rolePolicy 计算主备和只读，providers 维护内置注册表与参数，host-context 识别宿主 | 首次分工、查询、诊断、预演、原生校验和外部执行共用。models 仅在明确查询时探测。平台可用不代表模型已授权 |
| 接入和文件所有权 | install 加锁读取 install.json。hosts 管理九宿主与扩展 Codex，managed-instructions 精确识别历史 AGENTS 段 | ensure、update、uninstall、doctor。仅操作有归属的内容，编辑过的文件保留。安装中途发生文件系统故障需核对清单后重试 |
| 身份与会话 | actor 读进程或子会话标记。session 负责事件分流，authority 写 assessments，approval 管理五分钟单次确认 | 主会话判断目标和文件范围。原生启动只核验当前输入。审批按工作树、会话、工具和参数摘要隔离，参数变化需要重新确认 |
| 任务书和并行归属 | policy 解析正式验收项、任务与引用摘要，size 管理规模提示，ownership 比较路径 | 原生并行以任务书分工，不建立额外记录。手动分组命令只比较路径。外部并行写入按工作树和归属互斥。外部写任务执行前后和复验时重新核验引用。审查不通过可退回和补审 |
| 外部回执 | jobs 维护版本、读写、活动状态和历史异常。dispatch 建立任务，execution 记录结果，lifecycle 变更复验状态 | 本机 runs/ 中每个任务一份 JSON。旧版缺字段按旧协议解释，扩展字段保留。查询可报告坏文件，有授权意义的全量检查需要完整历史 |
| 日志与进程 | attempt 管理每次执行的临时目录和进程作用域，monitor 采集每 20 分钟的活动信息，runtime 负责工作区摘要和进程核对 | 每次尝试单独记录日志和结果。额度不足可用备用平台，容量问题有限指数退避，工作区已变更不自动重派。孤立进程不凭 PID 盲目终止 |
| 文档和确认 | 技能入口提供分工摘要并指向按需说明。docs 使用随包模板和项目覆盖，负责待办、文档读取和校验。document-session 管理文档轮次。handoff 选择日期文件或固定路径 | 交接与任务回执分开，文档可能改变被复验的快照。保留明确交接请求，命令提醒未收尾任务。新交接默认使用 docs/workflow/handoff，保留显式目录和非默认 Comet 根 |
| 普通历史与官方归档 | 主会话只为已复验的普通需求留档。Comet 保有官方流程、原始材料与状态 | relevance 按实际命中功能排序。history 按需读取工作记录和两种官方归档，按日期合并。快捷结果只展示入口与片段，正文筛查需要显式选择。comet 管理配置、官方目录位置和全文检索 |
| 模块索引与长期知识 | catalog 定义唯一模块数据契约，catalog-migration 负责旧格式导入，module-index 管理现行模块、入口和退役。knowledge 负责权限、复验锁和经验合并。index-sync 只为缺失路径计算唯一内容匹配 | 两种流程共用相同的模块、功能、规格和笔记映射。程序修正能确认的改名。入口变化、拆合、退役及经验有效性由主会话核实。停用保留原文 |
| 外部集成 | comet 调用随包分发的官方 CLI，git-workflow 处理 Git 检查和工作树 | 外部系统各有状态和权限。工作流不代替登录，不自动合并、推送、发布或清理用户服务 |

## 生命周期与故障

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

中断是根据进程现场推导的显示状态。旧 running 记录在确认相关进程都停止后可关闭或重派。原任务转为 superseded，新编号通过 previous 指回原记录。复查通过 parent 指向同工作树和同一版交付。主会话执行 done 时统一验证证据与必需审查，完成前撤回可补派，完成后不得单独撤回审查。done 退出活动列表，配置的交接提醒仅对写入生效。历史 accepted 可读。用户验收留在 Comet。

brief 统一解析任务书正文。policy、size 和派发共用解析结果。invocation 只裁剪附带的长报告，主会话负责说明具体返工原因。runtime 对同一次观察共享未暂存文件枚举及内容读取。暂存改名按 Git 原生路径条件计算，交付输入包括根目录和上级目录的已知共享配置。回执复验在同一把锁内复用读取结果。

现行索引的模块 ID 和功能键确定关联。普通历史可用 `@模块ID.功能键` 引用，不复制入口信息。relevance 对明确关联优先匹配，history 负责来源、显示限额和按需正文查询。只有显式深查才调用 Comet 的官方检索。

同树外部写入仍串行。声明负责范围时保存起点与交付摘要。完整快照变化后，仅允许附本次复验证据且没有关联审查要求的独立交付，沿同树后续成功任务的首尾快照回放。任务、分支、引用、负责路径、已列入 runtime 的共享清单与配置保持一致。未知变化和旧格式缺失证据的情形沿用完整快照校验。共享输入清单不能推断业务依赖，拆分仍由主会话负责。

## 合并与保留的实现

| 原有偏差 | 处理与保留理由 |
|---|---|
| core 同时承载路径、锁、配置、类型和转发 | 拆除该入口。workspace 无 YAML 依赖，配置结构、生成的 Schema 和有效类型来自同一组定义 |
| 批量任务递归预演、重复读参数并重复执行 | 一次构建执行计划。公共预检在启动前完成，锁内再核对变化和并发条件。后者依赖实时现场，必须保留 |
| 接入诊断与安装各自猜测事件 | 宿主注册和识别归 hosts。普通双事件与扩展六事件有不同外部契约，确认工具沿用扩展契约 |
| 安装、设置和 CLI 都包含多种无关职责 | 命令入口只编排。接入、受管指引、Git 操作、配置显示、模型发现与配置写入各有直接调用方 |
| 回执读取、排序、展示和状态判断分散 | jobs 负责回执解析，job-query 负责展示，verification 对传入数据做纯判断。无跨进程缓存，避免用过期状态做授权判断 |
| 旧 JSON、平台旧称、YAML 注释和本地 CLI 启动差异 | 单向迁移到当前格式，读旧数据仍可用。保留 gpt、executor 等旧入口、Windows shim、原生与外部两种执行路径 |
| 多处临时目录清理、宿主返回异常静默放行 | test/fixture.mjs 统一清理。OpenCode 读取仍可继续，受检查写入与命令在钩子异常时给出错误 |
| 任务规模识别和验收项识别有不同匹配方式 | 规模检查计入行内项和引用，默认只提醒，显式阈值要求说明。验证证据用正式编号。直做扩大范围仍需复评 |
| 原有笔记和新资料各自解析路径 | 旧命令与新命令共用 module-index。索引变化与经验变化可独立提交。普通历史只记当次事实，跨任务结论在模块内按键维护 |
| 统一收集真实模型结果或长驻数据库 | 未引入。当前交互需要本地可追踪、按需探测和离线工作，持久化沿用版本化文件 |

## 可执行约束和度量

当前生产 TypeScript 包含 51 个模块、201 条运行时依赖和 32 条仅类型依赖。下表来自同轮架构测试的 AST 输出。

运行 npm test 将先用 tsconfig 的严格模式编译，再执行包含反例的 test/architecture.test.mjs。禁止引入依赖环、CLI 反向依赖、领域规则直接访问 I/O、宿主钩子与外部执行互相导入、身份变量旁路和转发导出。项目记录命令由 CLI 按需加载，安装模块只接入旧索引迁移。正常钩子和派发不读取历史或知识。CI 矩阵为 Windows 和 Linux 的 Node 22.18.0、24。AST 静态检查覆盖源码内 import、字面量动态加载及类型边。它不推导 shell、子进程、宿主回调和外部依赖内部的调用关系。

## 当前依赖表

设置 AW_PRINT_GRAPH=1 后运行 node --test test/architecture.test.mjs 可重建此表。仅类型列不重复运行时已导入的模块。

| 模块 | 直接运行时依赖 | 仅类型依赖 |
|---|---|---|
| actor |  |  |
| admission | jobs, ownership, policy, runtime, workspace | schema |
| approval | workspace |  |
| attempt | actor |  |
| authority | actor, config, size, workspace | write-intent |
| brief |  |  |
| catalog-migration | catalog, docs, workspace |  |
| catalog | docs, workspace |  |
| cli | actor, authority, comet, config, dispatch, docs, doctor, execution, git-workflow, handoff, host-context, hosts, install, job-query, jobs, knowledge, lifecycle, monitor, ownership, policy, session, settings, setup, workspace, yaml-config | schema |
| comet | workspace |  |
| config-view | config, models, providers, roles, size, workspace, yaml-config | schema |
| config | providers, roles, schema, workspace, yaml-config | host-context |
| dispatch | actor, admission, config, execution, invocation, jobs, monitor, ownership, policy, providers, roles, runtime, workspace | schema |
| docs | workspace |  |
| doctor | comet, hosts, providers, roles | schema, workspace |
| document-session | actor, approval, docs, handoff, workspace | schema |
| execution | actor, admission, attempt, config, invocation, jobs, monitor, policy, providers, runtime, workspace | schema |
| git-workflow | schema, workspace, yaml-config |  |
| handoff | actor, comet, docs, workspace | schema |
| history | catalog, comet, docs, relevance, workspace |  |
| host-context | providers |  |
| hosts | host-context, workspace |  |
| index-sync | catalog, catalog-migration, module-index, workspace |  |
| install | actor, catalog-migration, config, config-view, docs, git-workflow, host-context, hosts, jobs, managed-instructions, roles, schema, state-upgrade, workspace, yaml-config |  |
| invocation | jobs, providers, workspace | schema |
| job-query | handoff, jobs, monitor, workspace | schema |
| jobs | providers, runtime, workspace |  |
| knowledge | actor, catalog, catalog-migration, comet, docs, history, index-sync, jobs, module-index, workspace | schema |
| lifecycle | actor, admission, dispatch, handoff, jobs, runtime, verification, workspace | schema |
| managed-instructions | workspace | hosts |
| models | providers, runtime | workspace |
| module-index | catalog, catalog-migration, workspace |  |
| monitor | jobs, runtime, workspace |  |
| native | policy, roles, workspace, write-intent | host-context, schema |
| ownership | workspace |  |
| policy | brief, size, workspace | schema |
| providers |  |  |
| relevance | catalog, catalog-migration | workspace |
| roles |  | schema |
| runtime | workspace |  |
| schema |  |  |
| session | actor, authority, config, docs, document-session, handoff, hosts, jobs, native, ownership, providers, roles, workspace, write-intent | host-context, schema |
| settings | actor, config, config-view, providers, roles, workspace, yaml-config |  |
| setup | config, providers, roles, yaml-config | schema, workspace |
| size |  | brief, schema |
| state-upgrade | jobs, workspace |  |
| verification |  | jobs, schema |
| windows-runner |  |  |
| workspace |  | host-context |
| write-intent | workspace | host-context |
| yaml-config | providers, schema, workspace |  |
