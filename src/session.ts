import { config } from './config.js'
import { workerId, childSession } from './actor.js'
import { handoffHint } from './handoff.js'
import { active, byStart, jobs, pending as isPending } from './jobs.js'
import { hook } from './document-session.js'
import { launchError } from './native.js'
import { type Host } from './host-context.js'
import { launchTools, observed, shells, toolNames } from './hosts.js'
import { rule } from './docs.js'
import { locked, type Repo } from './workspace.js'
import { type Config } from './schema.js'
import { covers, pendingConflict } from './ownership.js'
import { sessionKey, shellCommand, toolArguments, toolName, writeIntent } from './write-intent.js'
import { coordinate, coordinationPath } from './authority.js'
import { repairRule, reportRule, rolePolicy } from './roles.js'
import { detected } from './providers.js'

export const workerRule = '你是执行者，只执行收到的任务书，跳过主会话的接手、接入与派发步骤。'
export function briefing(r: Repo, c: Config, includePending = true) {
  const route = rolePolicy(c, 'build').platform
  const available = detected(r.state)
  const current = includePending ? jobs(r).filter((j) => j.root === r.root && isPending(j)) : []
  const newest = current.sort(byStart).at(-1)
  return [
    r.host ? rule.replaceAll('<当前平台>', r.host) : rule,
    r.host ? 'run、retry、config 带 --host ' + r.host + '，仅临时指定用 --platform。' : '',
    handoffHint(r, c),
    '按需读 agent-workflow 技能。',
    '可用外部 CLI ' + (available.join(', ') || '未发现') + '。build 执行平台 ' + route + '。',
    ...(process.platform === 'win32' ? ['Windows 命令可用 agent-workflow.cmd。'] : []),
    newest
      ? '本工作树未结 ' + current.length + ' 项，最近 ' + newest.id + '。先查 agent-workflow status --pending，避免重复派发。'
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
export function hostHook(r: Repo, c: Config | undefined, h: Host, i: any, legacy = false) {
  // Standard read hooks need no provider discovery. Never skip legacy confirmation or write validation.
  const settings = () => (c ??= config(r, launchTools(h).includes(toolName(i)) ? h : undefined))
  const ev = String(
    i.hook_event_name ?? i.hookEventName ?? i.eventName ?? i.event ?? i.trigger ?? '',
  ).toLowerCase()
  if (legacy && (ev === 'pretooluse' || ev === 'beforetool'))
    i = { ...i, hook_event_name: 'PreToolUse', tool_name: toolName(i), tool_input: toolArguments(i) }
  const child = childSession(i)
  const external = workerId()
  const worker = !!external || child
  if (ev === 'sessionstart' || ev === 'agentspawn') {
    settings()
    // External workers already receive role-specific instructions in their invocation.
    if (external) return context(h, workerRule)
    if (child) return context(h, workerRule + repairRule + reportRule)
    try {
      observed(r, h)
    } catch {
      /* A read-only checkout can still receive instructions. */
    }
    const prior = legacy ? (hook(r, settings(), i) as any)?.hookSpecificOutput?.additionalContext : ''
    const key = sessionKey(r, h, i)
    return context(
      h,
      [
        briefing(r, settings()),
        '小改用 agent-workflow assess ' + key + ' direct "目标" "预计工作" "理由" 文件...。',
        prior,
      ]
        .filter(Boolean)
        .join('\n'),
    )
  }
  if (ev === 'pretooluse' || ev === 'beforetool') {
    const name = toolName(i)
    if (launchTools(h).includes(name)) {
      if (worker) return deny(h, '执行者不得递归派发。请向主会话报告依赖。')
      const reason = launchError(r, settings(), h, i)
      if (reason) return deny(h, reason)
      if (!legacy) return {}
    }
    const shell = shells.includes(name)
    if (
      shell &&
      worker &&
      /(?:^|[;&|\r\n])\s*(?:&\s*)?(?:["']?[^\s"']*[\\/])?["']?agent-workflow(?:\.cmd|\.ps1)?["']?\s+(?:run|retry|assess|record|history\s+add|index\s+(?:set|sync|retire|connect-comet)|notes\s+(?:set|--set|--connect))\b/i.test(
        shellCommand(toolArguments(i)),
      )
    )
      return deny(h, '执行者不得递归派发或替主会话判断规模、维护项目记录。')
    if (toolNames.includes(name) || shell) {
      const intent = writeIntent(r, h, i, shell)
      if (intent.skip) return legacy ? hook(r, settings(), i) : {}
      settings()
      const reason = locked(r.state, () => {
        const history = jobs(r)
        const running = history.filter((j) => j.root === r.root && active(j))
        const id = workerId()
        if (id) {
          const job = running.find((j) => j.id === id)
          if (!job) return '执行身份未关联当前工作树中运行的任务。'
          if (job.readOnly) return '此任务只读，请返回核查结果。'
          if (!job.owns?.length) return
          const { paths, external, mixed } = intent
          if (external || mixed || !paths.length || paths.some((p) => !covers(job.owns!, p)))
            return '写入超出任务书的文件归属，请向主会话报告依赖。'
          return
        }
        const job = running[0]
        if (job)
          return (
            '本工作树有' +
            (job.readOnly ? '只读' : '写入') +
            '任务 ' +
            job.id +
            '。先运行 agent-workflow wait ' +
            job.id +
            '，再核对改动。'
          )
        if (intent.external || (!intent.mixed && intent.paths.length && intent.paths.every(coordinationPath)))
          return
        const review = pendingConflict(history, r.root, intent.paths)
        if (review) return '该范围已有待复验的派发任务 ' + review.id + '。先核对报告，复验或退回。'
        // Native children keep the host's permissions. Only a coordinator needs assess.
        if (child) return
        return coordinate({ ...r, host: h }, intent)
      })
      if (reason) return deny(h, reason)
    }
  }
  return legacy ? hook(r, settings(), i) : {}
}
