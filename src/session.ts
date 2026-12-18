import { handoffHint } from './handoff.js'
import { active, jobs, pending as isPending } from './dispatch.js'
import { hook } from './docs.js'
import { observed, toolNames, type Host } from './hosts.js'
import { type Config, type Repo } from './core.js'
import { detected } from './providers.js'

export const rule =
  '主会话先判断依赖和派发机会。有可用执行平台时，能独立交付、自测的实现先在项目内写任务书。使用仓库相对路径，例如 agent-workflow run build .agent-workflow/tasks/feature.md --host <当前平台> --wait。' +
  '多项独立任务先备齐任务书，能并行就同时派发。多份同角色的独立只读任务书用一条命令并行收取，例如 agent-workflow run research a.md b.md --host <当前平台> --wait。同一工作树只能并行只读任务，涉及写入需分开工作树或串行。有依赖时先复验上一步。' +
  '保持原命令运行，宿主支持时分段等待。每 20 分钟查看运行检查，正常继续，疑似停滞就核对进度和日志。需保留的服务由主会话启动。' +
  '主会话核对实际改动与证据，复验通过后执行 agent-workflow done <任务编号> 记录结果，再向用户汇报。证据不足先补验或退回。' +
  '小改、只读咨询、用户指定直做、无可用平台或流程限定身份时直接按要求处理。'
export const workerRule = '你是执行者，只执行收到的任务书，跳过主会话的接手、接入与派发步骤。'
export function briefing(r: Repo, c: Config) {
  const route = c.roles.build?.platform ?? c.defaults.platform
  const available = detected(r.state)
  const current = jobs(r).filter((j) => j.root === r.root && isPending(j))
  const pending = current
    .slice(-6)
    .map((j) => j.id + ' ' + j.role + ' ' + (j.status === 'running' && !active(j) ? 'interrupted' : j.status))
  return [
    r.host ? rule.replaceAll('<当前平台>', r.host) : rule,
    r.host
      ? '本会话的 run、retry、config 命令均带 --host ' + r.host + '，临时指定执行平台才用 --platform。'
      : '',
    handoffHint(r, c),
    '阅读 .agent-workflow/WORKFLOW.md。使用 Comet 时遵循官方指引。',
    '本机执行平台 ' + (available.join(', ') || '未发现') + '。build 执行平台 ' + route + '。',
    ...(process.platform === 'win32'
      ? [
          'Windows 可直接使用 agent-workflow.cmd。先用表明范围和验收的简短任务书启动，不必另查模板或已有分工。',
        ]
      : []),
    current.length
      ? '先查 agent-workflow status --active --json，避免重复派发。最近未结任务 ' + pending.join('，')
      : '',
  ]
    .filter(Boolean)
    .join('\n')
}
function context(h: Host, s: string) {
  switch (h) {
    case 'agy':
      return { injectSteps: [{ systemMessage: { systemMessage: s } }] }
    case 'copilot':
      return { additionalContext: s }
    case 'cursor':
      return { additional_context: s }
    case 'kiro':
      return s
    case 'opencode':
      return { context: s }
    default:
      return { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: s } }
  }
}
function deny(h: Host, reason: string) {
  switch (h) {
    case 'agy':
    case 'gemini':
      return { decision: 'deny', reason }
    case 'copilot':
      return { permissionDecision: 'deny', permissionDecisionReason: reason }
    case 'cursor':
      return { permission: 'deny', user_message: reason, agent_message: reason }
    case 'opencode':
      return { deny: reason }
    case 'kiro':
      return { block: reason }
    default:
      return {
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: reason,
        },
      }
  }
}
export function hostHook(r: Repo, c: Config, h: Host, i: any, legacy = false) {
  const ev = String(
    i.hook_event_name ?? i.hookEventName ?? i.eventName ?? i.event ?? i.trigger ?? '',
  ).toLowerCase()
  const worker =
    !!process.env.AGENT_WORKFLOW_WORKER ||
    !!i.agent_id ||
    !!i.subagent_id ||
    (i.rootConversationId && i.conversationId && i.rootConversationId !== i.conversationId)
  if (ev === 'sessionstart' || ev === 'agentspawn') {
    if (worker) return context(h, workerRule)
    try {
      observed(r, h)
    } catch {
      /* A read-only checkout can still receive instructions. */
    }
    const prior = legacy ? (hook(r, c, i) as any)?.hookSpecificOutput?.additionalContext : ''
    return context(h, [briefing(r, c), prior].filter(Boolean).join('\n'))
  }
  if (ev === 'pretooluse' || ev === 'beforetool') {
    const name = i.tool_name ?? i.toolName ?? i.toolCall?.name ?? i.tool
    if (!worker && toolNames.includes(name)) {
      const job = jobs(r).find((j) => j.root === r.root && !j.readOnly && active(j))
      if (job)
        return deny(
          h,
          '本工作树有写入任务 ' + job.id + '。先运行 agent-workflow wait ' + job.id + '，再核对改动。',
        )
    }
  }
  return legacy ? hook(r, c, i) : {}
}
