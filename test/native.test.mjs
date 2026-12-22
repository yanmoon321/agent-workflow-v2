import { tempProject } from './fixture.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { cli, repo, git, text, save } from '../dist/workspace.js'
import { config } from '../dist/config.js'
import { hostHook } from '../dist/session.js'
import { jobs, put } from '../dist/jobs.js'
import { hostStatus } from '../dist/hosts.js'
import { checkParallel } from '../dist/ownership.js'

const task = '.agent-workflow/tasks/ui.md'
const message = '任务书：' + task
function fixture(t, host = 'agy') {
  const dir = tempProject(t, 'native-project-')
  git(dir, 'init', '-q', '-b', 'main')
  const r = { ...repo(dir), host }
  const f = (rel) => path.join(dir, rel)
  save(f(task), 'A1: edit title\n负责路径：src/ui.ts\n')
  const init = spawnSync(process.execPath, [cli, 'init', '--host', host], {
    cwd: dir,
    windowsHide: true,
    encoding: 'utf8',
  })
  assert.equal(init.status, 0, init.stderr)
  const c = config(r, host)
  const hook = (event) => hostHook(r, c, host, event)
  const invoke = (name, args, child = false) =>
    hook(
      host === 'agy'
        ? {
            hookEventName: 'PreToolUse',
            rootConversationId: 'mother',
            conversationId: child ? 'child' : 'mother',
            toolCall: { name, args },
          }
        : {
            hook_event_name: 'PreToolUse',
            session_id: 'mother',
            agent_id: child ? 'child' : undefined,
            tool_name: name,
            tool_input: args,
          },
    )
  const aw = (...args) =>
    spawnSync(process.execPath, [cli, ...args], {
      cwd: dir,
      windowsHide: true,
      encoding: 'utf8',
      timeout: 15000,
    })
  return { r, f, c, invoke, hook, aw }
}
const reason = (v) => v.reason || v.hookSpecificOutput?.permissionDecisionReason || ''

test('主会话按分组路径比较，同一文件和目录覆盖均拒绝，不读取任务书或落盘', (t) => {
  const { r, f, aw } = fixture(t)
  const before = fs.readdirSync(r.root, { recursive: true })
  const check = (...args) => checkParallel(r, args)
  check('--group', 'src/a', 'tests/a.ts', '--group', 'src/ab', '--group', 'b')
  for (const [a, b] of [
    ['a', 'a'],
    ['src/a/', 'src/a/ui'],
    ['src/a/ui', 'src/a'],
    ['src/a', 'src/./a'],
  ]) {
    assert.throws(() => check('--group', a, '--group', b), /重叠/)
  }
  if (process.platform === 'win32')
    assert.throws(() => check('--group', 'src/A', '--group', 'SRC\\a\\file'), /重叠/)
  for (const args of [
    ['a.md', 'b.md'],
    ['--group', 'a'],
    ['--group', '--group', 'b'],
    ['--group', '../out', '--group', 'b'],
    ['--group', '*', '--group', 'b'],
  ])
    assert.throws(() => check(...args))
  assert.equal(aw('check-task', '--parallel', '--group', 'docs/nofile.md', '--group', 'ui').status, 0)
  assert.match(aw('check-task', '--parallel', '--group', 'a', '--group', 'a/b').stderr, /a\/b/)
  assert.notEqual(aw('check-task', task, 'second.md').status, 0)
  assert.equal(aw('check-task', task).status, 0)
  assert.deepEqual(fs.readdirSync(r.root, { recursive: true }), before)
  assert.equal(fs.existsSync(f('docs/nofile.md')), false)
})

test('Agy 单次和数组启动只验当前引用，不能靠角色名称、前缀或伪参数当只读', (t) => {
  const { invoke, f, r } = fixture(t)
  const run = (args) => invoke('invoke_subagent', args)
  const valid = { TypeName: 'self', Prompt: message }
  const light = { TypeName: 'research', Prompt: '查找调用点' }
  assert.deepEqual(run(valid), {})
  assert.deepEqual(run(JSON.stringify(valid)), {})
  assert.deepEqual(run(light), {})
  assert.deepEqual(run({ Subagents: [valid, light] }), {})
  const fake = { TypeName: 'self', Role: 'research', Prompt: '只读：只看一下', readOnly: true }
  for (const a of [
    fake,
    { Prompt: 'read-only: research' },
    { Subagents: [valid, fake] },
    { Subagents: [] },
    { ...valid, Prompt: '任务书：.agent-workflow/tasks/../config.md' },
    { ...valid, Prompt: message + '\n' + message },
  ])
    assert.ok(reason(run(a)))
  save(f('.agent-workflow/tasks/unrelated.md'), '<相对文件路径>')
  assert.deepEqual(run(valid), {})
  assert.match(reason(run({ ...valid, Prompt: message.replace('ui.md', 'unrelated.md') })), /填写/)
  assert.match(reason(run({ ...valid, Prompt: message.replace('ui.md', 'absent.md') })), /未找到/)
  // Two calls can describe sequential work on the same file. There is no implicit group.
  save(f('.agent-workflow/tasks/next.md'), 'A2: revise title\n负责路径：src/ui.ts\n')
  assert.deepEqual(run({ ...valid, Prompt: message.replace('ui.md', 'next.md') }), {})
  assert.deepEqual(jobs(r), [])
})

