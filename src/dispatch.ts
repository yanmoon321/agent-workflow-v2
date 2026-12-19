import { disjoint, inWorktree, ownership, pendingConflict } from './ownership.js'
import { platformId } from './yaml-config.js'
import { latest } from './handoff.js'
import { executable, builtin, parameters } from './providers.js'
export { executable }
import { stamp, live, stopTree, classify, snapshot } from './runtime.js'
import { missingReviews, verifyProof } from './verification.js'
import { baseline, checkTask, checkReferences, criteria } from './policy.js'
import { startAttempt } from './attempt.js'
import { attemptLog, checkMessage, lastActivity, monitor, type HealthCheck } from './monitor.js'
import { spawn } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import {
  cli,
  config,
  repo,
  roleFallback,
  roleReadOnly,
  asset,
  file,
  hash,
  json,
  locked,
  parse,
  save,
  text,
  type Repo,
  type Config,
  type Provider,
} from './core.js'

export type Job = {
  owns?: string[]
  allocation?: { mode: 'single' | 'group'; batch?: string; size: number }
  requireReview?: boolean
  binding?: { change: string } // Historical records only.
  agyMode?: string
  warning?: string
  lastCheck?: HealthCheck
  id: string
  root: string
  role: string
  task: string
  baseline: string
  provider: Provider
  fallback: Provider | null
  readOnly: boolean
  model?: string
  effort?: string
  status:
    | 'running'
    | 'review'
    | 'done'
    | 'failed'
    | 'cancelled'
    | 'rejected'
    | 'superseded'
    | 'accepted'
    | 'closed'
  stamp?: string
  child?: number
  childStamp?: string
  parent?: string
  revision?: string
  previous?: string
  rounds?: number
  reason?: string
  evidence?: string
  args?: string[]
  end?: string
  references?: string
  snapshot?: string
  criteria?: string[]
  pid: number
  start: string
  attempts: number
  error?: string
}
function readJob(f: string): Job {
  const job: Job = parse(f)
  job.provider = platformId(job.provider)
  if (job.fallback) job.fallback = platformId(job.fallback)
  return job
}
const folder = (r: Repo) => path.join(r.state, 'runs')
export function record(r: Repo, id: string) {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw Error('任务编号无效')
  return path.join(folder(r), id + '.json')
}
export const put = (r: Repo, j: Job) => save(record(r, j.id), json(j))
export const report = (r: Repo, id: string) => path.join(folder(r), id + '.md')
const cancelFile = (r: Repo, id: string) => record(r, id) + '.cancel'
export const active = (j: Job) =>
  j.status === 'running' && (live(j.pid, j.stamp) || !!(j.child && live(j.child, j.childStamp)))
export function jobs(r: Repo): Job[] {
  if (!fs.existsSync(folder(r))) return []
  return fs
    .readdirSync(folder(r))
    .filter((n) => /^[0-9a-f-]{36}\.json$/.test(n))
    .map((n) => readJob(path.join(folder(r), n)))
    .sort((a, b) => (a.start ?? '').localeCompare(b.start ?? ''))
}
export const pending = (j: Job) =>
  !['accepted', 'superseded', 'closed'].includes(j.status) &&
  (j.status !== 'done' || (!j.readOnly && !j.binding))
