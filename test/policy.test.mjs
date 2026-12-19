import { tempProject } from './fixture.mjs'
import { parse as yaml } from 'yaml'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import * as fs from 'node:fs'
import path from 'node:path'
import { git, cli, hash, json, repo, save, text, parse } from '../dist/workspace.js'
import { config } from '../dist/config.js'
import { install } from '../dist/install.js'
import { worktree, check } from '../dist/git-workflow.js'
import { setup } from '../dist/setup.js'
import { hook } from '../dist/document-session.js'
import { checkTask } from '../dist/policy.js'
import { backlog } from '../dist/docs.js'
import { classify, snapshot, live } from '../dist/runtime.js'
import { record } from '../dist/jobs.js'
import { transition } from '../dist/lifecycle.js'
import { run } from '../dist/dispatch.js'
import { worker } from '../dist/execution.js'
import { inspectJob } from '../dist/monitor.js'

async function fixture(t, preferences = {}, skip = false) {
  const root = tempProject(t, 'flow-suite-')
  const f = (name) => path.join(root, name)
  const call = (args, input = '') =>
    spawnSync(process.execPath, [cli, ...args], {
      windowsHide: true,
      cwd: root,
      input,
      encoding: 'utf8',
      timeout: 25000,
    })
  git(root, 'init', '-b', 'main')
  git(root, 'config', 'user.name', 'Test')
  git(root, 'config', 'user.email', 'test@example.invalid')
  git(root, 'config', 'commit.gpgsign', 'false')
  git(root, 'config', 'core.hooksPath', f('.git/hooks'))
  save(f('task.md'), 'A1: verify')
  git(root, 'add', '.')
  git(root, 'commit', '-m', 'start')
  const r = repo(root)
  if (skip) return { r, f, call }
  const preset = f('choices.json')
  save(preset, json({ defaults: { primary: 'codex', fallback: 'agy' }, roles: { key: {} }, preferences }))
  const args = ['--config', preset]
  install(r, 'init', args, await setup(r, args))
  const c = config(root)
  return { r, f, call, c }
}
test('初始化自动识别平台，保留本地自定义设置', async (t) => {
  const { f, call } = await fixture(t, {}, true)
  assert.equal(call(['init']).status, 0)
  const original = fs.readFileSync(f('.agent-workflow/config.yaml'), 'utf8')
  const { defaults, roles, providers } = yaml(original)
  assert.equal(defaults.platform, 'auto')
  assert.deepEqual(Object.keys(roles), ['research', 'build', 'review', 'final'])
  assert(Object.values(providers).every((p) => !p.model && p.limit === undefined))
  assert.equal(call(['config', 'set', 'preferences.stallMinutes', '12']).status, 0)
  assert.equal(call(['update']).status, 0)
  assert.equal(fs.readFileSync(f('.agent-workflow/config.yaml'), 'utf8'), original)
  assert.equal(JSON.parse(call(['config', 'show', '--json']).stdout).preferences.stallMinutes, 12)
})
test('任务书引用、模块变更、待办和复盘', async (t) => {
  const { r, c, f, call } = await fixture(t)
  save(f('brief.md'), Array.from({ length: 9 }, (_, i) => 'A' + i + ': check').join('\n'))
  checkTask(r, c, 'Brief: brief.md')
  checkTask(r, c, 'Brief: brief.md\n拆分：已拆开')
  assert.throws(() => checkTask(r, c, '任务书：../outside.md'))
  save(f('docs/AI-NOTES.md'), '### feature\n- 笔记：`docs/n.md`\n- 代码：`task.md`\n')
  save(f('docs/n.md'), 'module check')
  save(f('task.md'), 'different')
  assert.match(call(['notes', '--changed']).stdout, /module check/)
  backlog(r, ['add', 'later'])
  const id = text(f('docs/workflow/backlog.md')).match(/\[ \] (\w+) later/)[1]
  backlog(r, ['close', id])
  assert.match(text(f('docs/workflow/backlog.md')), /\[x\]/)
  assert.match(call(['no-prose']).stdout, /精简规则/)
})
test('文档目标、确认的参数绑定和压缩后交接', async (t) => {
  const { r, c, f } = await fixture(t, { handoffReminder: true, confirmTools: ['interrupt_agent'] })
  const evt = (hook_event_name, input = {}) => hook(r, c, { session_id: 'one', hook_event_name, ...input })
  const prompt = (prompt) => evt('UserPromptSubmit', { prompt }).hookSpecificOutput?.additionalContext
  assert.match(prompt('不要改代码，只写一份交接文档'), /HANDOFF/)
  assert.match(prompt('交接一下'), /HANDOFF/)
  assert.match(prompt('参考 README.md 写一份说明文档，保存到 docs/安装.md'), /请更新 docs\/安装.md/)
  assert.equal(prompt('只读，看下怎么写说明文档'), undefined)
  assert.equal(prompt('先不改，写说明文档合适吗？'), undefined)
  assert(!fs.existsSync(f('README.md')))
  const stop = () =>
    evt('PreToolUse', { tool_name: 'interrupt_agent', tool_input: { id: 'a' } }).hookSpecificOutput
  const decision = stop()
  assert.equal(decision.permissionDecision, 'deny')
  prompt(decision.permissionDecisionReason.match(/@workflow approve [0-9a-f]+/)[0])
  assert.equal(stop(), undefined)
  assert.equal(stop().permissionDecision, 'deny')
  evt('PreCompact')
  assert.match(prompt('继续'), /交接提醒/)
})
test('诊断分类仅使用末尾诊断行', () => {
  for (const s of [
    'ERROR: 429 Too Many Requests',
    'ERROR: RESOURCE_EXHAUSTED',
    'Error: Rate limit reached',
    'ERROR: You’ve hit your usage limit',
    'AGY_ERROR: {"status":"RESOURCE_EXHAUSTED"}',
  ])
    assert.equal(classify(s), 'quota', s)
  assert.equal(classify('quota exceeded\nfailed validation'), 'error')
  assert.equal(classify('test failed: capacity'), 'error')
  assert.equal(classify('Selected model is at capacity'), 'capacity')
  assert(!live(process.pid, 'invalid'))
})
test('工作区校验包含原有未跟踪文件及二进制内容', async (t) => {
  const { r, f } = await fixture(t)
  const p = f('existing.bin')
  fs.writeFileSync(p, Buffer.alloc(2_000_000))
  const before = snapshot(r)
  fs.writeFileSync(p, Buffer.alloc(2_000_000, 1))
  assert.notEqual(before, snapshot(r))
})
test('旧起点被拒绝，交付检查能发现已被移除的文件', async (t) => {
  const { r, c, f } = await fixture(t, { excludeDelivery: ['private'] })
  git(r.root, 'branch', 'behind')
  git(r.root, 'branch', '--set-upstream-to=main', 'behind')
  save(f('private/tmp'), 'local')
  git(r.root, 'add', 'private')
  git(r.root, 'commit', '-m', 'add')
  git(r.root, 'rm', 'private/tmp')
  git(r.root, 'commit', '-m', 'remove')
  assert.throws(() => worktree(r, 'feature', f('checkout'), 'behind', true), /落后/)
  assert.throws(() => check(r, c, 'pre-push'), /禁止路径/)
})
test('高风险任务需要关联审查、原始编号证据和独立终检', async (t) => {
  const { r, c, f } = await fixture(t, {
    strictEvidence: true,
    crossReview: ['key'],
    independentReview: ['key'],
    handoffReminder: true,
  })
  const task = 'task.md'
  const baseline = hash(json([text(f(task)), git(r.root, 'rev-parse', 'HEAD'), 'main']))
  const base = {
    root: r.root,
    task,
    criteria: ['A1'],
    status: 'review',
    revision: baseline,
    snapshot: snapshot(r),
  }
  const make = (role, provider, parent) => {
    const id = randomUUID()
    save(
      path.join(r.state, 'runs', id + '.json'),
      json({ ...base, id, role, provider, parent, readOnly: !!parent }),
    )
    save(path.join(r.state, 'runs', id + '.md'), 'report')
    return id
  }
  const key = make('key', 'codex')
  const complete = (id) => transition(r, c, 'done', id, ['A1: verified'])
  assert.throws(() => transition(r, c, 'done', key, []), /证据/)
  assert.throws(() => complete(key), /review/)
  assert.throws(() => run(r, c, 'review', task, ['--for', key, '--dry-run']), /不同平台/)
  const audit = make('review', 'agy', key)
  complete(audit)
  assert.throws(() => complete(key), /final/)
  complete(make('final', 'codex', key))
  const { handoffReminder } = await import('../dist/handoff.js')
  assert.equal(fs.existsSync(handoffReminder(r)), false)
  complete(key)
  assert.ok(Number(text(handoffReminder(r))) > 0)
  assert.equal(parse(record(r, key)).status, 'done')
  assert.throws(() => run(r, c, 'review', task, ['--for', key, '--platform', 'agy', '--dry-run']), /待复查/)
  for (const op of ['reject', 'close'])
    assert.throws(() => transition(r, c, op, audit, ['withdraw']), /不能单独撤回/)
  const historical = { ...parse(record(r, key)), status: 'accepted' }
  save(record(r, key), json(historical))
  const { readJob, pending } = await import('../dist/jobs.js')
  assert.equal(pending(readJob(record(r, key))), false)
  assert.throws(() => transition(r, c, 'reject', audit, ['withdraw']), /不能单独撤回/)
  const next = make('build', 'codex')
  transition(r, c, 'reject', next, ['needs work'])
  const info = () => parse(path.join(r.state, 'runs', next + '.json'))
  assert.equal(info().rounds, 1)
  transition(r, c, 'close', next, ['replaced'])
  assert.equal(info().status, 'closed')
  const stale = make('build', 'codex')
  save(f('data'), 'changed')
  assert.throws(() => complete(stale), /变化/)
})
test('交接提醒保存异常不改变已落盘的 done，也不污染 JSON', async (t) => {
  const { r, f, call } = await fixture(t, { handoffReminder: true })
  const id = randomUUID()
  const { baseline } = await import('../dist/policy.js')
  save(path.join(r.state, 'handoff'), 'occupied')
  save(path.join(r.state, 'runs', id + '.md'), 'ok')
  save(
    record(r, id),
    json({
      id,
      root: r.root,
      task: 'task.md',
      role: 'build',
      provider: 'codex',
      readOnly: false,
      status: 'review',
      snapshot: snapshot(r),
      revision: baseline(r, 'task.md'),
    }),
  )
  const result = call(['done', id, '--json'])
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stderr, /未能保存交接提醒/)
  assert.equal(JSON.parse(result.stdout).status, 'done')
  assert.equal(parse(record(r, id)).status, 'done')
  assert.equal(text(path.join(r.state, 'handoff')), 'occupied')
})

