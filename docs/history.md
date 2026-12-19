# 换会话、查历史和维护模块入口

遇到同一个问题，通常有三种不同的问法。

| 你想知道什么 | 从哪里开始 |
| --- | --- |
| 昨天做到哪了，今天先做什么？ | `agent-workflow handoff` 读最近的交接，`agent-workflow status --pending` 查未处理的外部任务 |
| 自动保存现在在哪实现？ | `agent-workflow search 自动保存` 查当前入口和相关记录 |
| 当时为什么这么改？ | `agent-workflow history 自动保存` 查历次改动，`agent-workflow notes editor` 看编辑器模块积累的经验 |

下面沿用 [README](../README.md) 中的编辑器。命令在你的 Git 项目根目录运行。示例假定项目中存在 `src/editor.ts`，保存入口叫 `saveDraft`。请用真实的路径、符号和测试结果替换示例。

## 换个会话继续

结束前可以直接说“把自动保存问题的进展写成交接，附上下一次继续用的提示词”。主会话会按以下步骤处理。

1. 用 `agent-workflow handoff "自动保存"` 创建文档。新项目默认放在 `docs/workflow/handoff/HANDOFF_YYYYMMDD_HHmm_自动保存.md`。同一分钟重名时加序号。
2. 补上当前分支、未完成的改动、已经做过的验证和下一步，用 `agent-workflow validate handoff` 检查是否漏填。自定义文件可在命令末尾附相对路径。
3. 把提示词贴给新会话，或让新会话运行 `agent-workflow handoff`。继续之前，先核对工作树和未完成的任务。

若 Comet 设置了非默认的 `native.artifact_root`，交接会放在该目录下的 `handoff/`。还可以单独指定 `documents.handoffDir`。旧项目可以沿用固定的交接文件。想按时间分档时，把 `.agent-workflow/config.yaml` 中的 `documents.handoff` 设为 `"auto"`。

## 找到一次改动的依据

先查一个具体的功能名、路径或符号。结果少时，再查旧标题或正文。

```sh
agent-workflow search 自动保存
agent-workflow search src/editor.ts
agent-workflow history 自动保存
agent-workflow history 自动保存 --page 2
agent-workflow history "旧响应覆盖草稿" --text
```

- `search` 优先显示具体功能和标题，再补充相关引用和模块。同一层按时间排序。最多返回两个模块和三条历史，适合决定下一步打开哪个文件。
- `history` 按时间倒序列出普通记录和 Comet 归档，每页五条。省略主题可浏览全部。同一天按路径排序。`--text` 逐份查找主文档中的字面短语，记录多时会更慢。
- 默认查询不启动 Comet。普通记录读 Markdown 文件，Comet Native 读 `brief.md`，Classic 读 `proposal.md`。需要完整证据时打开原文和对应的测试、规格或验收报告。在办的 Comet 需求用 `comet status` 查看。

快查和历史列表每次最多显示 1,000 个 Unicode 码点。快查摘录只读文件开头 1 KiB，强匹配不足时最多再看最近八份 Comet 归档的主标题。正文检索遇到缺失或超过 2 MB 的主文档会提示。没查到时，也可能是这个项目还没有留档。

## 让改名后的功能仍然找得到

### 登记当前入口

```sh
agent-workflow index set editor src/editor.ts --name 编辑器 --entry save=自动保存 "src/editor.ts#saveDraft"
```

这里的 `editor` 标识模块，`save` 标识模块里的功能。两者尽量保持稳定。编辑器和自动保存是给人看的名称，可以随产品变化。索引只保留当前映射。

### 记录一次已完成的修复

主会话复查普通需求后，用一条记录说明为什么改、改在哪里、做过什么验证。请只写实际得到的结果。

```sh
agent-workflow history add "@editor.save 修复自动保存乱序" "src/editor.ts 用版本号阻止旧响应覆盖草稿" "乱序回包测试通过，弱网重连未测"
```

