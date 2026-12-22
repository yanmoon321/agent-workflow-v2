import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tempProject } from './fixture.mjs'
import { fixture } from './knowledge-fixture.mjs'
import { git, hash, json, repo, save, text } from '../dist/workspace.js'
import { baseline } from '../dist/policy.js'
import { capture, captureWorker } from '../dist/runtime.js'
import { put, record } from '../dist/jobs.js'
import { attemptLog } from '../dist/monitor.js'
import { summarize } from '../dist/stats.js'

test('任务基线兼容旧摘要，识别首次提交、同提交换分支、分离 HEAD 和歧义引用', (t) => {
  const root = tempProject(t, 'aw-baseline-')
  git(root, 'init', '-q', '-b', 'main')
  const r = repo(root)
  const task = 'task.md'
  const source = 'A1: test'
  save(root + '/' + task, source)
  const check = (oid, branch) => {
    const expected = hash(json([source, oid, branch]))
    assert.equal(baseline(r, task), expected)
    assert.notEqual(baseline(r, task, 'A1: changed'), expected)
  }
  check('unborn', 'main')
  git(root, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-qm', 'initial')
  const oid = git(root, 'rev-parse', '--verify', 'HEAD')
  check(oid, 'main')
  git(root, 'checkout', '-qb', 'feature/中文')
  check(oid, 'feature/中文')
  git(root, 'checkout', '-q', '--detach')
  check(oid, '')
  git(root, 'checkout', '-q', 'main')
  git(root, 'update-ref', 'refs/tags/HEAD', oid)
  check(oid, 'main')
})

test('标准只读 Hook 不加载项目配置校验模块', (t) => {
  const { call } = fixture(t)
  const guard = `import {registerHooks} from 'node:module'
    registerHooks({load(url, context, next) {
      if (url.endsWith('/dist/schema.js')) throw Error('unexpected schema import')
      return next(url, context)
    }})`
  const env = { NODE_OPTIONS: '--import=data:text/javascript,' + encodeURIComponent(guard) }
  const event = { hook_event_name: 'PreToolUse', tool_name: 'exec_command', tool_input: { cmd: 'git status' } }
  assert.deepEqual(JSON.parse(call(['hook', '--host', 'codex'], env, 0, JSON.stringify(event)).stdout), {})
})

test('只读快速路径保留写入、执行者和宿主的权限判断', (t) => {
  const { call } = fixture(t)
  const shell = (cmd, args = [], env = {}, extra = {}) =>
    call(['hook', '--host', 'codex', ...args], env, 0, JSON.stringify({
      hook_event_name: 'PreToolUse', tool_name: 'exec_command', tool_input: { cmd }, ...extra,
    })).stdout
  assert.deepEqual(JSON.parse(shell('git status --short')), {})
  assert.match(shell('git status && echo test > src/editor.ts'), /deny/)
  assert.match(shell('agent-workflow run build task.md', [], { AGENT_WORKFLOW_WORKER: randomUUID() }), /递归/)
  assert.match(shell('agent-workflow retry id', [], {}, { agent_id: 'child' }), /递归/)
  assert.match(shell('git status', ['--start']), /SessionStart/)
  const read = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } })
  assert.equal(call(['hook', '--host', 'kiro'], {}, 0, read).stdout, '')
})

test('并行与同步快照在跨范围暂存、删除、同长度修改、共享输入和链接下保持一致', async (t) => {
  const { r, f, write } = fixture(t)
  const owns = ['src']
  const check = async (phase) => {
    const after = await captureWorker(r, owns, phase)
    assert.deepEqual(after, capture(r, owns, phase))
    return after
  }
  const first = await check('before')
  write('src/editor.ts', 'next')
  const edited = await check('after')
  assert.notEqual(edited.full, first.full)
  assert.equal(edited.outside, first.outside)
  git(r.root, 'mv', 'src/editor.ts', '移出 src.ts')
  fs.unlinkSync(f('移出 src.ts'))
  write('package.json', '{}')
  await check('before')
  await check('after')
  await check('review')
  const bin = f('blob.bin')
  fs.writeFileSync(bin, Buffer.alloc(160000, 9))
  const a = await captureWorker(r)
  fs.writeFileSync(bin, Buffer.alloc(160000, 8))
  assert.notEqual((await captureWorker(r)).full, a.full)
  if (process.platform !== 'win32') fs.symlinkSync('blob.bin', f('link'))
  assert.deepEqual(await captureWorker(r), capture(r))
  await assert.rejects(captureWorker({ ...r, root: f('does-not-exist') }))
})