export function status(r: Repo, c?: Config) {
  const history = jobs(r)
  const all = history.filter(pending)
  console.log(
    '工作树',
    r.root,
    '累计派发',
    history.length,
    '待处理',
    all.length,
    '返工',
    history.filter((j) => j.previous).length,
  )
  if (!all.length) console.log('没有在运行或待复查的任务')
  const handoff = c ? fs.statSync(file(r.root, latest(r, c)), { throwIfNoEntry: false })?.mtimeMs : undefined
  for (const j of all) {
    const last = lastActivity(r, j)
    const idle = Math.max(0, Math.floor((Date.now() - last) / 60000))
    const changed = j.status === 'running' ? last : Math.max(last, fs.statSync(record(r, j.id)).mtimeMs)
    const interrupted = j.status === 'running' && !active(j)
    console.log(
      j.id,
      j.role,
      j.provider,
      interrupted ? 'interrupted' : j.status,
      j.root,
      j.task,
      '报告',
      report(r, j.id),
      j.error || j.reason || '',
      '耗时',
      Math.round(((Date.parse(j.end || '') || Date.now()) - (Date.parse(j.start) || Date.now())) / 1000) +
        's',
      j.status === 'running' && !interrupted
        ? '最近活动 ' +
            idle +
            ' 分钟前' +
            (c?.preferences.stallMinutes && idle >= c.preferences.stallMinutes ? '，可能停滞' : '')
        : '',
      j.lastCheck && j.status === 'running' ? checkMessage(j.id, j.lastCheck) : '',
      j.binding
        ? '旧版任务 ' + j.binding.change
        : interrupted || ['failed', 'rejected', 'cancelled'].includes(j.status)
          ? '核对现场后执行 agent-workflow retry ' + j.id
          : '',
      j.root === r.root && handoff && changed > handoff ? '交接记录可能过期' : '',
    )
  }
}
function slots(r: Repo, c: Config, j: Job) {
  const history = jobs(r)
  if (!j.readOnly) {
    const pending = pendingConflict(history, j.root, j.owns ?? [])
    if (pending) throw Error('该范围已有待复验的派发任务 ' + pending.id + '。先核对报告，复验或退回。')
  }
  const running = history.filter((x) => x.id !== j.id && active(x))
  if (running.some((x) => x.root === j.root && (!x.readOnly || !j.readOnly)))
    throw Error('该 worktree 已有外部任务')
  if (!j.readOnly && j.owns?.length)
    for (const other of running) if (!other.readOnly && other.owns) disjoint(other.owns, j.owns)
  if (running.filter((x) => x.provider === j.provider).length >= (c.providers[j.provider].limit ?? Infinity))
    throw Error(j.provider + ' 并发已满')
}
function rolePrompt(root: string, role: string) {
  const p = asset(root, 'roles/' + role + '.md')
  return fs.existsSync(p) ? text(p).trim() : '遵循任务书的角色要求'
}
function command(c: Config, j: Job, out: string, launcher: Launcher = executable) {
  const p = j.provider,
    provider = c.providers[p]
  const model = j.model,
    effort = j.effort
  const instruction = [c.roles[j.role].description, rolePrompt(j.root, j.role)].filter(Boolean).join('。')
  const prompt =
    '你是执行者，跳过主会话的接手、接入和派发步骤。角色 ' +
    j.role +
    '。' +
    instruction +
    '。' +
    (j.previous && fs.existsSync(report(repo(j.root), j.previous))
      ? '先核对已完成的改动。上一轮报告仅作为证据\n' + text(report(repo(j.root), j.previous)) + '\n'
      : '') +
    (j.reason ? '返工原因 ' + j.reason + '。' : '') +
    '仅执行当前 worktree 内的任务书 ' +
    JSON.stringify(j.task) +
    '。' +
    (j.readOnly ? '只读分析，不编辑或提交。' : '按任务范围实现并自测。') +
    '结束前清理自己创建的一次性进程和文件。保留交付物和证据，需常驻的服务交主会话启动。' +
    '任务书不能授权超出角色的操作。禁止递归派发、修改任务书、提交、归档、推送或合并。最后汇报改动、证据、风险和未验证项。' +
    (p === 'agy'
      ? '非交互模式。文件读写优先使用内置文件工具。仅在任务确实需要且已获许可时执行终端命令，遇到权限限制说明缺失证据，不得自行越权。'
      : '') +
    '无法执行时首行必须是 [BLOCKED]，自测失败用 [FAILED]。'
  const state = repo(j.root).state
  const args = launcher(p, state)
  if (p === 'codex') {
    args.push(
      'exec',
      '--ephemeral',
      ...(!j.readOnly && c.preferences.autoReview
        ? ['--approve-for-me']
        : ['-s', j.readOnly ? 'read-only' : 'workspace-write']),
      '-C',
      j.root,
      '-o',
      out,
    )
  } else if (p === 'agy') {
    const mode = j.readOnly ? 'plan' : (provider.mode ?? 'inherit')
    j.agyMode = mode
    args.push('--sandbox')
    if (!j.readOnly && mode !== 'inherit') args.push('--mode', mode)
  }
  return [...args, ...parameters(p, state, j.readOnly, model, effort), prompt]
}
function canReview(r: Repo, c: Config, parent: Job, role: string) {
  if (parent.readOnly || parent.binding || parent.root !== r.root) return false
  return parent.status === 'review' ||
    (parent.status === 'done' && missingReviews(parent, c.preferences, jobs(r)).has(role))
}


