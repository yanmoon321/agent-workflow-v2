import { pathToFileURL } from 'node:url'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
const cli = process.env.AW_CLI ?? path.resolve(import.meta.dirname, '../dist/cli.js')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-v2-'))
const kind = process.argv[2] ?? 'redo'
const name = 'test-' + kind
const bin = path.join(import.meta.dirname, 'adapter.mjs')
const tax = kind === 'team-redo'
const team = kind === 'team' || tax
const timeline = kind === 'timeline'
const delegated = kind === 'delegated'
const multi = kind === 'multi' || team || delegated
const f = (n) => path.resolve(root, n)
const home = f('env')
fs.mkdirSync(home)
const project = f('项目 demo')
fs.mkdirSync(project)
const env = {
  ...process.env,
  HOME: home,
  USERPROFILE: home,
  APPDATA: home,
  LOCALAPPDATA: home,
  XDG_CONFIG_HOME: home,
  XDG_CACHE_HOME: home,
  GIT_CONFIG_GLOBAL: f('gitconfig'),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_COUNT: '0',
  COMET_TELEMETRY_DISABLED: '1',
  COMET_DAEMON: 'off',
  DO_NOT_TRACK: '1',
  GIT_TERMINAL_PROMPT: '0',
}
if (timeline)
  env.NODE_OPTIONS = '--import=' + pathToFileURL(path.join(import.meta.dirname, 'time-shift.mjs')).href
for (const k of Object.keys(env))
  if (k.toLowerCase() === 'path')
    env[k] = [
      ...(process.env.AW_BIN ? [process.env.AW_BIN] : []),
      path.dirname(cli),
      path.dirname(process.execPath),
      ...env[k]
        .split(path.delimiter)
        .filter(
          (x) =>
            !['codex', 'agy', 'comet'].some((n) =>
              ['', '.cmd', '.exe'].some((e) => fs.existsSync(path.join(x, n + e))),
            ),
        ),
    ].join(path.delimiter)
