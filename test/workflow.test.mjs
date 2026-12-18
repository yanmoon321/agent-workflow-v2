import { checkSize } from '../dist/core.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { cli, repo, git, hash, json, text, save, config, parse } from '../dist/core.js'
import { worker, run } from '../dist/dispatch.js'
import { validateConfig, templates } from '../dist/core.js'
import { hook, validate, notes } from '../dist/docs.js'
import { install as originalInstall, check } from '../dist/install.js'

function install(r, action, args) {
  const c = parse(path.join(templates, 'config.json'))
  Object.assign(c.defaults, { primary: 'gpt', fallback: 'agy' })
  originalInstall(r, action, [...args, '--full'], validateConfig(r.root, c))
}
function setup(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workflow 测试 ')))
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 }))
  const f = (s) => path.join(root, s),
    write = (s, v) => save(f(s), v)
  git(root, 'init', '-b', 'main')
  git(root, 'config', 'user.name', 'Test')
  git(root, 'config', 'user.email', 'test@example.invalid')
  git(root, 'config', 'commit.gpgsign', 'false')
  git(root, 'config', 'core.hooksPath', f('.git/hooks'))
  write('setup.json', json({ defaults: { primary: 'gpt', fallback: 'agy' } }))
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
  install(r, 'init', ['--git-hooks', '--comet'])
  install(r, 'init', [])
  assert.equal(parse(f('.codex/hooks.json')).hooks.Stop.length, 2)
  assert.match(text(f('.comet/config.yaml')), /archive_confirmation: automatic/)
  assert.equal(text(f('.git/hooks/pre-commit')), 'old')
  assert.match(text(f('.git/hooks/pre-push')), /agent-workflow check/)
  write('.agent-workflow/templates/GUIDE.md', 'custom')
  install(r, 'update', [])
  install(r, 'uninstall', [])
  assert.equal(text(f('AGENTS.md')), a)
  assert.deepEqual(parse(f('.codex/hooks.json')), user)
  assert.equal(text(f('.agent-workflow/templates/GUIDE.md')), 'custom')
  assert(!fs.existsSync(f('.git/hooks/pre-push')))
  assert(fs.existsSync(f('.agent-workflow/config.json')))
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
test('默认不限制验收项和上下文', (t) => {
  const { r } = setup(t)
  install(r, 'init', [])
  const c = config(r.root)
  const task = Array.from({ length: 8 }, (_, i) => '- A' + (i + 1) + '：验证').join('\n')
  const pre = (tool_name, tool_input) => hook(r, c, { hook_event_name: 'PreToolUse', tool_name, tool_input })
  assert.deepEqual(pre('spawn_agent', { message: task }), {})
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
  assert.equal(d.provider, 'gpt')
  assert.equal(d.fallback, 'agy')
  assert(d.command.includes('read-only'))
  const a = dry('--model', 'demo', '--provider', 'agy')
  assert.equal(a.fallback, null)
  assert(a.command.includes('demo'))
  assert(a.command.includes('plan'))
  assert.equal(command(['run', 'build', '../other', '--dry-run']).status, 1)
  const id = randomUUID()
  save(
    f('.git/agent-workflow/runs/' + id + '.json'),
    json({ id, root: r.root, pid: process.pid, status: 'running', provider: 'gpt' }),
  )
  assert.throws(() => run(r, config(r.root), 'build', 'task.md', []), /已有外部任务/)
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
      jobFile = f('.git/agent-workflow/runs/' + id + '.json')
    const baseline = hash(json(['test', git(r.root, 'rev-parse', 'HEAD'), 'main']))
    const job = {
      id,
      role: 'build',
      task: 'task.md',
      root: r.root,
      provider: 'gpt',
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
    if (['error', 'change', 'blocked', 'untracked'].includes(scenario)) {
      assert.equal(parse(jobFile).status, 'failed')
      assert.equal(calls.length, 1)
    } else {
      assert.deepEqual(calls, ['gpt', scenario === 'quota' ? 'agy' : 'gpt'])
      assert.equal(parse(jobFile).status, 'review')
      assert.match(command(['wait', id]).stdout, /verified/)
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
test('个人记忆检索和经验记录可以独立设置', (t) => {
  const { command } = setup(t)
  assert.equal(command(['init', '--config', 'setup.json']).status, 0)
  const query = () => JSON.parse(command(['config', 'show', '--json']).stdout).effectiveIntegrations
  assert.deepEqual(query(), { context: false, learning: false })
  assert.equal(command(['config', 'set', 'integrations.context', 'on']).status, 0)
  assert.deepEqual(query(), { context: true, learning: false })
  assert.equal(command(['config', 'set', 'integrations.context', 'off']).status, 0)
  assert.equal(command(['config', 'set', 'integrations.learning', 'on']).status, 0)
  assert.deepEqual(query(), { context: false, learning: true })
})

test('本地按需启用任务规模和上下文检查，取消后恢复通用配置', (t) => {
  const { r, command } = setup(t)
  install(r, 'init', [])
  const set = (...args) => {
    const res = command(['config', ...args])
    assert.equal(res.status, 0, res.stderr)
  }
  const check = (msg) => checkSize(msg, config(r.root))
  const pre = () =>
    hook(r, config(r.root), {
      hook_event_name: 'PreToolUse',
      tool_name: 'send_input',
      tool_input: { context_tokens: 5000, message: 'go' },
    })
  const two = 'A1: first\nA2: second'
  assert.deepEqual(pre(), {})
  set('set', 'guards.maxCriteria', '2')
  assert.throws(() => check(two), /任务过大/)
  check(two + '\n不可拆分：同一事务')
  set('unset', 'guards.maxCriteria')
  check(two)
  set('set', 'guards.maxFiles', '2')
  assert.throws(() => check('- `a`\n- `b`'), /任务过大/)
  set('set', 'guards.subagentContextTokens', '5000')
  assert.equal(pre().hookSpecificOutput.permissionDecision, 'deny')
  set('unset', 'guards.subagentContextTokens')
  assert.deepEqual(pre(), {})
})
test('Native 项目配置可发现、按项调整并恢复，保留其它字段', (t) => {
  const { r, command, f } = setup(t)
  install(r, 'init', [])
  const run = (...args) => {
    const res = command(['config', ...args])
    assert.equal(res.status, 0, res.stderr)
    return res.stdout
  }
  const show = () => JSON.parse(run('show', '--json')).comet
  const initial = show()
  assert.equal(initial.configured, false)
  assert.equal(initial.native.language, 'en')
  assert.ok(initial.editable.includes('native.language'))
  assert.equal(initial.native.max_parallel_children, 2)
  assert.equal(initial.native.max_verify_failures, 5)
  assert.equal(initial.native.archive_confirmation, 'automatic')
  assert(!fs.existsSync(f('.comet/config.yaml')))
  run('set', 'native.max_parallel_children', '3')
  run('set', 'native.language', 'zh-CN')
  assert.equal(show().native.language, 'zh-CN')
  assert.notEqual(command(['config', 'set', 'native.language', 'invalid']).status, 0)
  assert.equal(show().native.language, 'zh-CN')
  run('set', 'native.clarification_mode', 'sequential')
  run('set', 'native.max_verify_failures', '4')
  let x = show()
  assert.equal(x.native.max_parallel_children, 3)
  assert.equal(x.native.max_verify_failures, 4)
  assert.equal(x.native.clarification_mode, 'sequential')
  assert.equal(x.native.archive_confirmation, 'automatic')
  run('set', 'native.archive_confirmation', 'required')
  assert.equal(show().native.archive_confirmation, 'required')
  assert.notEqual(command(['config', 'set', 'native.max_parallel_children', '0']).status, 0)
  assert.equal(show().native.max_parallel_children, 3)
  for (const field of x.editable) run('unset', field)
  assert.deepEqual(show().native, initial.native)
})
test('按原文更新 2.0 的接手命令，保留用户改写的指引', (t) => {
  const { f, r, write } = setup(t)
  write('AGENTS.md', 'custom')
  install(r, 'init', [])
  const before = text(f('AGENTS.md'))
  const legacy = before.replace('status --active --json。', 'status。').replace(/\n/g, '\r\n')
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