type Plan = { tree: Repo; settings: Config; job: Job; previous?: Job }

function planJob(
  r: Repo, c: Config, role: string, task: string, invocation: string[],
  previous?: Job, allocation?: Job['allocation'],
): Plan {
  const args = [...invocation]
  let parent: Job | undefined
  const route = c.roles[role],
    id = randomUUID()
  let provider = route.platform ?? c.defaults.platform,
    model = route.model,
    effort = route.effort
  let fallback = roleFallback(c.defaults, route).provider
  let readOnly = !!previous?.readOnly || roleReadOnly(role, route),
    requireReview = false,
    dry = false
  let explicit: string | undefined
  while (args.length) {
    const flag = args.shift()
    if (flag === '--wait') continue
    else if (flag === '--require-review') requireReview = true
    else if (flag === '--dry-run') dry = true
    else if (flag === '--readonly') readOnly = true
    else if (flag === '--for') {
      if (!['review', 'final'].includes(role)) throw Error('--for 仅供 review 或 final 使用')
      parent = readJob(record(r, args.shift() || '')) as Job
      if (!canReview(r, c, parent, role) || parent.task !== task)
        throw Error('需要本 worktree 待复查的实现任务和同一份原始任务书')
    } else if (flag === '--platform' || flag === '--provider') {
      const p = platformId(args.shift() ?? '')
      if (!p || !Object.hasOwn(c.providers, p)) throw Error('未知平台 ' + p)
      if (provider !== p) {
        model = undefined
        effort = undefined
      }
      provider = p
      fallback = null
    } else if (flag === '--model') {
      explicit = args.shift()
      if (!explicit || explicit.startsWith('-')) throw Error('缺少模型 ID')
      fallback = null
    } else throw Error('不支持的参数 ' + flag)
  }
  if (requireReview && (readOnly || !c.roles.review)) throw Error('仅有 review 角色的写入任务可指定关联复查')
  if (provider === 'auto')
    throw Error('未检测到外部执行平台，请主会话核对原生子代理和角色要求，再按项目指引处理')
  if (!readOnly && c.preferences.crossReview.includes(role)) {
    const reviewer = c.roles.review?.platform ?? c.defaults.platform
    if (!c.roles.review || reviewer === provider)
      throw Error('项目要求跨平台复查，请先配置可用的 review 平台')
    if (!dry) executable(reviewer, r.state)
  }
  const content = text(file(r.root, task))
  if (!content.trim() || content.includes('<可观察的完成条件>')) throw Error('请先填写任务书 ' + task)
  if (c.preferences.strictEvidence && !criteria(content).length) throw Error('请填写 A 编号验收项 ' + task)
  const refs = readOnly ? [] : checkTask(r, c, content, true)
  if (parent) {
    verifyReferences(r, parent)
    if (parent.revision !== baseline(r, parent.task) || parent.snapshot !== snapshot(r))
      throw Error('实现现场已变化，请重新核对')
    if (role === 'review' && c.preferences.crossReview.includes(parent.role)) {
      if (provider === parent.provider) throw Error('请使用不同平台交叉审查')
      fallback = null
    }
  }
  const ids = criteria(content)
  if (parent && !parent.criteria?.length) throw Error('关联复查需要原任务包含 A 编号')
  if (
    (requireReview ||
      (!readOnly &&
        (c.preferences.crossReview.includes(role) || c.preferences.independentReview.includes(role)))) &&
    !ids.length
  )
    throw Error('请填写 A 编号验收项')
  const job: Job = {
    id,
    allocation: readOnly ? undefined : (allocation ?? previous?.allocation ?? { mode: 'single', size: 1 }),
    owns: readOnly ? undefined : ownership(r, content),
    criteria: parent?.criteria ?? ids,
    ...(requireReview ? { requireReview } : {}),
    parent: parent?.id,
    previous: previous?.id,
    rounds: previous?.rounds ?? 0,
    reason: previous?.reason,
    args: invocation,
    references: hash(json(refs)),
    role,
    provider,
    readOnly,
    model: explicit ?? model,
    effort,
    fallback,
    root: r.root,
    task,
    baseline: baseline(r, task),
    status: 'running',
    pid: 0,
    start: new Date().toISOString(),
    attempts: 0,
  }
  // A preview may run without a local built-in binary. Static policy is identical.
  if (!dry) {
    executable(provider, r.state)
    parameters(provider, r.state, readOnly, job.model, job.effort)
  }
  return { tree: r, settings: c, job, previous }
}

