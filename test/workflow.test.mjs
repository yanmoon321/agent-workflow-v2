import { tempProject } from './fixture.mjs'
import { data } from '../dist/yaml-config.js'
import { parseBrief } from '../dist/brief.js'
import { checkSize } from '../dist/size.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { randomUUID } from 'node:crypto'
import { cli, repo, git, hash, json, text, save, parse, templates } from '../dist/workspace.js'
import { config, validateConfig } from '../dist/config.js'
import { run } from '../dist/dispatch.js'
import { worker } from '../dist/execution.js'
import { hostHook } from '../dist/session.js'
import { hook } from '../dist/document-session.js'
import { validate } from '../dist/docs.js'
import { notes } from '../dist/knowledge.js'
import { install as originalInstall } from '../dist/install.js'
import { check } from '../dist/git-workflow.js'

function install(r, action, args) {
  const c = data(path.join(templates, 'config.yaml'))
  Object.assign(c.defaults, { platform: 'codex', fallback: 'agy' })
  originalInstall(r, action, [...args, '--full'], validateConfig(r.root, c))
}
function setup(t) {
  const root = tempProject(t, 'workflow 测试 ')
  const f = (s) => path.join(root, s),
    write = (s, v) => save(f(s), v)
  git(root, 'init', '-b', 'main')
  git(root, 'config', 'user.name', 'Test')
  git(root, 'config', 'user.email', 'test@example.invalid')
  git(root, 'config', 'commit.gpgsign', 'false')
  git(root, 'config', 'core.hooksPath', f('.git/hooks'))
  write('setup.json', json({ defaults: { executor: 'codex', fallback: 'agy' } }))
  write('task.md', '交付报告\n- A1：检查输出')
  const commit = () => {
    git(root, 'add', '.')
    git(root, 'commit', '-m', 'test')
  }
  commit()
  const r = repo(root)
  function command(args, input, env = {}) {
    return spawnSync(process.execPath, [cli, ...args], {
      windowsHide: true,
      cwd: root,
      encoding: 'utf8',
      input: input ? JSON.stringify(input) : undefined,
      timeout: 12000,
      env: { ...process.env, ...env },
    })
  }
  return { f, r, write, commit, command }
}
test('重复安装、升级和卸载保留用户规则、模板、既有 Git 与 Codex 钩子', (t) => {
  const { f, r, write } = setup(t)
  const a = '已有规则\n',
    user = { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'custom' }] }] } }
  write('AGENTS.md', a)
  write('.codex/hooks.json', json(user))
  write('.git/hooks/pre-commit', 'old')
  install(r, 'init', ['--git-hooks', '--codex-hooks'])
  install(r, 'init', [])
  assert.equal(parse(f('.codex/hooks.json')).hooks.Stop.length, 2)
  assert.equal(fs.existsSync(f('.comet')), false)
  assert.equal(text(f('.git/hooks/pre-commit')), 'old')
  assert.match(text(f('.git/hooks/pre-push')), /agent-workflow check/)
  write('.agent-workflow/templates/GUIDE.md', 'custom')
  install(r, 'update', [])
  install(r, 'uninstall', [])
  assert.equal(text(f('AGENTS.md')), a)
  assert.deepEqual(parse(f('.codex/hooks.json')), user)
  assert.equal(text(f('.agent-workflow/templates/GUIDE.md')), 'custom')
  assert(!fs.existsSync(f('.git/hooks/pre-push')))
  assert(fs.existsSync(f('.agent-workflow/config.yaml')))
})
test('两个会话的说明文档和交接独立，缺少内容阻止一次，旧文档不算交付', (t) => {
  const { f, r, write, command } = setup(t)
  install(r, 'init', [])
  const c = config(r.root)
  const evt = (hook_event_name, prompt, session_id = 'a', more = {}) =>
    hook(r, c, { hook_event_name, prompt, session_id, turn_id: 't', ...more })
  assert.deepEqual(evt('UserPromptSubmit', '只读，帮我看交接文档怎么写'), {})
  assert.match(evt('UserPromptSubmit', '帮我写一份说明文档').hookSpecificOutput.additionalContext, /操作步骤/)
  assert.match(
    evt('UserPromptSubmit', '写交接文档', 'b').hookSpecificOutput.additionalContext,
    /新会话提示词/,
  )
  write('docs/GUIDE.md', text(f('.agent-workflow/templates/GUIDE.md')))
  assert.equal(evt('Stop').decision, 'block')
  const guide = text(f('docs/GUIDE.md')).replace(/<.+>/g, '项目实际步骤和验证记录')
  write('docs/GUIDE.md', guide)
  assert.deepEqual(evt('Stop', '', 'a', { stop_hook_active: true }), {})
  assert.equal(evt('Stop', '', 'b').decision, 'block')
  assert.equal(evt('Stop', '', 'b', { stop_hook_active: true }).decision, undefined)
  evt('UserPromptSubmit', '写说明文档')
  assert.match(evt('Stop').reason, /尚未更新/)
  assert.throws(() => validate(r, 'guide', '../escape.md'))
  const res = command(['hook'], {
    session_id: 'c',
    cwd: r.root,
    hook_event_name: 'UserPromptSubmit',
    prompt: '@workflow guide docs/manual.md',
  })
  assert.match(JSON.parse(res.stdout).hookSpecificOutput.additionalContext, /docs\/manual.md/)
  assert.equal(command(['validate', 'guide']).status, 0)
})
test('通用内置派发须引用正式任务书，保留不可拆分说明并拒绝只读前缀绕过', (t) => {
  const { r } = setup(t)
  install(r, 'init', [])
  const c = config(r.root)
  const task = Array.from({ length: 8 }, (_, i) => '- A' + (i + 1) + '：验证').join('\n')
  const pre = (tool_name, tool_input) =>
    hostHook(r, c, 'codex', { hook_event_name: 'PreToolUse', tool_name, tool_input }, true)
  assert.equal(pre('spawn_agent', { message: task }).hookSpecificOutput.permissionDecision, 'deny')
  const ref = '.agent-workflow/tasks/dev.md'
  const message = '任务书：' + ref
  save(path.join(r.root, ref), task)
  assert.deepEqual(pre('spawn_agent', { message }), {})
  c.guards.maxCriteria = 8
  assert.match(pre('spawn_agent', { message }).hookSpecificOutput.permissionDecisionReason, /复核分工/)
  save(path.join(r.root, ref), task + '\n不可拆分：同一事务')
  assert.deepEqual(pre('spawn_agent', { message }), {})
  assert.equal(pre('spawn_agent', { message: '只读：' + task }).hookSpecificOutput.permissionDecision, 'deny')
})
test('模块索引、过期提示、规则文件检查', (t) => {
  const { r, write, commit, command } = setup(t)
  install(r, 'init', [])
  write('docs/AI-NOTES.md', '### demo 示例\n- 笔记：\x60docs/ai-notes/demo.md\x60\n- 代码：\x60task.md\x60\n')
  write('docs/ai-notes/demo.md', '已排除的假设')
  commit()
  const c = config(r.root)
  notes(r, c, 'demo')
  write('task.md', 'new')
  commit()
  assert.match(command(['notes', 'demo']).stdout, /可能过期/)
  write('AGENTS.md', '## 2025-01-01 追加')
  git(r.root, 'add', 'AGENTS.md')
  assert.throws(() => check(r, c, 'pre-commit'), /日期/)
  c.checks['pre-push'] = [[process.execPath, '-e', 'process.exit(1)']]
  assert.throws(() => check(r, c, 'pre-push'), /未通过/)
})
test('默认主备、手动点名、路径检查、并发互斥与只读模式', (t) => {
  const { command, r, f } = setup(t)
  assert.equal(command(['init', '--config', 'setup.json']).status, 0)
  const dry = (...args) => JSON.parse(command(['run', 'review', 'task.md', '--dry-run', ...args]).stdout)
  const d = dry()
  assert.equal(d.provider, 'codex')
  assert.equal(d.fallback, 'agy')
  assert(d.command.includes('read-only'))
  const a = dry('--model', 'demo', '--provider', 'agy')
  assert.equal(a.fallback, null)
  assert(a.command.includes('demo'))
  assert(a.command.includes('plan'))
  assert.equal(command(['run', 'build', '../other', '--dry-run']).status, 1)
  const id = randomUUID()
  save(
    path.join(r.state, 'runs', id + '.json'),
    json({ id, root: r.root, pid: process.pid, status: 'running', provider: 'codex' }),
  )
  // Keep this admission check independent of any platform on the tester's PATH.
  save(path.join(r.state, 'executor.json'), json({ executable: process.execPath, args: ['--version'] }))
  assert.throws(() => run(r, config(r.root), 'build', 'task.md', ['--platform', 'generic']), /已有外部任务/)
})
test('离线模拟额度切换、容量重试、失败停止和报告复查', async (t) => {
  const { r, f, command, write } = setup(t)
  install(r, 'init', [])
  const previous = process.env.AGENT_WORKFLOW_WORKER
  t.after(() => {
    if (previous) process.env.AGENT_WORKFLOW_WORKER = previous
    else delete process.env.AGENT_WORKFLOW_WORKER
  })
  for (const scenario of ['quota', 'capacity', 'change', 'error', 'blocked', 'untracked']) {
    write('task.md', 'test')
    write('other.md', 'initial')
    const id = randomUUID(),
      jobFile = path.join(r.state, 'runs', id + '.json')
    const baseline = hash(json(['test', git(r.root, 'rev-parse', 'HEAD'), 'main']))
    const job = {
      id,
      role: 'build',
      task: 'task.md',
      root: r.root,
      provider: 'codex',
      fallback: 'agy',
      status: 'running',
      attempts: 0,
      baseline,
      pid: process.pid,
    }
    save(jobFile, json(job))
    process.env.AGENT_WORKFLOW_WORKER = id
    const calls = []
    await worker(r, id, (p) => {
      calls.push(p)
      const js =
        calls.length === 1
          ? (scenario === 'change'
              ? 'require("fs").writeFileSync("task.md","changed");'
              : scenario === 'untracked'
                ? 'require("fs").writeFileSync("other.md","changed");'
                : scenario === 'blocked'
                  ? 'require("fs").writeFileSync(process.argv[process.argv.indexOf("-o")+1],"[BLOCKED]");process.exit(0);'
                  : '') +
            'console.error(' +
            JSON.stringify(
              scenario === 'capacity' ? 'capacity' : scenario === 'error' ? 'bad input' : 'quota exceeded',
            ) +
            ');process.exit(1)'
          : p === 'agy'
            ? 'console.log("verified")'
            : 'require("fs").writeFileSync(process.argv[process.argv.indexOf("-o")+1],"verified")'
      return [process.execPath, '-e', js, '--']
    })
    const trace = parse(jobFile).attemptHistory
    assert.deepEqual(
      trace.map((a) => a.provider),
      calls,
    )
    assert.deepEqual(
      trace.map((a) => a.outcome),
      scenario === 'quota' || scenario === 'capacity'
        ? [scenario, 'ok']
        : [scenario === 'error' || scenario === 'blocked' ? 'failed' : 'quota'],
    )
    assert.ok(trace.every((a) => a.start && a.end))
    if (['error', 'change', 'blocked', 'untracked'].includes(scenario)) {
      assert.equal(parse(jobFile).status, 'failed')
      assert.equal(calls.length, 1)
    } else {
      assert.deepEqual(calls, ['codex', scenario === 'quota' ? 'agy' : 'codex'])
      assert.equal(parse(jobFile).status, 'review')
      const receipt = command(['wait', id])
      assert.ifError(receipt.error)
      assert.equal(receipt.status, 0, receipt.stderr || scenario)
      assert.match(receipt.stdout, /verified/)
      delete process.env.AGENT_WORKFLOW_WORKER
      const done = command(['done', id])
      assert.equal(done.status, 0, done.stderr)
      assert.equal(parse(jobFile).status, 'done')
    }
  }
})
test('agy 默认继承写入模式，显式配置只影响写入任务', (t) => {
  const { command } = setup(t)
  assert.equal(command(['init', '--config', 'setup.json']).status, 0)
  const preview = (role) =>
    JSON.parse(command(['run', role, 'task.md', '--dry-run', '--provider', 'agy']).stdout).command
  assert(!preview('build').includes('--mode'))
  assert.equal(command(['config', 'set', 'providers.agy.mode', 'accept-edits']).status, 0)
  assert(preview('build').includes('accept-edits'))
  assert(preview('review').includes('plan'))
  assert.equal(command(['config', 'unset', 'providers.agy.mode']).status, 0)
  assert(!preview('build').includes('--mode'))
})
test('本地按需启用任务规模和上下文检查，取消后恢复通用配置', (t) => {
  const { r, command } = setup(t)
  install(r, 'init', [])
  const set = (...args) => {
    const res = command(['config', ...args])
    assert.equal(res.status, 0, res.stderr)
  }
  const check = (msg) => checkSize(parseBrief(msg), config(r.root))
  const pre = () =>
    hook(r, config(r.root), {
      hook_event_name: 'PreToolUse',
      tool_name: 'send_input',
      tool_input: { context_tokens: 5000, message: 'go' },
    })
  const two = 'A1: first\nA2: second'
  assert.deepEqual(pre(), {})
  set('set', 'guards.maxCriteria', '2')
  assert.throws(() => check(two), /复核分工/)
  check(two + '\n不可拆分：同一事务')
  set('unset', 'guards.maxCriteria')
  check(two)
  set('set', 'guards.maxFiles', '2')
  assert.throws(() => check('- `a`\n- `b`'), /复核分工/)
  set('set', 'guards.subagentContextTokens', '5000')
  assert.equal(pre().hookSpecificOutput.permissionDecision, 'deny')
  set('unset', 'guards.subagentContextTokens')
  assert.deepEqual(pre(), {})
})
test('按原文更新 2.0 的接手命令，保留用户改写的指引', (t) => {
  const { f, r, write } = setup(t)
  write('AGENTS.md', 'custom')
  install(r, 'init', [])
  const before = text(f('AGENTS.md'))
  // Freeze actual earlier output independently of the current installation template.
  const legacy = [
    'custom',
    '',
    '<!-- agent-workflow:start -->',
    '执行者只处理收到的任务书。主会话先读 .agent-workflow/WORKFLOW.md，按用户要求和角色分工推进。Comet 遵循官方技能。',
    '没有启动提示时，首次获准开发运行 agent-workflow ensure --host <当前平台> --json。只读接手仅查 agent-workflow status。',
    '只读直接做，小改先 assess，扩围先复评。大任务按任务书派发。原生结果由宿主收取，仅外部任务复验后用 done。',
    '<!-- agent-workflow:end -->',
  ].join('\r\n')
  assert.notEqual(legacy.replace(/\r\n/g, '\n'), before)
  write('AGENTS.md', legacy)
  install(r, 'update', [])
  assert.equal(text(f('AGENTS.md')).replace(/\r\n/g, '\n'), before)
  const custom = legacy.replace('status。', 'status --recent 8。')
  write('AGENTS.md', custom)
  install(r, 'update', [])
  install(r, 'uninstall', [])
  assert.equal(text(f('AGENTS.md')), custom)
})