标题开头的 `@editor.save` 是可选关联，写入时会检查模块和功能是否存在。引用区分大小写，每段可用字母、数字、下划线或短横线。尚未登记功能时用普通标题即可。旧记录仍按原有标题和模块线索检索。

同一天重复提交完全相同的三项内容只保留一份。标题最多 72 个 UTF-16 码元，另两项各 600，均为单行。命令参数可能留在终端历史中，请先去掉私密信息。

每个实质需求通常记录一次。`done` 只改变外部任务的状态，一次需求可能包含多个这样的任务。Comet 需求沿用官方归档，纯咨询、小修和未完成的工作可以跳过普通留档。

### 入口移动或拆分

假设保存逻辑移到了 `src/draft.ts` 的 `persist`，旧的 `src/editor.ts` 仍属于编辑器。保留原来的功能键，更新显示名和位置。

```sh
agent-workflow index set editor src/editor.ts src/draft.ts --entry save=草稿保存 "src/draft.ts#persist"
agent-workflow search 草稿保存
agent-workflow history "@editor.save"
```

查询新名称时，仍能找到显式关联的旧记录。文件被多个功能共用时，用完整的功能标识查询更准确。跨模块迁移或业务拆分时，由主会话核实归属，保留旧记录的检索线索。

| 维护动作 | 要注意的地方 |
| --- | --- |
| 查看本轮改动涉及的模块 | `agent-workflow index affected` 根据 Git 工作区和现有索引判断 |
| 只改入口名或符号 | 已有模块可以省略代码路径。传了路径就要给出完整范围，避免把其他文件移出模块 |
| 关联用例与依据 | `--test` 关联测试，`--ref` 关联规格或归档文件。重复参数给出完整列表，未传保留原值，传 `-` 清空对应列表 |
| 移除失效入口 | `agent-workflow index set editor --drop save`。跨模块迁移先登记目标入口 |
| 停用整个模块 | `agent-workflow index retire editor` 移出现行索引，保留历史和笔记。重新启用时提供完整代码范围 |

### 什么时候会自动更新

普通任务在 `history add` 时核对已登记的失效路径。Comet 项目可在合适的收尾阶段执行 `agent-workflow index sync`。只有原文件与新文件内容相同、非空且能唯一对应时，工具才迁移路径并保留原符号。工具不在后台监听文件变化。

旧文件还在、移动时改了内容、多个文件内容相同，或逻辑拆到了其他模块时，请让主会话核实后用 `index set` 更新。程序检查文件与登记范围，符号的业务含义仍需读源码确认。执行维护命令前先处理可能受工作树变化影响的待复验任务。

<details>
<summary>自动识别的范围和上限</summary>

未提交的删除以 HEAD 为准，已提交的删除查最近一次删除前的单父版本。每次最多回查八条缺失路径。候选超过 128 个、合计超过 16 MiB 或命令过长时跳过推断。历史不足、目录迁移、换行变化、权限或手改冲突也可能需要人工核对。索引文件上限 2 MB，模块按行保存。多个文件逐个写入，意外中断后先核对再重试。

</details>

## 让后续任务复用经验

历史回答某天做过什么。工程笔记用来保存下一次改动仍需遵守、单读源码又不容易发现的约束。举例来说，如果已在旧设备上验证过并发写入会被拒绝，可以记下适用条件和依据。

```sh
agent-workflow notes set editor 旧设备 "固件 1.2 拒绝并发写入，保存时需要串行。已在两台设备复现"
agent-workflow notes editor
```

同模块同键再次写入会更新原条目。确认失效后用 `agent-workflow notes set editor 旧设备 --drop`。工具会保留手改冲突，已有规格或权威说明时引用原文即可。

## 使用 Comet 深查

从 2.4.5 起，在 Git 仓库直接运行 `search` 或 `history` 即可阅读已有记录。两者无需初始化，默认只查仓库内的资料。要写入工作记录、模块索引或笔记，先按项目约定接入 agent-workflow。

需要补查本机知识时加 `--comet`。例如编辑器和附件上传都涉及缓存，已经定位到编辑器时，可用项目相对路径缩小范围。