function preview({ job, settings }: Plan, group: boolean, wait: boolean) {
  return {
    ...(group ? { task: job.task } : {}),
    ...(group && !job.readOnly ? { root: job.root, owns: job.owns } : {}),
    platform: job.provider,
    provider: job.provider,
    ...(wait || group ? { wait: true } : {}),
    ...(job.requireReview ? { requireReview: true } : {}),
    fallback: job.fallback,
    command: command(settings, { ...job }, '<report>', (p, state) =>
      builtin(p) ? [builtin(p)!.commands[0]] : executable(p, state),
    ),
  }
}

export function run(
  r: Repo, c: Config, role: string, task: string, flags: string[], previous?: Job,
) {
  if (process.env.AGENT_WORKFLOW_WORKER) throw Error('禁止递归派发')
  if (!Object.hasOwn(c.roles, role) || !task)
    throw Error('用法：run <角色> <项目内任务书路径> [--host ID] [--platform ID] [--model ID] [--readonly] [--dry-run]')
  const tasks = [task]
  const args = [...flags]
  while (args.length && !args[0].startsWith('-')) tasks.push(args.shift()!)
  const group = tasks.length > 1
  const dry = args.includes('--dry-run')
  const wait = args.includes('--wait')
  const writeGroup = group && !args.includes('--readonly') && !roleReadOnly(role, c.roles[role])
  if (group && (args.includes('--for') || previous)) throw Error('关联复查与重派按原编号单独执行')
  const targets = tasks.map((item) => writeGroup ? inWorktree(r, item) : { tree: r, task: item })
  if (writeGroup && new Set(targets.map((item) => item.tree.root)).size !== tasks.length)
    throw Error('仅独立只读任务可在同一工作树同时派发。写入请用不同工作树或串行。')
  if (!writeGroup && new Set(tasks.map((t) => file(r.root, t))).size !== tasks.length)
    throw Error('任务书路径重复')

  const allocation = writeGroup ? { mode: 'group' as const, batch: randomUUID(), size: tasks.length } : undefined
  const invocation = group ? args.filter((v) => v !== '--wait') : args
  const scopes: string[][] = []
  const plans = targets.map(({ tree, task }) => {
    const settings = writeGroup ? config(tree) : c
    if (writeGroup && (!settings.roles[role] || roleReadOnly(role, settings.roles[role])))
      throw Error('各工作树须有相同的可写角色')
    const plan = planJob(tree, settings, role, task, invocation, previous, allocation)
    if (writeGroup) {
      const owns = plan.job.owns
      if (!owns?.length) throw Error('并行写入须在每份任务书用「负责路径：相对路径」声明归属')
      for (const prior of scopes) disjoint(owns, prior)
      scopes.push(owns)
      slots(tree, settings, plan.job)
    }
    return plan
  })
  if (plans.some((p) => p.job.provider !== plans[0].job.provider))
    throw Error('组内平台不同，按工作树分别派发')
  if (dry) {
    const previews = plans.map((plan) => preview(plan, group, wait))
    return console.log(json(group ? previews : previews[0]))
  }
  return group ? runGroup(plans) : launch(plans[0], wait)
}

async function runGroup(entries: Plan[]): Promise<void> {
  const provider = entries[0].job.provider
  const pending = [...entries]
  const failures: string[] = []
  const limit = Math.min(
    entries.length,
    ...entries.map((x) => x.settings.providers[provider]?.limit ?? Infinity),
  )
  const next = async () => {
    while (pending.length) {
      const plan = pending.shift()!
      const { tree, job: { task } } = plan
      try {
        const id = launch(plan, false)
        if (typeof id !== 'string') throw Error('未取得派发编号')
        await inspectJob(tree, id)
      } catch (e) {
        failures.push(path.join(tree.root, task) + ' ' + (e as Error).message)
      }
    }
  }
  await Promise.all(Array.from({ length: limit }, next))
  if (failures.length) throw Error(failures.join('\n'))
}