test('跨平台、指定模型、档位及只读角色按当前角色配置校验', (t) => {
  const { invoke, c } = fixture(t)
  const agy = (args) => invoke('invoke_subagent', { TypeName: 'self', Prompt: message, ...args })
  c.roles.review.platform = 'codex'
  assert.match(reason(agy({ TypeName: 'research', Prompt: '角色：review\n' + message })), /codex/)
  c.roles.review.platform = 'agy'
  assert.match(reason(agy({ Prompt: '角色：review\n' + message })), /只读/)
  assert.deepEqual(agy({ TypeName: 'research', Prompt: '角色：review\n' + message }), {})
  c.roles.build.model = 'configured'
  c.roles.build.effort = 'high'
  assert.match(reason(agy({ Model: 'other', effort: 'high' })), /模型/)
  assert.match(reason(agy({ Model: 'configured' })), /档位/)
  assert.deepEqual(agy({ Model: 'configured', effort: 'high' }), {})
})

test('原生子会话免主会话判断，主会话仍受限，禁止递归调用内置工具或外部命令', (t) => {
  for (const host of ['agy', 'codex', 'claude']) {
    const { invoke, f, r } = fixture(t, host)
    const [name, args] =
      host === 'agy'
        ? ['invoke_subagent', { TypeName: 'self', Prompt: message }]
        : host === 'codex'
          ? ['spawn_agent', { message }]
          : ['Agent', { prompt: message }]
    assert.deepEqual(invoke(name, args), {})
    assert.match(reason(invoke(name, args, true)), /递归/)
    assert.match(
      reason(invoke('Bash', { command: 'agent-workflow.cmd run build task.md --wait' }, true)),
      /递归/,
    )
    assert.deepEqual(invoke('Bash', { command: 'git status' }, true), {})
    assert.deepEqual(invoke('Write', { file_path: 'src/ui.ts' }, true), {})
    assert.match(reason(invoke('Write', { file_path: 'src/ui.ts' })), /主会话/)
    const data = JSON.parse(text(f(hostStatus(r, host).path)))
    const reg = new RegExp((host === 'agy' ? data['agent-workflow'] : data.hooks).PreToolUse[0].matcher)
    assert.ok(reg.test(name))
    if (host === 'codex') {
      assert.ok(reason(invoke(name, { message: '只读：定位', agent_type: 'explorer' })))
      assert.deepEqual(invoke(name, { items: [{ type: 'text', text: message }] }), {})
    }
    if (host === 'claude') {
      assert.deepEqual(invoke(name, { subagent_type: 'Explore', prompt: '查找引用' }), {})
      assert.ok(reason(invoke(name, { subagent_type: 'general-purpose', prompt: '只读：查找' })))
      save(f('.claude/agents/Explore.md'), 'custom')
      assert.ok(reason(invoke(name, { subagent_type: 'Explore', prompt: '查找引用' })))
    }
  }
})

test('原生写入保留外部活动任务和待复验范围检查', (t) => {
  const { invoke, r } = fixture(t)
  const write = () => invoke('edit_file', { Path: 'src/ui.ts' }, true)
  const j = {
    id: randomUUID(),
    root: r.root,
    role: 'build',
    provider: 'agy',
    status: 'running',
    start: new Date().toISOString(),
    pid: process.pid,
    readOnly: false,
    attempts: 1,
    owns: ['src'],
  }
  put(r, j)
  assert.match(reason(write()), /写入任务/)
  put(r, { ...j, status: 'review' })
  assert.match(reason(write()), /待复验/)
  put(r, { ...j, status: 'closed' })
  assert.deepEqual(write(), {})
})

test('原生任务按任务书分工，无额外路径命令、租约或派发记录', (t) => {
  const { r, f, invoke, hook } = fixture(t)
  const parent = JSON.stringify(
    hook({ hookEventName: 'SessionStart', rootConversationId: 'm', conversationId: 'm' }),
  )
  const child = JSON.stringify(
    hook({ hookEventName: 'SessionStart', rootConversationId: 'm', conversationId: 'child' }),
  )
  assert.match(child, /同一检查.*证伪.*独立事故.*correct.*证据位置/)
  assert.doesNotMatch(parent, /证伪|独立事故|correct/)
  for (const rule of [
    /任务书：/,
    /角色：/,
    /原生/,
    /共享文件归属/,
    /独占工作树/,
    /assess [a-f0-9]{24} direct/,
    /扩围/,
    /禁止拆小/,
    /Comet.*Supervisor.*不重复派发/,
    /复验通过/,
  ])
    assert.match(parent, rule)
  assert.equal(parent.match(/[a-f0-9]{24}/g).length, 1)
  for (const s of [parent, text(f('AGENTS.md')), text(f('.agents/skills/agent-workflow/SKILL.md'))])
    assert.doesNotMatch(s, /check-task --parallel|git diff/)
  save(f(task), '负责按钮配色，公共类型由接口任务维护。')
  const before = fs.readdirSync(r.state, { recursive: true })
  assert.deepEqual(invoke('invoke_subagent', { TypeName: 'self', Prompt: message }), {})
  const next = 'docs/workflow/tasks/feature.md'
  save(f(next), '负责按钮配色，公共类型由接口任务维护。')
  assert.deepEqual(invoke('invoke_subagent', { TypeName: 'self', Prompt: '任务书：' + next }), {})
  assert.deepEqual(fs.readdirSync(r.state, { recursive: true }), before)
  assert.deepEqual(jobs(r), [])
})