```sh
agent-workflow search --comet "自动保存" --path src/editor.ts
```

只在明确阶段或操作时补充 `--phase` 或 `--operation`。这些参数交给 Comet 判断适用范围。跨模块追溯、文件改名或没有命中时，可以去掉路径再查。不要将未命中当作没有历史依据。

深查调用随包的 Comet，可能刷新本机索引，最多显示三条来源和摘要。没有 `.comet/config.yaml` 时沿用官方本地默认值。有配置文件时，只有明确设置 `knowledge.provider: local` 才会执行。远程、未知或异常配置不会自动切换。官方命令 `agent-workflow knowledge` 则沿用 Comet 自己的配置。

| 你想保留什么 | 推荐位置 |
| --- | --- |
| 团队共享的当前入口、功能名称和历史关联 | 用 `index set` 更新唯一的模块和功能键 |
| 团队需要复用的工程经验 | 用 `notes set` 按键维护一份，已有权威文档时只引用 |
| 本机项目经验 | 用官方 `knowledge remember`，同一主题沿用原标题 |
| 本机的结构化事实、依赖或拓扑 | 用官方 `knowledge record`，更新时沿用原 `model-` 标识 |

本机记录不会随 Git 共享。深查发现结构化记录引用的适用文件已缺失时会标出原位置。文件仍在也可能发生语义变化，复用前请核对源码和依据。可用 `agent-workflow knowledge get . --id model-editor-save --json` 查看指定记录的诊断，把示例 ID 换成已有标识。

### 长任务如何避免重复阅读

普通任务一般只需检索一次。长任务中，若同一助手已经读过相关资料，之后有知识更新，可按[长任务指引](../skills/agent-workflow/references/handoff.md#长任务按需取上下文)请求增量。更换助手、压缩上下文或重新接手时，请重新获取快照。即使没有新增内容，查询也要花时间，无需定时执行。

官方 `comet task` 使用 Comet 配置的知识和记忆来源，可能带上项目级索引。仅允许查本机项目知识时用上面的 `search --comet`。两种查询都无需为普通任务创建变更。

### 将已有记录纳入 Comet 检索

如果希望 Comet 也能搜到普通历史与工程笔记，确认团队同意更改检索范围后，在 `knowledge.provider: local` 的项目中运行一次 `agent-workflow index connect-comet`。该命令向 `knowledge.local.include` 补入两条 Markdown 路径，与 Comet Desktop 的“项目知识文档”共用同一份配置，可能调整 YAML 排版。任务书、交接和模块 JSON 不在新增范围内。安装、升级、卸载不会代你执行。取消连接时只移除新增项。

## 哪些文件适合提交

| 位置 | 内容 | 共享建议 |
| --- | --- | --- |
| `.agent-workflow/` | 项目策略 `config.yaml`、编辑器校验 `config.schema.json`、安装清单 `install.json` | 先核对项目规则和文件差异 |
| `.agent-workflow/modules.json` | 普通任务和 Comet 共用的当前模块入口，首次登记时创建 | 与代码一起维护。停用快照在 `.agent-workflow/archive/modules/` |
| `docs/workflow/tasks/`、`docs/workflow/archive/` | 任务书、普通需求历史 | 只保留适合团队阅读的内容 |
| `docs/workflow/knowledge/`、`docs/workflow/handoff/`、`docs/workflow/backlog.md` | 长期经验、交接、待办 | 按需创建，提交前去掉凭据和私人信息 |
| Comet 的规格和归档 | Native 默认读 `docs/comet/archive/`，Classic 读 `openspec/changes/archive/` 或 `docs/openspec/changes/archive/` | 以 Comet 的文档根与布局设置为准 |
| `~/.agent-workflow/workspaces/<仓库键>/` | 个人偏好、外部任务报告、日志和迁移备份 | 留在本机，勿整目录提交或清空 |

工具不会自动提交、推送或改写 Git 忽略规则。已有旧目录的项目见[升级说明](upgrade.md#旧资料去哪里找)。