test('统计按续派链计算退回与首次通过，独立审查、坏记录和缺失历史分列', (t) => {
  const { r, call } = fixture(t)
  const start = '2026-01-01T00:00:00Z'
  const job = (status, data = {}) => {
    const j = { id: randomUUID(), root: r.root, task: 'same.md', role: 'build', status, start, ...data }
    put(r, j)
    return j
  }
  const empty = JSON.parse(call(['stats', '--json']).stdout)
  assert.equal(empty.implementation.firstPassRate, null)
  assert.equal(empty.reportedCostUsd.sum, null)
  const a = job('superseded', { rounds: 1 })
  const b = job('superseded', { previous: a.id, rounds: 2 })
  const c = job('done', { previous: b.id, rounds: 2, confirmedAt: '2026-01-01T00:00:08Z' })
  job('done')
  job('done', { parent: c.id, readOnly: true })
  job('closed')
  job('review')
  job('done', { previous: randomUUID() })
  const loop = randomUUID()
  job('superseded', { id: loop, previous: loop })
  save(record(r, randomUUID()), '{bad')
  const original = text(record(r, c.id))
  const s = JSON.parse(call(['stats', '--json']).stdout)
  assert.deepEqual(s.implementation, {
    completed: 2, firstPass: 1, firstPassRate: 0.5, closed: 1, open: 1, rejections: 2,
    excludedRecords: 2, timedChains: 1, medianDeliveryMs: 8000,
  })
  assert.equal(s.readOnly.completed, 1)
  assert.equal(s.invalidRecords, 1)
  assert.equal(text(record(r, c.id)), original)
  assert.match(call(['stats']).stdout, /报告费用 USD 未知/)
  call(['stats', '--recent', '1'], {}, 1)
})

test('尝试用量按实际平台分组，缺失、截断、无效和未结束的记录不冒充零成本', (t) => {
  const { r, call } = fixture(t)
  const id = randomUUID()
  const trace = (provider, ms, outcome) => ({
    provider, start: new Date(0).toISOString(), end: ms && new Date(ms).toISOString(), outcome,
  })
  const j = {
    id, status: 'review', attempts: 5,
    attemptHistory: [trace('codex', 100, 'quota'), trace('generic', 300, 'ok'),
      trace('generic', 400, 'ok'), trace('codex', 500, 'ok'), trace('generic', undefined, 'running')],
  }
  put(r, j)
  const log = (attempts, body) => save(attemptLog(r, { id, attempts }), body)
  log(1, 'PRIVATE\ntokens used\r\n12,345\r\n')
  const event = { type: 'agent-workflow.usage', inputTokens: 20, cachedInputTokens: 8, outputTokens: 3, costUsd: 0.01 }
  log(2, 'PRIVATE\n' + JSON.stringify(event) + '\n')
  log(3, JSON.stringify({ ...event, inputTokens: -1 }))
  log(4, 'tokens used\n123\ncontinued text')
  log(5, JSON.stringify(event))
  const output = call(['stats', '--json']).stdout
  assert.doesNotMatch(output, /PRIVATE|same\.md/)
  const s = JSON.parse(output)
  assert.equal(s.attempts, 5)
  assert.equal(s.timed, 4)
  assert.equal(s.medianMs, 350)
  assert.equal(s.platforms.codex.attempts, 2)
  assert.equal(s.platforms.generic.ok, 2)
  assert.deepEqual(s.reportedTokens, { samples: 2, sum: 12368 })
  assert.deepEqual(s.reportedCostUsd, { samples: 1, sum: 0.01 })
  assert.equal(s.cachedInputTokens.sum, 8)
  log(1, 'tokens used\n12,34')
  log(2, '{bad')
  assert.equal(summarize(r).reportedTokens.sum, null)
})
