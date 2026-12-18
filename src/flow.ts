import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { type Repo, type Config, parse, git, json, save, text, file, hash } from './core.js'
import { type Job, run, record, put, report, inspectJob, assertCurrent, active, jobs } from './dispatch.js'
import {
  native,
  decision,
  submit,
  writePlan,
  propose,
  options,
  ref,
  readPlan,
  createChange,
  valid,
  type Plan,
} from './native.js'
import { target, candidate, evidence, taskBody } from './evidence.js'
import { lookup, completeFlow } from './experience.js'
import { snapshot, live } from './runtime.js'
import type { Artifacts } from './native.js'
import { adapter, detected, executable } from './providers.js'

type Claim = {
  commandArgs?: string[]
  task: any
  template: any
  job: string
  previous?: string
  submitted?: boolean
  result?: any
}
type Change = {
  models?: Record<string, string>
  name: string
  owner: string
  plan: Plan
  history: Claim[]
  decisions: { choice: string; summary: string; time: string }[]
  phase: string
  status: string
  localGit: boolean
  acceptOnPass?: string
  discovery?: unknown
  artifacts?: Artifacts
  artifactRoot?: string
  changed?: string
  fingerprint?: string
  edit?: boolean
  notes?: string
  proposal?: any
  shapeSession: string
}
function validateRoles(plan: Plan, c: Config) {
  for (const child of plan.children ?? []) {
    if (child.role && (!Object.hasOwn(c.roles, child.role) || c.roles[child.role].readOnly))
      throw Error('子任务需要可写的实现角色 ' + child.role)
  }
}
function fingerprintOf(r: Repo) {
  let head: string
  try {
    head = git(r.root, 'rev-parse', '--verify', 'HEAD')
  } catch {
    head = 'unborn'
  }
  return hash(json([head, git(r.root, 'branch', '--show-current'), snapshot(r)]))
}
function changes(r: Repo, name: string, root = 'docs') {
  const names = git(r.root, 'ls-files', '--modified', '--deleted', '--others', '--exclude-standard', '-z')
    .split('\0')
    .filter(
      (n) =>
        n &&
        !n.startsWith((root === '.' ? '' : root + '/') + 'comet/changes/' + name + '/') &&
        !n.startsWith('.comet/runtime/') &&
        n !== '.comet/current-change.json',
    )
  const init: string[] = names.filter((n) => n === '.gitignore' || n === '.comet/config.yaml')
  const other = names.filter((n) => !init.includes(n))
  const staged = git(r.root, 'diff', '--cached', '--name-only', '-z').split('\0').filter(Boolean)
  return { init, other, staged }
}
const dir = (r: Repo, name: string) => path.join(r.state, 'flows', name)
const manifest = (r: Repo, name: string) => path.join(dir(r, name), 'flow.json')
export function listFlows(r: Repo): Change[] {
  const base = path.join(r.state, 'flows')
  return fs.existsSync(base)
    ? fs
        .readdirSync(base)
        .filter((n) => valid(n) && fs.existsSync(manifest(r, n)))
        .map((n) => parse(manifest(r, n)))
    : []
}
function summary(r: Repo, x: Change) {
  const pending = x.history.filter((a) => !a.submitted)
  const jobs = x.history.map((a) => ({
    id: a.job,
    action: a.task.actionId,
    step: a.task.role,
    child: a.task.child,
    workspace: a.task.projectRoot,
    status: a.submitted
      ? 'submitted'
      : fs.existsSync(record(r, a.job))
        ? parse(record(r, a.job)).status
        : 'claimed',
    report: report(r, a.job),
    context: fs.existsSync(record(r, a.job)) ? parse(record(r, a.job)).context : undefined,
  }))
  return {
    models: x.models,
    name: x.name,
    owner: x.owner,
    phase: x.phase,
    status: x.status,
    changed: x.changed,
    decisions: x.decisions,
    tasks: jobs.length,
    rework: jobs.filter(
      (a, i) => a.step === 'build' && jobs.slice(0, i).some((b) => b.step === 'build' && a.child === b.child),
    ).length,
    jobs,
    pending: x.status === 'cancelled' ? [] : pending.map((a) => a.job),
    next: ['cancelled', 'completed'].includes(x.status)
      ? x.status
      : x.edit
        ? 'flow revise ' + x.name + ' <plan>'
        : x.status === 'await-user'
          ? 'flow status ' + x.name
          : 'flow resume ' + x.name,
  }
}
export function overview(r: Repo, asJson: boolean, args: string[] = []) {
  const onlyActive = args.includes('--active')
  const i = args.indexOf('--recent')
  const n = i >= 0 ? Number(args[i + 1]) : 0
  if (i >= 0 && (!Number.isSafeInteger(n) || n < 1)) throw Error('请指定 --recent 正整数')
  let selected = listFlows(r)
  if (onlyActive) selected = selected.filter((x) => !['completed', 'cancelled'].includes(x.status))
  if (n) selected = selected.sort((a, b) => (b.changed ?? '').localeCompare(a.changed ?? '')).slice(0, n)
  const flows = selected.map((x) => summary(r, x))
  const pending = new Set(flows.flatMap((f) => f.pending))
  let all = asJson || onlyActive || n ? jobs(r) : []
  if (onlyActive)
    all = all.filter((j) =>
      j.binding
        ? pending.has(j.id)
        : !['accepted', 'superseded', 'closed'].includes(j.status) && !(j.status === 'done' && j.readOnly),
    )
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
    if (!all.length && !flows.length) console.log('没有匹配的任务')
  }
  if (asJson)
    console.log(
      json({
        root: r.root,
        flows,
        total: all.length,
        redispatches: all.filter((j) => j.previous).length,
        jobs: all.map((j) => {
          const last = Math.max(
            ...[
              record(r, j.id),
              report(r, j.id),
              path.join(r.state, 'runs', j.id + '.' + j.attempts + '.log'),
            ].map((f) => fs.statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? 0),
          )
          return {
            ...j,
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
  else
    for (const f of flows.filter((f) => n || !['completed', 'cancelled'].includes(f.status)))
      console.log(
        '正式任务',
        f.name,
        f.phase,
        f.status,
        '派发',
        f.tasks,
        '返工',
        f.rework,
        f.owner,
        '下一步 agent-workflow ' + f.next,
      )
}

export async function flow(r: Repo, c: Config, args: string[]) {
  const [op, name, ...tail] = args
  if (!valid(name)) throw Error('flow start|status|decide|run|resume|retry|revise <英文小写短名> ...')
  if (process.env.AGENT_WORKFLOW_WORKER && op !== 'status') throw Error('执行者不能推进主流程')
  const base = dir(r, name),
    state = manifest(r, name),
    lock = path.join(base, 'controller.pid')
  fs.mkdirSync(base, { recursive: true })
  if (op !== 'status') {
    if (fs.existsSync(lock) && !live(Number(text(lock)))) fs.unlinkSync(lock)
    try {
      fs.writeFileSync(lock, String(process.pid), { flag: 'wx' })
    } catch {
      throw Error('已有主流程在执行，用 flow status 查看')
    }
  }
  try {
    let x: Change
    const flush = () => {
      x.changed = new Date().toISOString()
      save(state, json(x))
    }
    const view = () => native(r, 'status', name, '--details')
    const update = async (s: any) => {
      const wasCompleted = x.status === 'completed'
      x.phase = s.phase ?? x.phase
      x.status =
        s.run?.status === 'completed'
          ? 'completed'
          : s.continuation?.requiresUserDecision
            ? 'await-user'
            : (s.status ?? s.run?.status ?? x.status)
      if (x.status === 'await-user' && !x.fingerprint) x.fingerprint = fingerprintOf(r)
      flush()
      if (!wasCompleted && x.status === 'completed')
        await completeFlow(r, c, x.name, s.details?.state ?? s.state, x.decisions.at(-1)?.choice)
    }
    const print = (s: any, context?: Awaited<ReturnType<typeof lookup>>) => {
      const info = summary(r, x)
      const choices = options(s)
      const last = x.history.filter((h) => h.submitted && h.task.role === 'verify').at(-1)
      console.log(
        json({
          ...info,
          context,
          phase: s.phase ?? x.phase,
          verdict: s.verificationResult,
          discovery: x.discovery,
          acceptOnPass: x.acceptOnPass,
          editReview:
            x.status === 'await-user' &&
            choices.some((o: any) => o.name === 'accept-result') &&
            x.fingerprint &&
            x.fingerprint !== fingerprintOf(r)
              ? 'agent-workflow guide edit-review'
              : undefined,
          plan: x.plan,
          localGitScope: x.plan.children
            ? {
                ...changes(r, name, x.artifactRoot),
                actions: ['commit listed init files', 'commit isolated worktrees', 'local integration'],
              }
            : undefined,
          choices: choices.map((a) => a.name),
          reference: choices.length ? ref(s, x.plan) : undefined,
          review: last ? (last.result.output.response?.result ?? last.result.output.evidence) : undefined,
          notes: x.notes,
          record: state,
        }),
      )
    }
    if (op === 'start') {
      if (fs.existsSync(state)) throw Error('同名流程已存在，请先查看 flow status')
      if (!tail[0]) throw Error('flow start <短名> <计划文件> [--build-model ID] [--review-model ID]')
      const plan = readPlan(path.resolve(tail[0]))
      validateRoles(plan, c)
      const models: Record<string, string> = {}
      for (let i = 1; i < tail.length; i += 2) {
        const flag = tail[i],
          v = tail[i + 1]
        if (flag === '--task' && v?.trim()) {
          plan.originalRequest = v
          continue
        }
        if (!['--build-model', '--review-model'].includes(flag) || !v || v.startsWith('-'))
          throw Error('请指定 --build-model ID 或 --review-model ID')
        models[flag === '--build-model' ? 'build' : 'verify'] = v
      }
      if (listFlows(r).some((y) => y.owner === r.root && !['completed', 'cancelled'].includes(y.status)))
        throw Error('此工作树有未完成的正式任务，请先接手或使用另一工作树')
      plan.originalRequest ??= plan.summary
      if (plan.children) {
        git(r.root, 'rev-parse', '--verify', 'HEAD')
        const exclude = path.join(r.shared, 'info', 'exclude')
        const rules = fs.existsSync(exclude) ? text(exclude) : ''
        if (!rules.split(/\r?\n/).includes('/.worktrees/')) save(exclude, rules + '\n/.worktrees/\n')
      }
      const requestedCapability = plan.capability
      const { discovery, artifacts, artifactRoot } = await createChange(r, name, plan)
      x = {
        owner: r.root,
        discovery,
        artifacts,
        artifactRoot,
        name,
        models,
        plan,
        phase: 'shape',
        status: 'preparing',
        history: [],
        decisions: [],
        localGit: false,
        shapeSession: randomUUID(),
      }
      flush()
      if (requestedCapability && requestedCapability !== plan.capability)
        throw Error('请先核对 Comet 建议的功能 ' + plan.capability)
    } else {
      if (!fs.existsSync(state)) throw Error('找不到此工作流记录，请用 status 核对名称')
      x = parse(state)
      if (x.owner !== r.root) throw Error('请在原工作树继续 ' + x.owner)
    }
    if (op === 'diagnose' || op === 'repair') {
      if (op === 'repair' && tail[0] !== '--confirm')
        throw Error('请先运行 flow diagnose，确认需要修复后加 --confirm')
      return console.log(
        json(await native(r, 'doctor', name, ...(op === 'repair' ? ['--repair', '--confirmed'] : []))),
      )
    }
    if (x.status === 'cancelled') return print({ phase: x.phase })
    if (op === 'status') return print(await view())
    if (op === 'cancel') {
      if (!tail[0] || tail[1] !== '--confirm') throw Error('flow cancel <名称> <原因> --confirm')
      const pending = x.history.filter((a) => !a.submitted && fs.existsSync(record(r, a.job)))
      if (pending.some((a) => active(parse(record(r, a.job)))))
        throw Error('请先用 cancel <编号> --confirm 停止运行中的派发')
      const result = await native(r, 'cancel', name, '--reason', tail[0])
      for (const a of pending) put(r, { ...parse(record(r, a.job)), status: 'closed', reason: tail[0] })
      x.status = 'cancelled'
      x.decisions.push({ choice: 'cancel', summary: tail[0], time: new Date().toISOString() })
      flush()
      return console.log(json({ ...summary(r, x), native: result }))
    }
    if (op === 'revise') {
      if (!x.edit && x.status !== 'preparing') throw Error('请先决定 revise-requirements')
      const revised = readPlan(path.resolve(tail[0] ?? ''))
      if (x.plan.capability && revised.capability && revised.capability !== x.plan.capability)
        throw Error('更改所属功能请另开变更')
      x.plan = {
        ...revised,
        brief: revised.brief ?? x.plan.brief,
        capability: x.plan.capability ?? revised.capability ?? 'workflow',
        originalRequest: x.plan.originalRequest ?? revised.originalRequest ?? x.plan.summary,
      }
      validateRoles(x.plan, c)
      if (x.edit) {
        const before = await view()
        if (ref(before, x.proposal.plan) !== x.proposal.reference) throw Error('阶段已变化，请重新核对')
        await writePlan(r, name, x.plan, x.artifacts)
        await decision(r, name, before, 'revise-requirements', x.notes!)
        x.edit = false
        x.proposal = undefined
        x.fingerprint = undefined
        const after = await view()
        await update(after)
        if (after.continuation?.requiresUserDecision) return print(after)
      }
      x.shapeSession = randomUUID()
      x.status = 'preparing'
      flush()
    }
    if (x.status === 'preparing') {
      const response = await propose(r, name, base, x.plan, x.shapeSession, x.artifacts)
      x.edit = false
      x.fingerprint = undefined
      const s = response.details ?? (await view())
      await update(s)
      return print(
        s,
        await lookup(r.root, c, { task: x.plan.summary, phase: 'shape', operation: 'plan' }, x.name),
      )
    }
    if (op === 'decide') {
      const [choice, reference, reason, ...flags] = tail
      const s = await view()
      if (!s.continuation?.requiresUserDecision || !options(s).length || reference !== ref(s, x.plan))
        throw Error('决定已过期或阶段不匹配，请重新查看 flow status')
      if (!reason?.trim() || reason.startsWith('--') || !options(s).some((o) => o.name === choice))
        throw Error('请提供当前选项及用户决定摘要')
      const delegate = flags.indexOf('--accept-on-pass')
      let consent: string | undefined
      if (delegate >= 0) {
        consent = flags.splice(delegate, 2)[1]?.trim()
        if (
          !consent ||
          consent.startsWith('--') ||
          ![
            'confirm-shape',
            'single-session',
            'multi-session',
            'revise-implementation',
            'retry-verifier',
          ].includes(choice)
        )
          throw Error('请在确认本轮方案或返工时提供 --accept-on-pass 和本轮用户授权摘要')
      }
      if (flags.some((f) => !['--local-git', '--pause', '--once'].includes(f))) throw Error('未知决定选项')
      if (choice === 'multi-session' && !flags.includes('--local-git'))
        throw Error('多工作树需要授权本地提交与集成，确认后使用 --local-git')
      if (
        choice === 'accept-result' &&
        x.localGit &&
        Object.values(changes(r, name, x.artifactRoot)).some((a) => a.length)
      )
        throw Error('目标工作树存在本次需求以外的修改，请先核对')
      // The host follows Comet edit-review.md to assess semantic impact before deciding.
      if (
        [
          'confirm-shape',
          'single-session',
          'multi-session',
          'revise-implementation',
          'retry-verifier',
        ].includes(choice)
      ) {
        const installed = detected(r.state)
        const route = (role: string) => c.roles[role]?.primary ?? c.defaults.primary
        const parallel = choice === 'multi-session' || x.localGit
        const builders = new Set([
          'build',
          ...(parallel ? (x.plan.children ?? []).map((k) => k.role ?? 'build') : []),
        ])
        for (const role of [...builders, 'review', ...(parallel ? ['final'] : [])]) {
          const writing = builders.has(role)
          const provider = route(role)
          if (!c.roles[role] || !installed.includes(provider))
            throw Error('角色或执行器不可用 ' + role + ' ' + provider)
          if (
            !writing &&
            [...builders].some(
              (b) =>
                (role === 'final' ? b === 'build' : true) &&
                c.preferences.crossReview.includes(b) &&
                route(b) === provider,
            )
          )
            throw Error('项目要求跨通道审查，请先配置 ' + role)
          if (provider === 'generic') {
            const spec = adapter(r.state)
            if (!writing && !spec.readOnlyArgs) throw Error('本机执行器缺少只读参数')
            if (
              (x.models?.[writing ? 'build' : 'verify'] ||
                c.roles[role].model ||
                c.providers.generic.model) &&
              !spec.modelArgs?.some((v) => v.includes('{value}'))
            )
              throw Error('执行器未声明 modelArgs')
          }
        }
      }
      if (choice === 'multi-session') {
        const { init, other, staged } = changes(r, name, x.artifactRoot)
        if (staged.length || other.length)
          throw Error('多工作树需要先处理这些改动 ' + [...other, ...staged].join(', '))
        if (init.length) {
          if (x.fingerprint !== fingerprintOf(r))
            throw Error('现场有变化，请先自行核对并提交配置与忽略规则，再继续')
          git(r.root, 'add', '--', ...init)
          git(
            r.root,
            'commit',
            '--only',
            '-m',
            'workflow: initialize Comet project configuration',
            '--',
            ...init,
          )
        }
      }
      if (choice === 'revise-requirements') {
        x.proposal = { reference, plan: x.plan }
      } else await decision(r, name, s, choice, reason)
      x.acceptOnPass = consent
      if (choice === 'multi-session') x.localGit = true
      if (choice === 'revise-requirements') x.edit = true
      x.decisions.push({ choice, summary: reason, time: new Date().toISOString() })
      x.notes = reason
      x.fingerprint = undefined
      const after = await view()
      await update(after)
      if (x.edit || flags.includes('--pause') || x.status === 'completed') return print(after)
    } else if (!['run', 'resume', 'retry'].includes(op))
      throw Error('请使用 flow start、status、decide、run、resume、retry 或 revise')
    if (x.edit) throw Error('请用 flow revise 提交更新后的需求文件')
    if (op === 'retry') {
      const old = x.history.find((a) => !a.submitted && a.job === tail[0])
      if (!old || !tail[1]) throw Error('flow retry <流程> <任务编号> <已核对的问题>')
      const f = record(r, old.job)
      if (fs.existsSync(f)) {
        const prev: Job = parse(f)
        if (active(prev)) throw Error('原任务仍在执行')
        put(r, { ...prev, status: 'superseded' })
      }
      old.previous = old.job
      old.job = randomUUID()
      old.result = undefined
      x.notes = tail[1]
      flush()
    }

    const once = tail.includes('--once')
    const roleFor = (t: any) =>
      t.role === 'build'
        ? (x.plan.children?.find((k) => k.name === t.child)?.role ?? 'build')
        : t.scope === 'parent'
          ? 'final'
          : 'review'
    function launch(a: Claim) {
      const t = a.task,
        dst = target(r, t),
        role = roleFor(t)
      if (t.role !== 'build' && t.role !== 'verify') throw Error('未支持的 Native 角色 ' + t.role)
      const last = x.history.filter((b) => b.submitted && b.task.child === t.child).at(-1)
      const prior = [
        x.decisions
          .filter((d) => d.choice.startsWith('revise-'))
          .map((d) => d.choice + ' ' + d.summary)
          .join('\n'),
        x.notes,
        last ? text(report(r, last.job)) : '',
        a.previous && fs.existsSync(report(r, a.previous)) ? text(report(r, a.previous)) : '',
      ]
        .filter(Boolean)
        .join('\n')
      const body = taskBody(x.plan, t, prior, a.template)
      const flags = t.readOnly || t.role === 'verify' ? ['--readonly'] : []
      if (
        t.role === 'verify' &&
        last &&
        (c.preferences.crossReview.includes('build') ||
          c.preferences.crossReview.includes(parse(record(r, last.job)).role))
      ) {
        const p = c.roles[role].primary ?? c.defaults.primary
        if (p === parse(record(r, last.job)).provider)
          throw Error('项目要求跨通道复审，请为审查角色选择其他通道')
        flags.push('--provider', p)
      }
      const model = x.models?.[t.role]
      if (model) flags.push('--model', model)
      run(dst, c, role, 'flow/' + name + '/' + t.actionId, flags, undefined, {
        change: name,
        owner: r.root,
        query: [x.plan.summary, x.plan.children?.find((item) => item.name === t.child)?.task]
          .filter(Boolean)
          .join(' '),
        phase: t.role,
        body,
        action: t.actionId,
        session: a.job,
      })
    }
    let previous = ''
    let nextView: any
    while (true) {
      const s = nextView ?? (await view())
      nextView = undefined
      await update(s)
      if (
        x.acceptOnPass &&
        x.localGit &&
        s.verificationResult === 'pass' &&
        options(s).some((v: any) => v.name === 'accept-result')
      ) {
        // Supervisor uses the parent proposal, never a child receipt, to bind acceptance.
        if (Object.values(changes(r, name, x.artifactRoot)).some((a) => a.length)) return print(s)
        await decision(r, name, s, 'accept-result', x.acceptOnPass)
        x.decisions.push({ choice: 'accept-result', summary: x.acceptOnPass, time: new Date().toISOString() })
        x.acceptOnPass = undefined
        const after = await view()
        await update(after)
        return print(after)
      }
      if (x.status === 'completed' || s.continuation?.requiresUserDecision) return print(s)
      const pending = x.history.filter((a) => !a.submitted)
      if (pending.length) {
        for (const a of pending) if (!fs.existsSync(record(r, a.job))) launch(a)
        if (once && pending.some((a) => parse(record(r, a.job)).status === 'running')) return print(s)
        for (const a of pending) {
          const f = record(r, a.job),
            dst = target(r, a.task)
          const current = s.run.actions.find((v: any) => v.id === a.task.actionId)
          if (current?.status === 'succeeded' && a.result) {
            a.submitted = true
            put(r, { ...parse(f), status: 'done' })
            flush()
            continue
          }
          try {
            const j = await inspectJob(r, a.job, true)
            if (!a.result) {
              assertCurrent(dst, j)
              const reply = evidence(text(report(r, a.job)), a.task, a.template)
              if (reply.output.candidateCommit && a.task.role === 'build' && dst.root === r.root)
                throw Error('不能在主工作树自动提交')
              candidate(dst, a.task, reply, x.localGit, r, x.artifactRoot)
              a.result = reply
              flush()
            }
            const ack = await submit(r, name, base, a.task, a.result, x.acceptOnPass, a.commandArgs)
            nextView = ack.details
            if (
              x.acceptOnPass &&
              a.task.role === 'verify' &&
              !a.task.scope &&
              a.result.output.response?.result?.verdict === 'pass'
            ) {
              x.decisions.push({
                choice: 'accept-on-pass',
                summary: x.acceptOnPass,
                time: new Date().toISOString(),
              })
              x.acceptOnPass = undefined
            }
            a.submitted = true
            put(r, { ...j, status: 'done' })
            flush()
          } catch (e) {
            throw Error(
              a.job +
                ' ' +
                (e as Error).message +
                '。核对现场和报告 ' +
                report(r, a.job) +
                ' 后可用 flow retry ' +
                name +
                ' ' +
                a.job +
                ' <原因>',
            )
          }
        }
        continue
      }
      const todo = (s.pendingActions ?? []).filter((a: any) => a.type === 'handoff')
      if (!todo.length) {
        const fingerprint = hash(json([s.phase, s.run?.revision, s.run?.actions]))
        if (fingerprint === previous) throw Error('当前阶段没有可执行的动作，请核对 flow status')
        previous = fingerprint
        await native(r, 'next', name)
        continue
      }
      const roots = new Set<string>()
      for (const action of todo) {
        const session = randomUUID()
        const role = roleFor({
          role:
            action.stepId.includes('builder') || action.stepId.endsWith('integration-repair')
              ? 'build'
              : 'verify',
          child: action.input?.activation?.child,
          scope: action.stepId.includes('parent') ? 'parent' : '',
        })
        if (!c.roles[role]) throw Error('缺少角色 ' + role)
        const provider = c.roles[role].primary ?? c.defaults.primary
        executable(provider, r.state)
        const limit = c.providers[provider].limit
        if (limit && jobs(r).filter((j) => j.provider === provider && active(j)).length >= limit) {
          if (roots.size) break
          throw Error('达到本机自定义并发上限，请稍后继续')
        }
        const claim = await native(r, 'next', name, '--session', session, '--action', action.id)
        const t = claim.task
        if (!t || t.session !== session || t.actionId !== action.id)
          throw Error('任务认领已变化，请核对 Native 状态')
        const a: Claim = {
          task: t,
          template: claim.resultTemplate,
          job: session,
          commandArgs: claim.next?.commandArgs,
        }
        x.history.push(a)
        flush()
        const root = target(r, t).root
        if (roots.has(root)) throw Error('本轮任务需要独立工作树')
        roots.add(root)
        launch(a)
        if (!t.child) break
      }
      if (once) return print(await view())
    }
  } finally {
    if (op !== 'status') fs.rmSync(lock, { force: true })
  }
}
