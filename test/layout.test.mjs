import { tempProject } from './fixture.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { cli, git, hash, json, locked, repo, save, text } from '../dist/workspace.js'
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

test('本机记录位于用户目录，Git 不再列出 runtime，项目配置和交付文件仍受检查', (t) => {
  const { r, f, aw, exclude } = fixture(t)
  assert.equal(r.state, r.external)
  assert.equal(path.dirname(path.dirname(r.state)), process.env.AGENT_WORKFLOW_DATA_DIR)
  const before = snapshot(r)
  aw('config', 'set', 'defaults.timeoutMinutes', '37')
  assert.equal(config(r.root).defaults.timeoutMinutes, 37)
  assert.equal(snapshot(r), before)
  assert.equal(fs.existsSync(f('.git/agent-workflow')), false)
  assert.equal(fs.existsSync(f('.gitignore')), false)
  assert.equal(text(exclude), 'own.exclude\n')
  assert.doesNotMatch(git(r.root, 'status', '--porcelain', '-uall'), /runtime|local\.yaml/)
  assert.ok(!fs.existsSync(f('.agent-workflow/runtime')))
  assert.ok(fs.existsSync(path.join(r.state, 'local.yaml')))
  aw('config', 'set', 'defaults.timeoutMinutes', '38')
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
  assert.equal(fs.existsSync(f('.agent-workflow/runtime/local.yaml')), false)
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
  assert(!fs.existsSync(f(name)))
  assert.match(text(f('.agents/skills/agent-workflow/references/handoff.md')), /docs\/workflow\/handoff\//)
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

function legacyState(t) {
  const ctx = fixture(t)
  const { r, f, aw } = ctx
  aw('config', 'set', 'defaults.timeoutMinutes', '38')
  const old = f('.agent-workflow/runtime')
  assert.equal(path.dirname(path.dirname(r.state)), fs.realpathSync(process.env.AGENT_WORKFLOW_DATA_DIR))
  assert.equal(path.dirname(path.dirname(old)), r.root)
  fs.renameSync(r.state, old)
  return { ...ctx, old }
}

test('升级等待旧工作树复查，切换后保留偏好、回执和备份，不继承一次性权限或写回旧目录', (t) => {
  const { aw, old, r } = legacyState(t)
  const id = randomUUID()
  const ticket = path.join('confirm', 'token.json')
  save(path.join(old, ticket), '{}')
  save(path.join(old, 'backups', 'copy.md'), 'original')
  const before = snapshot(r)
  save(path.join(old, 'runs', id + '.json'), json({ id, root: r.root, status: 'review', snapshot: before }))
  aw('update')
  assert.equal(repo(r.root).state, old)
  assert.equal(snapshot(r), before)
  aw('close', id, '已核对')
  aw('update')
  assert.equal(repo(r.root).state, r.external)
  assert.equal(config(r.root).defaults.timeoutMinutes, 38)
  assert.equal(jobs(r)[0].status, 'closed')
  assert.ok(!fs.existsSync(path.join(r.state, ticket)))
  assert.equal(text(path.join(r.state, 'backups', 'copy.md')), 'original')
  assert.throws(() => locked(old, () => assert.fail('stale write')), /已切换/)
  const prefs = text(path.join(old, 'local.yaml'))
  aw('config', 'set', 'defaults.timeoutMinutes', '39')
  aw('update')
  assert.equal(config(r.root).defaults.timeoutMinutes, 39)
  assert.equal(text(path.join(old, 'local.yaml')), prefs)
})
test('Git 跟踪的旧本机配置不能授权，也不能随升级转入可信位置', (t) => {
  const { aw, r } = legacyState(t)
  aw('config', 'set', 'providers.codex.autoApproval', 'true')
  git(r.root, 'add', '-f', '.agent-workflow/runtime/local.yaml')
  assert.equal(config(r.root).providers.codex.autoApproval, false)
  assert.throws(() => aw('update'), /纳入 Git/)
  assert.ok(!fs.existsSync(r.external))
})
test('独立仓库不共享运行数据，拒绝仓库内、相对和链接数据根', (t) => {
  const { dir, f, r } = fixture(t)
  const other = path.join(dir, 'second')
  fs.mkdirSync(other)
  git(other, 'init', '-q')
  assert.notEqual(repo(other).state, r.state)
  const source = process.env.AGENT_WORKFLOW_DATA_DIR
  try {
    process.env.AGENT_WORKFLOW_DATA_DIR = f('tmp')
    assert.throws(() => repo(r.root), /工作区外/)
    process.env.AGENT_WORKFLOW_DATA_DIR = 'relative'
    assert.throws(() => repo(r.root), /绝对路径/)
    const link = path.join(dir, 'link')
    fs.symlinkSync(r.root, link, process.platform === 'win32' ? 'junction' : 'dir')
    process.env.AGENT_WORKFLOW_DATA_DIR = link
    assert.throws(() => repo(r.root), /符号链接/)
  } finally {
    process.env.AGENT_WORKFLOW_DATA_DIR = source
  }
})
test('技能按需引用随包安装，保留用户修改并移除未改的受管文件', (t) => {
  const { aw, f } = fixture(t)
  const base = '.agents/skills/agent-workflow/'
  const refs = [...text(f(base + 'SKILL.md')).matchAll(/\]\((references\/[^)]+\.md)\)/g)].map((m) => m[1])
  assert.equal(new Set(refs).size, 5)
  for (const ref of refs) assert.ok(text(f(base + ref)).trim().length)
  const custom = f(base + refs[0])
  save(custom, 'custom')
  aw('update')
  assert.equal(text(custom), 'custom')
  aw('uninstall')
  assert.equal(text(custom), 'custom')
  for (const ref of refs.slice(1)) assert.ok(!fs.existsSync(f(base + ref)))
})