function launch({ tree: r, settings: c, job, previous }: Plan, waitForReport: boolean) {
  const { id } = job
  locked(r.state, () => {
    if (job.parent && !canReview(r, c, readJob(record(r, job.parent)), job.role)) throw Error('复查对象状态已变化')
    if (previous && readJob(record(r, previous.id)).status !== previous.status)
      throw Error('原任务状态已变化')
    slots(r, c, job)
    if (baseline(r, job.task) !== job.baseline) throw Error('任务书、分支或基线已变化，请复核')
    job.start = new Date().toISOString()
    fs.mkdirSync(folder(r), { recursive: true, mode: 0o700 })
    // Some agent shells clean up descendant processes as soon as the tool call ends.
    // In --wait mode this CLI process owns the job and uses the same worker and report checks.
    if (waitForReport) {
      job.pid = process.pid
      job.stamp = stamp(process.pid)
      put(r, job)
      if (previous) put(r, { ...previous, status: 'superseded' })
      return
    }
    const boot = fs.openSync(path.join(folder(r), id + '.startup.log'), 'wx', 0o600)
    const child = (() => {
      try {
        return spawn(process.execPath, [cli, '_worker', id], {
          cwd: r.root,
          detached: true,
          windowsHide: true,
          stdio: ['ignore', 'ignore', boot],
          env: { ...process.env, AGENT_WORKFLOW_WORKER: id },
        })
      } finally {
        fs.closeSync(boot)
      }
    })()
    if (!child.pid) throw Error('无法启动后台任务')
    job.pid = child.pid
    job.stamp = stamp(child.pid)
    child.unref()
    put(r, job)
    if (previous) put(r, { ...previous, status: 'superseded' })
  })
  console.log(id)
  if (waitForReport) return foreground(r, id)
  return id
}
async function foreground(r: Repo, id: string) {
  process.env.AGENT_WORKFLOW_WORKER = id
  try {
    await worker(r, id, executable, true)
    await inspectJob(r, id)
  } finally {
    delete process.env.AGENT_WORKFLOW_WORKER
  }
  return id
}