test('取消标记与已结束进程能恢复未写完的最终状态', async (t) => {
  const { r } = await fixture(t)
  const id = randomUUID()
  const file = record(r, id)
  save(file, json({ id, pid: 0, status: 'running' }))
  await assert.rejects(inspectJob(r, id), /中断/)
  assert.equal(parse(file).status, 'running')
  save(file, json({ id, root: r.root, pid: 2147483646, child: process.pid, status: 'running' }))
  await assert.rejects(inspectJob(r, id), /执行程序仍在运行/)
  assert.throws(() => transition(r, config(r), 'cancel', id, ['--confirm']), /执行程序仍在运行/)
  assert.equal(fs.existsSync(file + '.cancel'), false)
  save(file, json({ id, pid: 0, status: 'running' }))
  save(file + '.cancel', 'cancel')
  await assert.rejects(inspectJob(r, id), /已取消/)
  assert.equal(parse(file).status, 'cancelled')
})

test('相同参数的并发重试只能消费一次确认', async (t) => {
  const { r } = await fixture(t)
  const { spawn } = await import('node:child_process')
  const { approve, confirmation } = await import('../dist/approval.js')
  const prompt = confirmation(r, 'same', 'tool', { id: 'A' })
  assert.ok(approve(r, 'same', prompt.match(/@workflow approve [0-9a-f]+/)[0]))
  const url = new URL('../dist/approval.js', import.meta.url)
  const src =
    'import {confirmation} from ' +
    JSON.stringify(url.href) +
    "; process.exit(confirmation(JSON.parse(process.argv[1]),'same','tool',{id:'A'}) ? 42 : 0)"
  const consume = () =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', src, JSON.stringify(r)], {
        cwd: r.root,
        windowsHide: true,
        stdio: 'ignore',
      })
      child.once('error', reject)
      child.once('close', resolve)
    })
  assert.deepEqual((await Promise.all([consume(), consume(), consume()])).sort(), [0, 42, 42])
})
