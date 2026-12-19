import fs from 'node:fs'
import { text, save } from './workspace.js'
import { rule } from './session.js'
import type { Plan } from './hosts.js'

const begin = '<!-- agent-workflow:start -->',
  end = '<!-- agent-workflow:end -->'
const previousBlock =
  begin +
  '\n阅读 .agent-workflow/WORKFLOW.md。接手任务先运行 agent-workflow status --active --json。用户询问或调整角色、模型时主动运行 agent-workflow config show --json。\n' +
  end
const oldBlock = previousBlock.replace(
  '用户询问或调整角色、模型时主动运行 agent-workflow config show --json。',
  '派发沿用本机 CLI 默认值。用户问分工时查 agent-workflow config show --json，问模型时按 WORKFLOW.md 加 --models。执行者只做任务书指定的工作。',
)
const previousFormat = [
  begin,
  '若收到执行者任务书或环境含 AGENT_WORKFLOW_WORKER，只做该任务，跳过下列主会话步骤。',
  '主会话先读 .agent-workflow/WORKFLOW.md。每个新会话若尚未收到本项目派发提示，首次可写开发前主动运行 agent-workflow ensure --host <当前平台> --json（平台用 codex、agy、claude、gemini、copilot、cursor、kiro、qwen 或 opencode），接入当前平台并检查未完成任务。只读接手仅查 agent-workflow status --active --json。',
  rule,
  '直接沿用本机 CLI 默认值。问分工时查 agent-workflow config show --json，查询模型按需加 --models。Comet 流程遵循官方技能。',
  end,
].join('\n')
const block = previousFormat.replace('直接沿用本机 CLI 默认值。', '未指定模型时沿用所选方式的默认设置。')
const v244Block = previousFormat.replace(
  rule,
  '主会话先判断整个用户目标的工作量。只读直接分析。用户明确指令优先。大任务先看 git worktree list，按可独立验收的成果拆分。不要让用户选模型、确认分工或填写材料。 工作量较大先派发。独立任务能并行就同时派发。只有一个工作树时，获准创建临时工作树就用 agent-workflow worktree 准备。多个独立成果有条件隔离时先写齐任务书，各自逐行写「负责路径：实际相对文件」，一次执行 agent-workflow run build .agent-workflow/tasks/a.md ../另一工作树/.agent-workflow/tasks/b.md --host <当前平台> --wait。禁止先等第一份完成再启动独立的第二份。高耦合部分交同一执行者，有依赖先复验上游。单项用 agent-workflow run build .agent-workflow/tasks/feature.md --host <当前平台> --wait。 小改可跨文件。主会话先用 assess 说明目标、工作、理由和预计文件，再完成修改。禁止化整为零、借用执行身份、绕过检查或事后补派。保留原命令，每 20 分钟查看运行检查。核对差异和证据，复验通过后执行 agent-workflow done <任务编号> "实际结果"，再整合和汇报。',
)
const v243Block = previousFormat.replace(
  rule,
  '主会话先判断依赖和派发机会。有可用执行平台时，能独立交付、自测的实现先在项目内写任务书。使用仓库相对路径，例如 agent-workflow run build .agent-workflow/tasks/feature.md --host <当前平台> --wait。' +
    '多项独立任务先备齐任务书，能并行就同时派发。多份同角色的独立只读任务书用一条命令并行收取，例如 agent-workflow run research a.md b.md --host <当前平台> --wait。同一工作树只能并行只读任务，涉及写入需分开工作树或串行。有依赖时先复验上一步。' +
    '保持原命令运行，宿主支持时分段等待。每 20 分钟查看运行检查，正常继续，疑似停滞就核对进度和日志。需保留的服务由主会话启动。' +
    '主会话核对实际改动与证据，复验通过后执行 agent-workflow done <任务编号> 记录结果，再向用户汇报。证据不足先补验或退回。' +
    '小改、只读咨询、用户指定直做、无可用平台或流程限定身份时直接按要求处理。',
)
const oldDispatchRule =
  '主会话在动手实现前检查派发。能独立交付、验收明确且有可用执行器的实现，先写项目内任务书并实际运行 agent-workflow run build <任务书路径> --wait，单个任务也适用。' +
  '命令直接返回报告，核对差异并复验。后台任务才需要 agent-workflow wait <编号>。小改、只读咨询、用户明确直做、无可用执行器或当前流程要求特定身份时直接按要求处理。'
const oldDispatchBlock = previousFormat.replace(rule, oldDispatchRule)
const priorBlock = previousBlock.replace('status --active --json。', 'status。')

export function prepareInstructions(agents: string, plan: Plan, remove: boolean) {
  const previous = fs.existsSync(agents) ? text(agents) : ''
  if (!remove && previous.includes(begin) && !previous.includes(end))
    throw Error('请先检查 AGENTS.md 中未闭合的标记')
  if (!remove && !previous.includes(begin)) plan.createdAgents = !fs.existsSync(agents)
  return () => {
    const exact = plan.agents
      ? [
          block,
          v244Block,
          v243Block,
          previousFormat.replace(
            rule,
            '主会话默认统筹和复验。非小型开发先写任务书并实际派发，主动决定分工，禁止因耦合、自己更快或方便而接管实现、化整为零直做、绕过 Hook 或事后补派。不把调度交给用户选择。 按文件归属拆分，高耦合归同一执行者，共享接口指定唯一负责人。独立任务能并行就同时派发。写入独占工作树，有依赖先复验上游。单项用 agent-workflow run build .agent-workflow/tasks/feature.md --host <当前平台> --wait。保留原命令，每 20 分钟查看运行检查。 问答、单处文案或局部样式等小改直接处理，用户明确指令优先。禁止擅改用户原话。核对真实差异和测试证据，复验通过后执行 agent-workflow done <任务编号> 再汇报。证据不足补验或退回。',
          ),
          oldDispatchBlock,
          oldBlock,
          previousBlock,
          priorBlock,
          oldBlock.replace('status --active --json。', 'status。'),
          oldDispatchBlock.replace('status --active --json。', 'status。'),
          block.replace('status --active --json。', 'status。'),
        ]
          .flatMap((s) => [s, s.replace(/\n/g, '\r\n')])
          .find((s) => previous.includes(s))
      : undefined
    if (remove) {
      if (exact) {
        const pos = previous.indexOf(exact)
        const rest = previous.slice(0, pos).replace(/\r?\n\r?\n$/, '') + previous.slice(pos + exact.length)
        if (!rest.trim() && plan.createdAgents) fs.unlinkSync(agents)
        else if (rest !== previous && !rest.includes(begin)) save(agents, rest)
      }
    } else if (exact && exact.replace(/\r\n/g, '\n') !== block) {
      save(agents, previous.replace(exact, exact.includes('\r\n') ? block.replace(/\n/g, '\r\n') : block))
    } else if (!previous.includes(begin)) {
      save(agents, previous + (previous ? '\n\n' : '') + block + (previous ? '' : '\n'))
      plan.agents = true
    }
  }
}