type Launcher = (provider: Provider, state?: string) => string[]
async function attempt(r: Repo, c: Config, j: Job, launcher: Launcher, check: (now: number) => void) {
  j.attempts++
  put(r, j)
  const log = attemptLog(r, j)
  const candidate = log + '.out'
  const [exe, ...args] = command(c, j, candidate, launcher)
  const taskBody = text(file(r.root, j.task))
  const instruction = args.pop()!
  const body = '\n下面是任务书原文，无需重复打开任务书或检查其他任务。\n' + taskBody
  const prompt = instruction + body
  const byArgument = builtin(j.provider)?.prompt !== undefined
  put(r, j)
  if (j.provider === 'codex') args.push('-')
  else if (byArgument) {
    if (prompt.length > (process.platform === 'win32' ? 12000 : 30000))
      throw Error('任务书太长，请拆分或精简')
    args.push(prompt)
  }
  const fd = fs.openSync(log, 'wx', 0o600)
  let output = fd
  const warn = (message: string) => {
    j.warning = [j.warning, message].filter(Boolean).join('\n')
  }
  let scope: ReturnType<typeof startAttempt> | undefined
  try {
    let cancelled = false,
      killAt = 0
    if (j.provider !== 'codex') output = fs.openSync(candidate, 'wx', 0o600)
    scope = startAttempt(exe, args, r.root, !byArgument, output, fd, warn)
    const ch = scope.child
    const code = await new Promise<number | null>((resolve, reject) => {
      const limit = c.defaults.timeoutMinutes
      const deadline = limit == null ? Infinity : Date.now() + limit * 60_000
      let timer: NodeJS.Timeout
      ch.once('error', (e) => {
        clearInterval(timer)
        reject(e)
      })
      ch.once('close', (code) => {
        clearInterval(timer)
        delete j.child
        delete j.childStamp
        resolve(code)
      })
      if (!ch.pid) return
      if (ch.stdin) {
        ch.stdin.on('error', () => {})
        ch.stdin.end(prompt)
      }
      j.child = ch.pid
      j.childStamp = stamp(ch.pid)
      put(r, j)
      timer = setInterval(() => {
        if (!ch.pid || ch.exitCode !== null || ch.signalCode !== null) return
        if (cancelled) {
          if (process.platform !== 'win32' && Date.now() > killAt)
            try {
              process.kill(-ch.pid, 'SIGKILL')
            } catch {}
          return
        }
        const now = Date.now()
        if (fs.existsSync(cancelFile(r, j.id)) || now >= deadline) {
          cancelled = true
          killAt = now + 3000
          stopTree(ch.pid)
          return
        }
        try {
          check(now)
        } catch (error) {
          console.warn('本次运行检查未完成', (error as Error).message)
        }
      }, 500)
    })
    if (fs.existsSync(cancelFile(r, j.id))) throw Error('任务已取消')
    if (cancelled) throw Error('任务超时，请检查现场')
    const result = fs.existsSync(candidate) ? text(candidate).trim() : ''
    const diagnostic = j.provider === 'agy' || code !== 0 || !result ? text(log).slice(-8000) : ''
    const denied =
      j.provider === 'agy' &&
      /permission.*headless mode|headless mode.*(?:auto-denied|denied)|soft-denied/i.test(diagnostic)
    if (denied) warn('agy 有工具权限被拒，核对报告中的实际检查和未验证项。' + log)
    if (code === 0 && result) {
      save(report(r, j.id), result + '\n')
      if (/^\s*(?:\*\*)?\[(?:BLOCKED|FAILED)\]/i.test(result))
        throw Error('执行受阻或检查失败，请查看 ' + report(r, j.id))
      return 'ok'
    }
    if (denied)
      throw Error(
        'agy 非交互模式拒绝了工具权限。当前模式 ' +
          (j.agyMode ?? 'inherit') +
          '。核对日志和当前改动后，可改用内置文件工具或更换已授权的执行平台。' +
          log,
      )
    const failure = classify(diagnostic)
    if (failure !== 'error') return failure
    throw Error('执行失败或没有报告，请检查 ' + log)
  } finally {
    fs.closeSync(fd)
    if (output !== fd) fs.closeSync(output)
    await scope?.release()
  }
}
export async function worker(r: Repo, id: string, launcher: Launcher = executable, foreground = false) {
  const f = record(r, id)
  for (let n = 0; n < 100 && !fs.existsSync(f); n++) await delay(50)
  const j = readJob(f)
  if (j.pid !== process.pid || j.status !== 'running' || process.env.AGENT_WORKFLOW_WORKER !== id)
    throw Error('任务身份不符')
  try {
    const c = config(r)
    let retries = 0
    const initial = snapshot(r)
    const outside = j.owns?.length ? snapshot(r, j.owns) : undefined
    const check = monitor(r, j, initial, () => {
      put(r, j)
      if (foreground && j.lastCheck) console.error(checkMessage(id, j.lastCheck))
    })
    if (j.parent) {
      const parent: Job = readJob(record(r, j.parent))
      if (!canReview(r, c, parent, j.role) || parent.snapshot !== initial) throw Error('复查对象已改变')
    }
    while (true) {
      if (baseline(r, j.task) !== j.baseline) throw Error('任务书、分支或基线已变化，请复核')
      if (fs.existsSync(cancelFile(r, id))) throw Error('任务已取消')
      if (j.attempts && snapshot(r) !== initial) throw Error('工作区已变化，停止重派')
      verifyReferences(r, j, c)
      const result = await attempt(r, c, j, launcher, check)
      if (result === 'ok') {
        if (j.baseline !== baseline(r, j.task)) throw Error('任务书、分支或 HEAD 已变更，请人工核对')
        verifyReferences(r, j)
        if (outside && outside !== snapshot(r, j.owns))
          throw Error('负责路径以外出现修改，保留现场，主会话须核对差异')
        j.snapshot = snapshot(r)
        if (j.readOnly && j.snapshot !== initial) throw Error('只读期间工作区出现修改，请人工核对')
        j.revision = j.baseline
        j.status = 'review'
        break
      }
      if (initial !== snapshot(r)) throw Error('工作区有变化，停止重派，请先复核')
      if (result === 'capacity' && retries < c.defaults.capacityRetries) {
        await delay(1000 * 2 ** retries++)
        continue
      }
      if (result === 'quota' && j.fallback) {
        j.provider = j.fallback
        j.fallback = null
        delete j.model
        delete j.effort
        locked(r.state, () => {
          slots(r, c, j)
          put(r, j)
        })
        retries = 0
        continue
      }
      throw Error(result + '：未完成，请检查任务日志')
    }
  } catch (e) {
    j.status = fs.existsSync(cancelFile(r, id)) ? 'cancelled' : 'failed'
    j.error = (e as Error).message
  }
  j.end = new Date().toISOString()
  put(r, j)
}
export async function inspectJob(r: Repo, id: string, silent = false) {
  const get = (): Job => readJob(record(r, id))
  let j = get()
  let lastCheck = 0
  let shown: string | undefined
  while (j.status === 'running') {
    if (!silent && j.lastCheck && j.lastCheck.at !== shown) {
      console.error(checkMessage(id, j.lastCheck))
      shown = j.lastCheck.at
    }
    if (!live(j.pid)) break
    if (Date.now() - lastCheck > 15000) {
      if (!live(j.pid, j.stamp)) break
      lastCheck = Date.now()
    }
    await delay(400)
    j = get()
  }
  j = get()
  // A worker may exit before saving its final receipt. Reconcile a recorded
  // cancellation only once the worker and platform have both stopped.
  if (j.status === 'running' && fs.existsSync(cancelFile(r, id)) && !active(j)) {
    locked(r.state, () => {
      j = get()
      if (j.status === 'running' && !active(j)) {
        j.status = 'cancelled'
        j.error = '任务已取消，进程在写入最终回执前退出，请核对工作区'
        j.end = new Date().toISOString()
        put(r, j)
      }
    })
  }
  if (j.warning) console.warn(j.warning)
  if (!['review', 'done', 'accepted', 'rejected'].includes(j.status))
    throw Error(j.error || '后台进程已中断，请核对工作区后重新派发')
  if (!silent) console.log(report(r, id) + '\n' + text(report(r, id)))
  return j
}

