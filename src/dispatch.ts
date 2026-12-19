import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { workerId, workerEnv } from './actor.js'
import { disjoint, inWorktree, ownership } from './ownership.js'
import { platformId } from './yaml-config.js'
import { folder, put, readJob, record, type Job } from './jobs.js'
import { executable, builtin, parameters } from './providers.js'
import { stamp } from './runtime.js'
import { baseline, checkTask, criteria } from './policy.js'
import { cli, file, hash, json, locked, text, type Repo } from './workspace.js'
import { config, roleFallback, roleReadOnly } from './config.js'
import { type Config } from './schema.js'
import { slots, canReview, verifyReferences, assertCurrent } from './admission.js'
import { command, policyDigest } from './invocation.js'
import { foreground } from './execution.js'
import { inspectJob } from './monitor.js'

type Plan = { tree: Repo; settings: Config; job: Job; previous?: Job }

function planJob(
  r: Repo,
  c: Config,
  role: string,
  task: string,
  invocation: string[],
  previous?: Job,
  allocation?: Job['allocation'],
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
      parent = readJob(record(r, args.shift() || ''))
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
  const ids = criteria(content)
  if (c.preferences.strictEvidence && !ids.length) throw Error('请填写 A 编号验收项 ' + task)
  const refs = readOnly ? [] : checkTask(r, c, content, true)
  if (parent) {
    assertCurrent(r, parent)
    if (role === 'review' && c.preferences.crossReview.includes(parent.role)) {
      if (provider === parent.provider) throw Error('请使用不同平台交叉审查')
      fallback = null
    }
  }
  if (parent && !parent.criteria?.length) throw Error('关联复查需要原任务包含 A 编号')
  if (
    (requireReview ||
      (!readOnly &&
        (c.preferences.crossReview.includes(role) || c.preferences.independentReview.includes(role)))) &&
    !ids.length
  )
    throw Error('请填写 A 编号验收项')
  const job: Job = {
    recordVersion: 1,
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
    job.policyDigest = policyDigest(c, job)
    executable(provider, r.state)
    parameters(provider, r.state, readOnly, job.model, job.effort)
  }
  return { tree: r, settings: c, job, previous }
}

function preview({ tree, job, settings }: Plan, group: boolean, wait: boolean) {
  return {
    ...(group ? { task: job.task } : {}),
    ...(group && !job.readOnly ? { root: job.root, owns: job.owns } : {}),
    platform: job.provider,
    provider: job.provider,
    ...(wait || group ? { wait: true } : {}),
    ...(job.requireReview ? { requireReview: true } : {}),
    fallback: job.fallback,
    command: command(tree, settings, job, '<report>', (p, state) =>
      builtin(p) ? [builtin(p)!.commands[0]] : executable(p, state),
    ),
  }
}

export function run(r: Repo, c: Config, role: string, task: string, flags: string[], previous?: Job) {
  if (workerId()) throw Error('禁止递归派发')
  if (!Object.hasOwn(c.roles, role) || !task)
    throw Error(
      '用法：run <角色> <项目内任务书路径> [--host ID] [--platform ID] [--model ID] [--readonly] [--dry-run]',
    )
  const tasks = [task]
  const args = [...flags]
  while (args.length && !args[0].startsWith('-')) tasks.push(args.shift()!)
  const group = tasks.length > 1
  const dry = args.includes('--dry-run')
  const wait = args.includes('--wait')
  const writeGroup = group && !args.includes('--readonly') && !roleReadOnly(role, c.roles[role])
  if (group && (args.includes('--for') || previous)) throw Error('关联复查与重派按原编号单独执行')
  const targets = tasks.map((item) => (writeGroup ? inWorktree(r, item) : { tree: r, task: item }))
  if (writeGroup && new Set(targets.map((item) => item.tree.root)).size !== tasks.length)
    throw Error('仅独立只读任务可在同一工作树同时派发。写入请用不同工作树或串行。')
  if (!writeGroup && new Set(tasks.map((t) => file(r.root, t))).size !== tasks.length)
    throw Error('任务书路径重复')

  const allocation = writeGroup
    ? { mode: 'group' as const, batch: randomUUID(), size: tasks.length }
    : undefined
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
      const {
        tree,
        job: { task },
      } = plan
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
    if (job.parent && !canReview(r, c, readJob(record(r, job.parent)), job.role))
      throw Error('复查对象状态已变化')
    if (previous && readJob(record(r, previous.id)).status !== previous.status)
      throw Error('原任务状态已变化')
    slots(r, c, job)
    verifyReferences(r, job, c)
    if (baseline(r, job.task) !== job.baseline) throw Error('任务书、分支或基线已变化，请复核')
    job.start = new Date().toISOString()
    fs.mkdirSync(folder(r), { recursive: true, mode: 0o700 })
    // Some agent shells clean up descendant processes as soon as the tool call ends.
    // In --wait mode this CLI process owns the job and uses the same worker and report checks.
    job.pid = waitForReport ? process.pid : spawnWorker(r, id)
    job.stamp = stamp(job.pid)
    put(r, job)
    if (previous) put(r, { ...previous, status: 'superseded' })
  })
  console.log(id)
  if (waitForReport) return foreground(r, id)
  return id
}

function spawnWorker(r: Repo, id: string) {
  const boot = fs.openSync(path.join(folder(r), id + '.startup.log'), 'wx', 0o600)
  try {
    const child = spawn(process.execPath, [cli, '_worker', id], {
      cwd: r.root,
      detached: true,
      windowsHide: true,
      stdio: ['ignore', 'ignore', boot],
      env: workerEnv(id),
    })
    if (!child.pid) throw Error('无法启动后台任务')
    child.unref()
    return child.pid
  } finally {
    fs.closeSync(boot)
  }
}