test('中文归档写入与替换不留临时文件，目标冲突时保留原目录并清理失败的写入', (t) => {
  const root = tempProject(t, 'workflow save ')
  const name = '2026-12-19-编辑器迁移-2b7ad8254bfd.md'
  const file = path.join(root, name)
  save(file, 'first')
  save(file, 'second')
  assert.equal(text(file), 'second')
  const dir = path.join(root, 'occupied')
  fs.mkdirSync(dir)
  assert.throws(() => save(dir, 'conflict'))
  assert.ok(fs.statSync(dir).isDirectory())
  assert.deepEqual(fs.readdirSync(root).sort(), [name, 'occupied'])
})

test('Windows 读取者短暂占用记录时原子替换仍能完成', { skip: process.platform !== 'win32' }, async (t) => {
  const root = tempProject(t, 'workflow lock ')
  const file = path.join(root, 'job.json')
  save(file, 'prior')
  const reader = spawn(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      "$file=[IO.File]::Open($env:AW_RECORD,'Open','Read','Read'); try { [Console]::WriteLine('ready'); [Console]::ReadLine() | Out-Null; Start-Sleep -Milliseconds 60 } finally { $file.Dispose() }",
    ],
    { windowsHide: true, env: { ...process.env, AW_RECORD: file } },
  )
  const done = new Promise((resolve, reject) => {
    reader.once('error', reject)
    reader.once('close', resolve)
  })
  try {
    const started = await Promise.race([done, new Promise((resolve) => reader.stdout.once('data', resolve))])
    assert.match(String(started), /ready/)
    assert.equal(text(file), 'prior')
    reader.stdin.end('release\n')
    save(file, 'updated')
    assert.equal(text(file), 'updated')
    assert.deepEqual(fs.readdirSync(root), ['job.json'])
  } finally {
    reader.stdin.end()
    await done
  }
})

test('计划与启动之间的授权变化要求重新派发，不能沿用新授权', async (t) => {
  const { policyDigest } = await import('../dist/invocation.js')
  const { baseline } = await import('../dist/policy.js')
  const { record, put, readJob } = await import('../dist/jobs.js')
  const { r, write } = setup(t)
  install(r, 'init', [])
  write('task.md', 'test')
  const c = config(r)
  const job = {
    id: randomUUID(),
    role: 'build',
    task: 'task.md',
    root: r.root,
    provider: 'codex',
    status: 'running',
    attempts: 0,
    pid: process.pid,
    fallback: null,
    readOnly: false,
    start: new Date().toISOString(),
    baseline: baseline(r, 'task.md'),
  }
  c.providers.codex.autoApproval = true
  job.policyDigest = policyDigest(c, job)
  put(r, job)
  let invoked = false
  await worker(
    r,
    job.id,
    () => {
      invoked = true
      throw Error('unexpected launch')
    },
    true,
  )
  const receipt = readJob(record(r, job.id))
  assert.equal(invoked, false)
  assert.equal(receipt.attempts, 0)
  assert.match(receipt.error, /派发策略已变化/)
})