function verifyReferences(r: Repo, j: Job, config?: Config) {
  if (!j.readOnly && j.references) checkReferences(r, text(file(r.root, j.task)), j.references, config)
}

function assertCurrent(r: Repo, j: Job) {
  if (j.root !== r.root) throw Error('请在原任务 worktree 中执行')
  verifyReferences(r, j)
  if (!j.revision || baseline(r, j.task) !== j.revision || snapshot(r) !== j.snapshot)
    throw Error('现场、任务书或分支变化，请重新核对后退回或关闭任务')
}
export function transition(r: Repo, c: Config, action: string, id: string, args: string[]) {
  const read = (): Job => readJob(record(r, id))
  const p = c.preferences
  const asJson = action === 'done' && args.includes('--json')
  if (asJson) args = args.filter((value) => value !== '--json')
  const worker = !!process.env.AGENT_WORKFLOW_WORKER
  if (worker) throw Error('执行者不能改变任务状态')
  if (read().binding) throw Error('请用创建这条记录的旧版本处理该任务')
  if (action === 'retry') {
    const j = read()
    if (j.root !== r.root || active(j) || !['failed', 'cancelled', 'rejected', 'running'].includes(j.status))
      throw Error('请在原 worktree 续派失败、中断或退回的任务')
    if (args.length) throw Error('retry 只接收原任务编号')
    if (p.rethinkAfter && (j.rounds ?? 0) >= p.rethinkAfter)
      console.warn('返工已达配置轮数，请核对方向及任务书')
    return run(r, c, j.role, j.task, j.args ?? (j.readOnly ? ['--readonly'] : []), j)
  }
  locked(r.state, () => {
    const j = read()
    if (j.root !== r.root) throw Error('请在原任务 worktree 中执行')
    if (action === 'cancel') {
      if (j.status !== 'running' || !live(j.pid, j.stamp) || args.join(' ') !== '--confirm')
        throw Error('仅可取消活动任务，请确认后提供 --confirm')
      save(cancelFile(r, id), 'cancel')
      console.log('已请求取消，请用 status 确认退出')
      return
    }
    if (active(j)) throw Error('任务仍在运行')
    if (action === 'close') {
      if (
        !['running', 'failed', 'cancelled', 'rejected', 'review', 'done'].includes(j.status) ||
        !args.join(' ').trim()
      )
        throw Error('关闭任务需写明原因')
      j.status = 'closed'
      j.reason = args.join(' ')
    } else if (action === 'reject') {
      if (!['done', 'review'].includes(j.status) || !args.join(' ').trim())
        throw Error('仅能退回待复查或已复查任务，请附原因')
      j.status = 'rejected'
      j.reason = args.join(' ')
      j.rounds = (j.rounds ?? 0) + 1
      if (p.rethinkAfter && j.rounds >= p.rethinkAfter) console.warn('请暂停重复修改，重新选择解决方向')
    } else if (action === 'done') {
      if (j.status !== 'review' || !fs.existsSync(report(r, id)) || !text(report(r, id)).trim())
        throw Error('仅能确认有报告的待复查任务')
      assertCurrent(r, j)
      if (j.parent) {
        const parent: Job = readJob(record(r, j.parent))
        if (!canReview(r, c, parent, j.role) || parent.snapshot !== j.snapshot)
          throw Error('关联的实现任务已经变化')
        assertCurrent(r, parent)
      }
      const proof = args.join(' ').trim()
      verifyProof(j, p, proof)
      const missing = missingReviews(j, p, jobs(r))
      for (const reason of missing.values()) throw Error(reason)
      j.status = 'done'
      j.evidence = proof
    } else if (action === 'accept') {
      if (j.status !== 'done' || j.parent || j.readOnly || args.join(' ') !== '--confirm')
        throw Error('需要主会话复查通过并得到用户确认，再使用 --confirm')
      assertCurrent(r, j)
      if (missingReviews(j, p, jobs(r)).size)
        throw Error('关联的必需审查已失效，需要重新复查')
      j.status = 'accepted'
      if (p.handoffReminder) {
        save(path.join(r.state, 'handoff', hash(r.root)), String(Date.now()))
        console.log('请核对运行中任务，整理交接和新会话提示词。')
      }
    } else throw Error('未知状态操作')
    put(r, j)
    if (asJson) console.log(json({ id, status: j.status, evidence: j.evidence || null }))
    else console.log(id, j.status, '不会自动归档、合并或推送')
  })
}

