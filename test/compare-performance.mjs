// Offline, interleaved benchmark. Both directories must already have a dist build.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const dirs = process.argv.slice(2).map((p) => path.resolve(p))
if (dirs.length !== 2) throw Error('node test/compare-performance.mjs <before> <after>')
const load = (dir, mod) => import(pathToFileURL(path.join(dir, 'dist', mod + '.js')))
const { git, save, repo } = await load(dirs[1], 'workspace')
const old = await load(dirs[0], 'runtime')
const current = await load(dirs[1], 'runtime')
const policies = await Promise.all(dirs.map((dir) => load(dir, 'policy')))
const lab = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'aw-compare-')))
process.env.AGENT_WORKFLOW_DATA_DIR = path.join(lab, 'data')
const results = {}
function project(name) {
  const root = path.join(lab, name)
  fs.mkdirSync(root)
  git(root, 'init', '-q', '-b', 'main')
  git(root, 'config', 'core.autocrlf', 'false')
  git(root, 'config', 'core.hooksPath', path.join(root, '.git/hooks'))
  save(path.join(root, '.agent-workflow/config.yaml'), fs.readFileSync(path.join(dirs[0], 'templates/config.yaml'), 'utf8'))
  save(path.join(root, 'task.md'), 'A1: check value\n')
  return repo(root)
}
function commit(r) {
  git(r.root, 'add', '.')
  git(r.root, '-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '-qm', 'fixture')
}
function call(r, version, args, input = '', env = {}) {
  const p = spawnSync(process.execPath, [path.join(dirs[version], 'dist/cli.js'), ...args], {
    input, encoding: 'utf8', cwd: r.root, windowsHide: true, timeout: 60000, env: { ...process.env, ...env },
  })
  assert.ifError(p.error)
  return { status: p.status, stdout: p.stdout, stderr: p.stderr }
}
function ok(r, version, args) {
  const p = call(r, version, args)
  assert.equal(p.status, 0, p.stderr)
  return p.stdout
}
async function compare(key, n, fn) {
  const samples = [[], []]
  for (let i = 0; i <= n; i++) {
    const values = []
    for (const v of i % 2 ? [0, 1] : [1, 0]) {
      const start = performance.now()
      values[v] = await fn(v)
      if (i) samples[v].push(+(performance.now() - start).toFixed(1))
    }
    assert.deepEqual(values[1], values[0], key)
  }
  const median = samples.map((arr) => [...arr].sort((a, b) => a - b)[Math.floor(n / 2)])
  results[key] = { median, samples }
  console.error(key, ...median)
}
try {
  const r = project('hooks')
  const baseline = (v) => policies[v].baseline(r, 'task.md')
  await compare('unbornBaseline', 9, baseline)
  commit(r)
  await compare('baseline', 9, baseline)
  const shell = { hook_event_name: 'PreToolUse', session_id: 'bench', tool_name: 'exec_command',
    tool_input: { cmd: 'git status --short' } }
  const hook = (v, input, host = 'codex', env) =>
    call(r, v, host ? ['hook', '--host', host] : ['hook'], JSON.stringify(input), env)
  const cases = []
  for (const host of ['codex','agy','gemini','claude','copilot','cursor','kiro','qwen','opencode','']) {
    cases.push([shell, host], [{ ...shell, tool_input: { cmd: 'echo 1 > a.txt' } }, host])
  }
  cases.push(
    [{ ...shell, agent_id: 'child', tool_input: { cmd: 'agent-workflow run build task.md' } }],
    [{ ...shell, tool_input: { cmd: 'agent-workflow retry id' } }, 'codex', { AGENT_WORKFLOW_WORKER: 'test' }],
    [{ hook_event_name: 'SessionStart', agent_id: 'child' }],
    [{ ...shell, tool_name: 'spawn_agent', agent_id: 'child' }],
    [{ ...shell, tool_input: { cmd: 'ls && Set-Content a.txt bad' } }],
    [{ ...shell, tool_name: 'apply_patch', tool_input: { patch: '*** Begin Patch\n*** Update File: a.txt\n*** End Patch' } }],
  )
  for (const args of cases) assert.deepEqual(hook(1, ...args), hook(0, ...args))
  results.equalHooks = cases.length
  await compare('version', 9, (v) => ok(r, v, ['--version']))
  await compare('read', 11, (v) => hook(v, shell))
  await compare('deny', 7, (v) => hook(v, { ...shell, tool_name: 'Write', tool_input: { file_path: 'src/x.js' } }))
  await compare('start', 7, (v) => hook(v, { hook_event_name: 'SessionStart', session_id: 'test' }))
  await compare('pending', 7, (v) => ok(r, v, ['status', '--pending']))

  const tree = project('tree')
  const measure = (name, owns) => compare(name, 7, (v) =>
    v ? current.captureWorker(tree, owns) : (old.captureWorker ?? old.capture)(tree, owns))
  const write = (i) => save(path.join(tree.root, 'src', 'd' + Math.floor(i / 100), i + '.txt'), 'x'.repeat(1024))
  for (let i = 0; i < 100; i++) write(i)
  commit(tree)
  await measure('clean100')
  for (let i = 100; i < 6000; i++) write(i)
  commit(tree)
  await measure('clean6000')
  fs.writeFileSync(path.join(tree.root, 'big.bin'), Buffer.alloc(32 * 1024 * 1024, 46))
  await measure('untracked32MiB')
  fs.unlinkSync(path.join(tree.root, 'big.bin'))
  save(path.join(tree.root, 'src/d0/0.txt'), 'first')
  git(tree.root, 'add', 'src/d0/0.txt')
  save(path.join(tree.root, 'src/d0/0.txt'), 'other')
  save(path.join(tree.root, 'new.txt'), 'new')
  await measure('mixed')
  await measure('scoped', ['src/d0'])
  git(tree.root, 'mv', 'src/d0/1.txt', 'moved.txt')
  fs.unlinkSync(path.join(tree.root, 'src/d1/101.txt'))
  for (const phase of ['before', 'after', 'review']) {
    const expected = old.capture(tree, ['src/d0'], phase)
    assert.deepEqual(await current.captureWorker(tree, ['src/d0'], phase), expected)
    assert.deepEqual(current.capture(tree, ['src/d0'], phase), expected)
  }
  results.renameAndDeletePhases = 3

  const runner = path.join(lab, 'adapter.cjs')
  const spec = path.join(lab, 'adapter.json')
  save(runner, "require('fs').readFileSync(0);require('child_process').execFileSync(process.execPath,['guard.cjs']);console.log('A1: ok')")
  save(spec, JSON.stringify({ executable: process.execPath, args: [runner], readOnlyArgs: [] }))
  const fixtures = dirs.map((_, v) => {
    const p = project('run' + v)
    save(path.join(p.root, 'guard.cjs'), 'if(require("./app.cjs")!==3)process.exit(1)')
    save(path.join(p.root, 'app.cjs'), 'module.exports=3')
    commit(p)
    ok(p, v, ['config', 'executor', spec])
    ok(p, v, ['config', 'set', 'defaults.platform', 'generic'])
    return p
  })
  const run = (p, v) => ok(p, v, ['run', 'build', 'task.md', '--wait']).match(/[0-9a-f-]{36}/)[0]
  const cycles = 7
  await compare('cycle', cycles, (v) => {
    const p = fixtures[v]
    const id = run(p, v)
    return JSON.parse(ok(p, v, ['done', id, 'A1: guard ok', '--json'])).status
  })
  const p = fixtures[1]
  let id = run(p, 0)
  for (let i = 0; i < 2; i++) {
    ok(p, 1, ['reject', id, 'again'])
    id = ok(p, 1, ['retry', id]).match(/[0-9a-f-]{36}/)[0]
  }
  ok(p, 1, ['done', id, 'A1: ok'])
  const metrics = JSON.parse(ok(p, 1, ['stats', '--json']))
  assert.equal(metrics.implementation.rejections, 2)
  assert.equal(metrics.implementation.firstPass, cycles + 1) // Includes the warmup.
  assert.equal(metrics.implementation.completed, cycles + 2)
  assert.equal(metrics.redispatches, 2)
  results.metrics = metrics
  const oldId = run(fixtures[0], 0)
  const rejectStale = () => {
    const result = call(fixtures[0], 1, ['done', oldId, 'A1: ok'])
    assert.equal(result.status, 1)
    assert.match(result.stderr, /变化/)
  }
  const root = fixtures[0].root
  git(root, 'checkout', '-qb', 'same-commit')
  rejectStale()
  git(root, 'checkout', '-q', 'main')
  const task = path.join(root, 'task.md')
  const content = fs.readFileSync(task, 'utf8')
  save(task, 'A1: changed')
  rejectStale()
  save(task, content)
  save(path.join(root, 'extra.txt'), 'unexpected')
  rejectStale()
  fs.unlinkSync(path.join(root, 'extra.txt'))
  results.staleRejected = ['branch', 'task', 'workspace']
  ok(fixtures[0], 1, ['done', oldId, 'A1: ok'])
  const newId = run(p, 1)
  ok(p, 0, ['done', newId, 'A1: ok'])
  results.crossVersionDone = true
  console.log(JSON.stringify(results, null, 2))
} finally {
  fs.rmSync(lab, { recursive: true, force: true, maxRetries: 5 })
}