function call(program, args, fail = false, cwd = project) {
  const out = spawnSync(program, args, { cwd, env, encoding: 'utf8', timeout: 420000, windowsHide: true })
  if (fail) {
    assert.notEqual(out.status, 0)
    return out.stderr
  }
  if (out.status !== 0)
    throw Error(args.slice(1).join(' ') + '\n' + out.stderr + '\n' + out.stdout + '\n' + (out.error ?? ''))
  return out.stdout.trim()
}
const git = (...a) => call('git', a)
const aw = (...a) => call(process.execPath, [cli, ...a])
const json = (...a) => JSON.parse(aw(...a))
const flow = (op, ...a) => {
  let v = json('flow', op, name, ...a)
  console.log(op, v.phase, v.status, v.choices, v.tasks, v.rework, v.verdict)
  return v
}
const write = (n, o) => fs.writeFileSync(f(n), JSON.stringify(o))
console.log('ROOT', root)
git('init', '-b', 'main')
git('config', 'user.name', 'Fixture')
git('config', 'user.email', 'test@example.invalid')
git('config', 'commit.gpgsign', 'false')
aw('init')
write('adapter.json', {
  executable: process.execPath,
  args: [bin],
  readOnlyArgs: ['--readonly'],
  modelArgs: ['--model', '{value}'],
  effortArgs: ['--effort', '{value}'],
})
aw('config', 'executor', f('adapter.json'))
let cfg = json('config', 'show', '--json')
assert.equal(cfg.defaults.primary, 'generic')
assert.equal(cfg.roles.length, 4)
if (process.env.AW_BIN) console.log(aw('doctor'))
assert.match(aw('template', 'TASK'), /A1/)
assert(!fs.existsSync(path.join(project, '.agent-workflow/templates')))
assert(!fs.existsSync(path.join(project, '.agent-workflow/roles')))
if (team) {
  aw('config', 'role', 'api', 'supply invoice amount')
  aw('config', 'role', 'rates', 'supply tax rates')
  for (const [role, model] of Object.entries({
    api: 'left',
    rates: 'right',
    review: 'audit',
    final: 'final',
    build: 'merge',
  }))
    aw('config', 'set', 'roles.' + role + '.model', 'sim-' + model)
}
if (kind === 'request') {
  aw('comet', 'native', 'init', '--root', 'specifications', '--language', 'zh-CN', '--json')
  aw('config', 'set', 'native.archive_confirmation', 'required')
  assert.equal(json('config', 'show', '--json').comet.native.artifact_root, 'specifications')
  assert.equal(json('guide', '--json').language, 'zh-CN')
}
const auto = process.env.AW_AUTO === '1' || kind === 'automatic'
if (!['light', 'plugins', 'request', 'cancel'].includes(kind) && !auto) {
  aw('config', 'set', 'native.archive_confirmation', 'required')
  assert.equal(json('config', 'show', '--json').comet.native.archive_confirmation, 'required')
}
if (auto) assert.equal(cfg.comet.native.archive_confirmation, 'automatic')
if (auto) assert.equal(cfg.comet.native.language, 'en')
git('add', '.')
git('commit', '-m', 'fixture')
if (timeline || kind === 'plugins') {
  aw(
    'memory',
    'remember',
    '--scope',
    'project',
    '--text',
    'When working on glacier sync, use the WILLOWCHECK naming convention for all summaries.',
    '--json',
  )
  aw(
    'knowledge',
    'remember',
    '--title',
    'glacier sync protocol',
    '--text',
    'glacier sync uses the FROSTMARK format for client records. Check the records with the local parser.',
    '--type',
    'fact',
    '--json',
  )
}
if (kind === 'evolution') {
  const run = (op, n, ...args) => json('flow', op, n, ...args)
  const read = (n) => fs.readFileSync(path.join(project, 'docs/comet/specs', n, 'spec.md'), 'utf8')
  for (const n of ['login', 'orders', 'login-more']) {
    const original =
      n === 'login'
        ? '请实现 login，保留手机入口'
        : n === 'orders'
          ? '新增 orders 的查询能力'
          : '为 login 扩展邮箱入口'
    const data = {
      summary: 'deliver ' + n,
      acceptance:
        n === 'login'
          ? ['first login', 'keep mobile']
          : n === 'orders'
            ? ['list orders']
            : ['email login', 'add signup'],
      ...(n === 'login-more'
        ? {
            capability: 'login',
            operations: [
              { id: 'login.a1', operation: 'modify', body: 'email login' },
              { id: 'login.signup', operation: 'add', body: 'add signup' },
            ],
          }
        : {}),
    }
    write('plan.json', data)
    let s = run('start', n, f('plan.json'), '--task', original)
    assert.equal(s.plan.originalRequest, original)
    assert.equal(s.plan.capability, n === 'login-more' ? 'login' : n)
    const once = n === 'orders'
    s = run(
      'decide',
      n,
      'confirm-shape',
      s.reference,
      'plan approved',
      ...(once ? ['--accept-on-pass', 'finish this order change on pass'] : []),
      '--once',
    )
    s = run('resume', n)
    console.log('verify', n, s.status, s.verdict, s.review?.requestReview)
    assert.equal(s.review?.requestReview?.result, 'aligned')
    assert.match(s.review.requestReview.reason, new RegExp(original))
    if (!once) {
      assert(s.choices.includes('accept-result'))
      if (n === 'login') {
        fs.writeFileSync(path.join(project, 'typo.md'), 'corrected docs')
        s = run('status', n)
        assert.equal(s.editReview, 'agent-workflow guide edit-review')
      }
      s = run('decide', n, 'accept-result', s.reference, 'reviewed and accepted')
    }
    assert.equal(s.status, 'completed')
    assert.match(read('login'), /keep mobile/)
    if (n === 'login-more') {
      assert.doesNotMatch(read('login'), /first login/)
      assert.match(read('login'), /email login/)
      assert.match(read('login'), /add signup/)
    } else assert.match(read('login'), /first login/)
    if (n !== 'login') assert.match(read('orders'), /list orders/)
    assert.equal(fs.readFileSync(path.join(project, n + '.txt'), 'utf8'), 'READY\n')
    console.log('archived', n)
  }
  assert.equal(json('status', '--active', '--json').flows.length, 0)
} else if (kind === 'plugins') {
  assert.equal(aw('--version'), '2.2.0')
  const guides = json('guide', '--json')
  for (const [topic, src] of Object.entries(guides.topics)) {
    assert.equal(aw('guide', topic), fs.readFileSync(src, 'utf8').trim())
  }
  console.log('guides matched', Object.keys(guides.topics).length)
  assert.match(aw('comet', '--version'), /0\.5\.9/)
  const subject = 'glacier sync protocol client records'
  const manual = json('context', subject, '--json')
  assert.match(manual.advice, /FROSTMARK/)
  assert.match(manual.advice, /WILLOWCHECK/)
  console.log('official CLI, context', manual.info.sources)
  const capture = () => {
    const storage = f('env/.comet/plugins/storage')
    return fs
      .readdirSync(storage)
      .filter((n) => n.startsWith('comet.agent-learning-project-') && n.endsWith('.json'))
      .flatMap((n) => JSON.parse(fs.readFileSync(path.join(storage, n), 'utf8')).events)
      .filter((e) => e.type === 'episode.completed')
      .map((e) => e.source.changeId)
  }
  aw('config', 'set', 'integrations.context', 'on')
  aw('config', 'set', 'integrations.learning', 'on')
  fs.writeFileSync(path.join(project, 'notes.md'), subject + '\nA1: check record')
  const review = aw('run', 'review', 'notes.md')
  aw('wait', review)
  assert.equal(json('status', '--json').jobs.find((j) => j.id === review).context.sources.length, 2)
  aw('done', review)
  assert.deepEqual(capture(), [review])
  const write = aw('run', 'build', 'notes.md')
  aw('wait', write)
  aw('done', write)
  assert.deepEqual(capture(), [review])
  aw('accept', write, '--confirm')
  assert.deepEqual(capture().sort(), [write, review].sort())
  aw('config', 'set', 'integrations.context', 'off')
  aw('config', 'set', 'integrations.learning', 'off')
  const skip = aw('run', 'review', 'notes.md')
  aw('wait', skip)
  aw('done', skip)
  assert.equal(json('status', '--json').jobs.find((j) => j.id === skip).context.status, 'disabled')
  assert.deepEqual(capture().sort(), [write, review].sort())
  console.log('two task events confirmed, disabled task skipped')
} else if (kind === 'light') {
  const task = path.join(project, 'task.md')
  fs.writeFileSync(task, 'A1: write light.txt')
  aw('config', 'role', 'audit', 'database review', '--readonly')
  fs.mkdirSync(path.join(project, '.agent-workflow/roles'), { recursive: true })
  fs.writeFileSync(path.join(project, '.agent-workflow/roles/docs.md'), 'documentation role')
  aw('config', 'set', 'roles.review.model', 'user-a')
  let roles = json('config', 'show', '--json').roles
  assert.equal(roles.length, 6)
  assert.equal(roles.find((r) => r.name === 'review').model, 'user-a')
  assert(roles.some((r) => r.name === 'audit' && r.instructions === null && r.readOnly))
  assert(roles.find((r) => r.name === 'docs').instructions)
  git('add', '.')
  git('commit', '-m', 'share')
  git('clone', '--local', project, f('clone'))
  const other = (...a) => call(process.execPath, [cli, ...a], false, f('clone'))
  other('config', 'executor', f('adapter.json'))
  other('config', 'set', 'roles.review.model', 'user-b')
  assert.equal(
    JSON.parse(other('config', 'show', '--json')).roles.find((r) => r.name === 'review').model,
    'user-b',
  )
  const review = aw('run', 'review', 'task.md', '--model', 'once')
  assert.match(aw('wait', review), /--model once/)
  aw('done', review)
  const next = aw('run', 'review', 'task.md')
  assert.match(aw('wait', next), /--model user-a/)
  aw('done', next)
  aw('config', 'unset', 'roles.review.model')
  assert.equal(json('config', 'show', '--json').roles.find((r) => r.name === 'review').model, null)
  let id = aw('run', 'build', 'task.md')
  aw('wait', id)
  aw('reject', id, 'retry for evidence')
  id = aw('retry', id)
  assert.match(aw('wait', id), /previous/)
  aw('done', id)
  aw('accept', id, '--confirm')
  assert.equal(json('status', '--json').redispatches, 1)
  assert.equal(fs.readFileSync(path.join(project, 'light.txt'), 'utf8'), 'LIGHT\n')
  assert(!fs.existsSync(path.join(project, '.comet')))
} else {
  const plan = {
    summary: timeline
      ? 'glacier sync protocol client records REWORK until READY'
      : team
        ? tax
          ? 'invoice with tax revision'
          : 'invoice'
        : multi
          ? 'left and right text files'
          : kind === 'redo'
            ? 'REWORK until READY'
            : kind === 'retry'
              ? 'MALFORMED'
              : 'demo text file',
    acceptance: team
      ? ['left.txt READY and base amount USD 12', 'right.txt READY and 25% tax encoded as fraction 0.25']
      : multi
        ? ['left.txt READY', 'right.txt READY']
        : ['demo.txt READY'],
  }
  if (multi)
    plan.children = ['left', 'right'].map((name, i) => ({
      name,
      task: 'write ' + name + '.txt' + (team ? ' and ' + name + '.json for ' + plan.acceptance[i] : ''),
      ...(team ? { role: i === 0 ? 'api' : 'rates' } : {}),
      covers: ['A' + (i + 1)],
    }))
  if (kind === 'request') {
    plan.originalRequest = '写好 demo.txt，另附手机端说明'
    plan.brief =
      '# Scope\n\n## Source coverage\n\nS1 | complete | demo.txt | specs/test-request/spec.md | A1 | covered'
  }
  write('plan.json', plan)
  let s = flow('start', f('plan.json'), ...(team ? [] : ['--review-model', 'one-review']))
  if (kind === 'request')
    assert(
      fs
        .readFileSync(path.join(project, 'specifications/comet/changes', name, 'brief.md'), 'utf8')
        .includes(plan.brief),
    )
  if (timeline) {
    console.log('start context', s.context.info)
    for (const tag of ['FROSTMARK', 'WILLOWCHECK']) assert(s.context.advice.includes(tag), tag)
  }
  assert(s.reference)
  if (kind === 'cancel') {
    const stopped = flow('cancel', 'fixture stop', '--confirm')
    assert.equal(stopped.status, 'cancelled')
    assert.equal(flow('status').status, 'cancelled')
    console.log('PASS cancel')
    if (!process.env.AW_KEEP) fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
    process.exit(0)
  }
  const choice = multi ? 'multi-session' : 'confirm-shape'
  assert(s.choices.includes(choice))
  assert.match(
    call(process.execPath, [cli, 'flow', 'decide', name, choice, 'stale', 'fixture'], true),
    /过期/,
  )
  if (kind === 'decision') {
    s = flow('decide', 'revise-requirements', s.reference, 'fixture clarifies requirement')
    plan.summary += ' amended'
    write('plan.json', plan)
    s = flow('revise', f('plan.json'))
  }
  s = flow(
    'decide',
    choice,
    s.reference,
    'fixture approves plan',
    ...(multi ? ['--local-git'] : []),
    ...(delegated ? ['--accept-on-pass', 'complete this parent if verified'] : []),
    '--once',
  )
  assert.equal(s.pending.length, multi ? 2 : 1)
  assert.equal(json('status', '--json').flows[0].pending.length, s.pending.length)
  if (kind === 'retry') {
    assert.match(call(process.execPath, [cli, 'flow', 'resume', name], true), /JSON/)
    s = flow('retry', s.pending[0], 'repeat-properly')
  } else if (timeline) {
    for (let day = 30; s.pending.length && day <= 120; day += 30) {
      for (const id of s.pending) aw('wait', id)
      env.AW_TEST_DAY = String(day)
      const prior = flow('status')
      assert.deepEqual(prior.pending, s.pending)
      console.log('simulated day', day)
      s = flow('resume', '--once')
    }
    assert.equal(s.rework, 1)
    assert.equal(s.pending.length, 0)
    assert(
      s.jobs.every(
        (j) =>
          j.context.sources.includes('comet.personal-memory') &&
          j.context.sources.includes('comet.project-knowledge'),
      ),
    )
  } else s = flow('resume')
  if (kind === 'decision')
    s = flow('decide', 'revise-implementation', s.reference, 'fixture wants second build')
  if (!delegated && !auto) assert(s.choices.includes('accept-result'))
  if (auto) assert.equal(s.status, 'completed')
  assert.equal(s.verdict, 'pass')
  const receipts = json('status', '--json').jobs
  if (timeline) {
    const times = receipts.map((j) => Date.parse(j.start))
    const days = Math.round((Math.max(...times) - Math.min(...times)) / 86400000)
    console.log('job span in simulated days', days)
    assert.equal(days, 90)
  }
  if (team) {
    const writers = s.jobs.slice(0, 2).map((entry) => receipts.find((j) => j.id === entry.id))
    assert.equal(writers.length, 2)
    assert.notEqual(writers[0].root, writers[1].root)
    const overlap =
      Math.min(...writers.map((j) => Date.parse(j.end))) -
      Math.max(...writers.map((j) => Date.parse(j.start)))
    console.log('writer overlap ms', overlap)
    console.log(
      'routes',
      receipts
        .map((j) => j.role + '=' + j.model)
        .sort()
        .join(','),
    )
    assert.deepEqual(
      receipts.map((j) => j.model).sort(),
      [
        'sim-audit',
        'sim-audit',
        'sim-final',
        'sim-left',
        'sim-merge',
        'sim-right',
        ...(tax ? ['sim-audit', 'sim-right'] : []),
      ].sort(),
    )
    if (tax) {
      const reviews = receipts
        .filter((j) => j.model === 'sim-audit')
        .map((j) => JSON.parse(fs.readFileSync(j.report, 'utf8')))
      assert.equal(reviews.filter((v) => v.verdict === 'fail').length, 1)
      const failure = JSON.parse(reviews.find((v) => v.verdict === 'fail').summary).problem
      assert.match(failure, /TAX_AS_FRACTION/)
      console.log('caught', failure)
      assert.equal(s.rework, 1)
    }
    for (const j of receipts.filter((j) => ['sim-merge', 'sim-final'].includes(j.model)))
      assert.equal(JSON.parse(JSON.parse(fs.readFileSync(j.report, 'utf8')).summary).calculation, 15)
    console.log('verified amount', 15)
  } else {
    assert(receipts.filter((j) => j.readOnly).every((j) => j.model === 'one-review'))
    assert.equal(json('config', 'show', '--json').roles.find((r) => r.name === 'review').model, null)
  }
  assert.equal(
    s.tasks,
    tax ? 8 : multi ? 6 : timeline || kind === 'redo' || kind === 'decision' || kind === 'request' ? 4 : 2,
  )
  if (kind === 'request') {
    assert.equal(s.rework, 1)
    const checks = receipts
      .filter((j) => j.readOnly)
      .map((j) => JSON.parse(fs.readFileSync(j.report, 'utf8')))
    assert.deepEqual(
      checks.map((c) => c.requestReview.result),
      ['conflict', 'aligned'],
    )
    assert.match(checks[0].summary, /ADD_MOBILE/)
    assert.equal(fs.readFileSync(path.join(project, 'mobile.txt'), 'utf8'), 'HELP\n')
    console.log('original request missing mobile help caught, then verified')
  }
  if (kind === 'redo') assert.equal(s.rework, 1)
  assert.equal(new Set(s.jobs.map((j) => j.id)).size, s.tasks)
  for (const job of s.jobs) assert(fs.existsSync(job.report))
  if (!delegated && !auto) s = flow('decide', 'accept-result', s.reference, 'fixture accepts result')
  assert.equal(s.status, 'completed')
  for (const n of multi ? ['left', 'right'] : ['demo'])
    assert.equal(fs.readFileSync(path.join(project, n + '.txt'), 'utf8'), 'READY\n')
  assert.equal(git('worktree', 'list', '--porcelain').split('worktree ').length, 2)
  assert.equal(flow('status').status, 'completed')
  if (kind === 'request') {
    assert(fs.existsSync(path.join(project, 'specifications/comet/specs', name, 'spec.md')))
    assert(!fs.existsSync(path.join(project, 'docs/comet')))
  }
  if (timeline || auto) {
    const storage = f('env/.comet/plugins/storage')
    const files = fs
      .readdirSync(storage)
      .filter((n) => n.startsWith('comet.agent-learning-project-') && n.endsWith('.json'))
    const events = files.flatMap((n) => JSON.parse(fs.readFileSync(path.join(storage, n), 'utf8')).events)
    const kinds = events.filter((e) => e.source?.changeId === name).map((e) => e.type)
    console.log('learning', kinds.join(','))
    if (timeline) assert(events.some((e) => e.type === 'context.applied'))
    assert(kinds.includes('verification.completed'))
    for (const type of [
      'change.archived',
      'review.resolved',
      'episode.completed',
      ...(timeline || kind === 'redo' ? ['failure.resolved'] : []),
    ])
      assert.equal(kinds.filter((k) => k === type).length, 1, type)
    const archivePath = 'docs/comet/archive/' + s.changed.slice(0, 10) + '-' + name
    const entry = events.find((e) => e.type === 'change.archived' && e.source?.changeId === name)
    assert.deepEqual(
      entry.evidence.map((v) => v.source),
      ['docs/comet/specs/' + name + '/spec.md', archivePath],
    )
    assert(fs.existsSync(path.join(project, archivePath)))
  }
}
console.log('PASS', kind)
if (!process.env.AW_KEEP) fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