export function overview(r: Repo, asJson: boolean, args: string[] = [], extra: Record<string, unknown> = {}) {
  const onlyActive = args.includes('--active')
  const i = args.indexOf('--recent')
  const n = i >= 0 ? Number(args[i + 1]) : 0
  if (i >= 0 && (!Number.isSafeInteger(n) || n < 1)) throw Error('请指定 --recent 正整数')
  let all = asJson || onlyActive || n ? jobs(r) : []
  if (onlyActive) all = all.filter(pending)
  if (n) all = all.slice(-n).reverse()
  if (!asJson && (onlyActive || n)) {
    for (const j of all)
      console.log(
        j.id,
        j.role,
        j.status === 'running' && !active(j) ? 'interrupted' : j.status,
        j.root,
        report(r, j.id),
      )
    if (!all.length) console.log('没有匹配的任务')
  }
  if (asJson)
    console.log(
      json({
        root: r.root,
        ...extra,
        total: all.length,
        redispatches: all.filter((j) => j.previous).length,
        jobs: all.map((j) => {
          const last = lastActivity(r, j)
          return {
            ...j,
            platform: j.provider,
            binding: j.binding?.change,
            status: j.status === 'running' && !active(j) ? 'interrupted' : j.status,
            report: report(r, j.id),
            elapsedSeconds: Math.round(
              ((Date.parse(j.end ?? '') || Date.now()) - Date.parse(j.start)) / 1000,
            ),
            lastActivity: new Date(last).toISOString(),
          }
        }),
      }),
    )
}
