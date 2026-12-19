import { tempProject } from './fixture.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { cli, git, hash, json, repo, save, text } from '../dist/workspace.js'
import { config } from '../dist/config.js'
import { jobs } from '../dist/jobs.js'
import { snapshot } from '../dist/runtime.js'

function fixture(t) {
  const dir = tempProject(t, 'layout-')
  const root = path.join(dir, '测试 repo')
  fs.mkdirSync(root)
  git(root, 'init', '-q', '-b', 'main')
  git(root, 'config', 'core.autocrlf', 'false')
  const f = (n) => path.join(root, n)
  const aw = (...args) =>
    execFileSync(process.execPath, [cli, ...args], {
      cwd: root,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 30000,
    })
  const exclude = f('.git/info/exclude')
  save(exclude, 'own.exclude\n')
  aw('init')
  return { r: repo(root), dir, f, aw, exclude }
}

test('本机记录对 Git 可见，工作区核验仅排除 runtime，项目配置和交付文件仍受检查', (t) => {
  const { r, f, aw, exclude } = fixture(t)
  assert.equal(r.state, f('.agent-workflow/runtime'))
  const before = snapshot(r)
  aw('config', 'set', 'defaults.timeoutMinutes', '37')
  assert.equal(config(r.root).defaults.timeoutMinutes, 37)
  assert.equal(snapshot(r), before)
  assert.equal(fs.existsSync(f('.git/agent-workflow')), false)
  assert.equal(fs.existsSync(f('.gitignore')), false)
  assert.equal(text(exclude), 'own.exclude\n')
  assert.match(git(r.root, 'status', '--porcelain', '-uall'), /\.agent-workflow\/runtime\/local\.yaml/)
  git(r.root, 'add', '.agent-workflow/runtime')
  aw('config', 'set', 'defaults.timeoutMinutes', '38')
  assert.equal(snapshot(r), before)
  fs.unlinkSync(f('.agent-workflow/runtime/local.yaml'))
  assert.equal(snapshot(r), before)
  const configFile = f('.agent-workflow/config.yaml')
  const initial = text(configFile)
  save(configFile, initial + '\n')
  assert.notEqual(snapshot(r), before)
  save(configFile, initial)
  assert.equal(snapshot(r), before)
  save(f('feature.ts'), 'changed')
  assert.notEqual(snapshot(r), before)
})

test('关联工作树共用主工作树的本机配置和报告，分支配置独立', (t) => {
  const { r, dir, f, aw } = fixture(t)
  git(r.root, 'add', '.agent-workflow/config.yaml')
  git(r.root, '-c', 'user.email=test@example.invalid', '-c', 'user.name=Test', 'commit', '-qm', 'seed')
  aw('config', 'set', 'defaults.timeoutMinutes', '33')
  const linked = path.join(dir, 'linked')
  git(r.root, 'worktree', 'add', '-q', '-b', 'linked', linked)
  const other = repo(linked)
  assert.equal(other.state, r.state)
  assert.equal(config(linked).defaults.timeoutMinutes, 33)
  aw('config', 'set', 'providers.codex.autoApproval', 'true')
  assert.equal(config(linked).providers.codex.autoApproval, true)
  git(r.root, 'add', '.agent-workflow/runtime/local.yaml')
  assert.equal(config(linked).providers.codex.autoApproval, false)
  assert.equal(config(linked).defaults.timeoutMinutes, 33)
  const id = randomUUID()
  save(path.join(other.state, 'runs', id + '.json'), json({ id, root: linked, status: 'review' }))
  assert.equal(jobs(r)[0].root, linked)
  assert.equal(fs.existsSync(path.join(linked, '.agent-workflow/runtime')), false)
  const before = text(f('.agent-workflow/config.yaml'))
  save(path.join(linked, '.agent-workflow/config.yaml'), before + '\n')
  assert.equal(text(f('.agent-workflow/config.yaml')), before)
})

test('从旧版升级一次性复制偏好和报告，跳过旧授权、锁和后续同名文件', (t) => {
  const { r, f, aw } = fixture(t)
  const old = f('.git/agent-workflow')
  const prefs = json({ 'defaults.timeoutMinutes': 26 })
  const id = randomUUID()
  save(path.join(old, 'local.json'), prefs)
  save(path.join(old, 'runs', id + '.json'), json({ id, root: r.root, status: 'closed' }))
  save(path.join(old, 'runs', id + '.md'), 'history')
  save(path.join(old, 'confirm', 'abc.json'), '{}')
  save(path.join(old, 'executors.json'), '{}')
  fs.mkdirSync(path.join(old, 'dispatch.lock'))
  aw('update')
  assert.equal(config(r.root).defaults.timeoutMinutes, 26)
  assert.equal(jobs(r)[0].id, id)
  assert.equal(text(path.join(r.state, 'runs', id + '.md')), 'history')
  assert.equal(text(path.join(r.state, 'executors.json')), '{}')
  assert.equal(fs.existsSync(path.join(r.state, 'confirm')), false)
  assert.equal(fs.existsSync(path.join(r.state, 'dispatch.lock')), false)
  aw('config', 'unset', 'defaults.timeoutMinutes')
  aw('update')
  assert.notEqual(config(r.root).defaults.timeoutMinutes, 26)
  assert.equal(text(path.join(old, 'local.json')), prefs)
  assert.equal(text(path.join(old, 'runs', id + '.md')), 'history')
})

test('升级时先接手旧报告，待复查的工作树快照保持有效，收尾后才替换模板', (t) => {
  const { r, f, aw } = fixture(t)
  const name = '.agent-workflow/WORKFLOW.md'
  const manifest = f('.agent-workflow/install.json')
  const plan = JSON.parse(text(manifest))
  const old = 'previous instructions\n'
  save(f(name), old)
  plan.assets[name] = hash(old)
  save(manifest, json(plan))
  const id = randomUUID()
  const before = snapshot(r)
  const job = { id, root: r.root, status: 'review', snapshot: before }
  save(f('.git/agent-workflow/runs/' + id + '.json'), json(job))
  aw('update')
  assert.equal(text(f(name)), old)
  assert.equal(snapshot(r), before)
  assert.equal(jobs(r)[0].id, id)
  aw('close', id, 'reviewed')
  aw('update')
  assert.match(text(f(name)), /workflow\/handoff\//)
  assert.equal(jobs(r)[0].status, 'closed')
})

test('损坏历史单独报告，写入检查保守拒绝，旧记录仍可读', (t) => {
  const { r, f, aw } = fixture(t)
  const good = randomUUID(),
    broken = randomUUID(),
    mismatch = randomUUID()
  const target = (id) => path.join(r.state, 'runs', id + '.json')
  save(target(good), json({ id: good, root: r.root, status: 'closed', provider: 'gpt' }))
  save(target(broken), '{"privateId":"do-not-echo"')
  save(target(mismatch), json({ id: good, root: r.root, status: 'running', pid: 42 }))
  const status = JSON.parse(aw('status', '--json'))
  assert.equal(status.total, 1)
  assert.equal(status.jobs[0].provider, 'codex')
  assert.deepEqual(status.invalidRecords.sort(), [broken, mismatch].sort())
  assert.doesNotMatch(JSON.stringify(status), /do-not-echo/)
  assert.throws(() => jobs(r), /记录损坏/)
  assert.equal(text(target(broken)), '{"privateId":"do-not-echo"')
})
