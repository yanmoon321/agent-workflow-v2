import { data, templateYaml } from '../dist/yaml-config.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { parse } from 'yaml'
import { tempProject } from './fixture.mjs'
import { repo, git, save, cli, text, json } from '../dist/workspace.js'
import { config } from '../dist/config.js'
import { install } from '../dist/install.js'
import { recordWork, setNote, recall, connectNotes } from '../dist/knowledge.js'
import { snapshot } from '../dist/runtime.js'
import { record } from '../dist/jobs.js'
import { hostHook } from '../dist/session.js'

const example = [
  '编辑器 自动保存',
  'src/editor.ts 旧结果覆盖新内容，采用单调版本号',
  '回包乱序通过，弱网未测',
]
const lesson = ['editor', '回包', '只接受最新版本，已用乱序响应验证', 'src/editor.ts']
const base =
  'schema: comet.project.v1\ndefault_workflow: native\nnative:\n  artifact_root: docs\nknowledge:\n  provider: local\n'
function fixture(t, opts = []) {
  const root = tempProject(t, 'aw local notes ')
  const f = (p) => path.join(root, p)
  const write = (p, s) => save(f(p), s)
  const read = (p) => text(f(p))
  git(root, 'init', '-q', '-b', 'main')
  write('src/editor.ts', 'test')
  git(root, 'add', 'src/editor.ts')
  git(
    root,
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=f@local.invalid',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-qm',
    'test',
  )
  const r = repo(root)
  install(r, 'init', opts, data(templateYaml()))
  const c = config(r)
  const call = (args, env = {}, status = 0, input = '') => {
    const result = spawnSync(process.execPath, [cli, ...args], {
      cwd: root,
      windowsHide: true,
      encoding: 'utf8',
      timeout: 30000,
      env: { ...process.env, ...env },
      input,
    })
    assert.equal(result.status, status, result.stderr + result.stdout)
    return result
  }
  return { r, f, write, read, c, call }
}

test('普通需求按内容重试幂等，同日同名的不同决策分别保留，手改不被覆盖', (t) => {
  const { r, f, read, write, call } = fixture(t)
  assert.equal(fs.existsSync(f('docs/worklog')), false)
  const when = new Date(2026, 1, 1, 23, 59)
  recordWork(r, example, when)
  const names = () => fs.readdirSync(f('docs/worklog'))
  const target = 'docs/worklog/' + names()[0]
  assert.match(target, /2026-02-01-编辑器-自动保存/)
  assert.match(read(target), /弱网未测/)
  recordWork(r, example, when)
  assert.equal(names().length, 1)
  recordWork(r, [...example.slice(0, 2), '补测通过'], when)
  assert.equal(names().length, 2)
  write(target, '人工补充')
  assert.throws(() => recordWork(r, example, when), /修改/)
  assert.equal(read(target), '人工补充')
  write('.gitignore', 'docs/\n')
  const res = call(['record', ...example])
  assert.match(res.stderr, /Git 忽略/)
  assert.match(res.stdout, /docs\/worklog\//)
  assert.equal(fs.existsSync(f('docs/AI-NOTES.md')), false)
})

test('新模块自动登记，同键更新，不丢其他条目、手写小节、路径映射和换行', (t) => {
  const { r, c, write, read, f, call } = fixture(t, ['--full'])
  const idx = 'docs/AI-NOTES.md',
    note = 'docs/ai-notes/editor.md'
  const header =
    '\uFEFF# 原有索引\r\n\r\n### other\r\n- 笔记：\x60docs/ai-notes/other.md\x60\r\n- 代码：\x60src/editor.ts\x60\r\n'
  write(idx, header)
  write('docs/ai-notes/other.md', '另一个模块')
  setNote(r, c, lesson)
  assert.ok(fs.readFileSync(f(idx), 'utf8').startsWith(header))
  const first = read(idx)
  setNote(r, c, lesson)
  setNote(r, c, ['editor', '第二条', '保留本地草稿'])
  assert.equal(read(idx), first)
  assert.equal(read(note).split('**回包**').length, 2)
  write(note, read(note) + '\n## 自定义段\n人工保留\n')
  write('src/session.ts', 'new')
  setNote(r, c, ['editor', '回包', '按会话递增，双标签页实测通过', 'src/session.ts'])
  assert.equal(read(idx).split('### editor').length, 2)
  assert.doesNotMatch(read(idx), /(?<!\r)\n/)
  assert.match(read(note), /保留本地草稿/)
  assert.match(read(note), /人工保留/)
  assert.doesNotMatch(read(note), /只接受最新版本/)
  assert.match(call(['notes', 'editor']).stdout, /可能过期/)
  assert.match(call(['recall', 'src/session.ts']).stdout, /按会话递增/)
  assert.doesNotMatch(call(['recall', 'src/editor.ts']).stdout, /按会话递增/)
  write(note, read(note).replace('按会话递增', '手工更新'))
  assert.throws(() => setNote(r, c, lesson), /手改/)
  assert.match(read(note), /手工更新/)
  const original = read(idx)
  install(r, 'update', [])
  install(r, 'uninstall', [])
  assert.equal(read(idx), original)
  assert.match(read(note), /手工更新/)
})

test('未授权路径、无效内容、超长条目及符号链接不会写到项目外或留下孤立索引', (t) => {
  const { r, c, write, f, read } = fixture(t)
  for (const bad of [
    [],
    ['x', 'y', 'TODO'],
    ['x', 'y', '\n'],
    ['x', 'a\nb', 'ok'],
    ['a'.repeat(73), 'x', 'y'],
  ])
    assert.throws(() => recordWork(r, bad))
  assert.throws(() => setNote(r, c, ['../bad', 'key', 'text', 'src/editor.ts']))
  assert.throws(() => setNote(r, c, ['one', 'key', 'text', '../bad']))
  assert.throws(() => setNote(r, c, ['one', 'key', 'text', '.git/config']))
  assert.throws(() => setNote(r, c, ['one', 'key', 'text', 'src/x.ts']))
  assert.throws(() => setNote(r, c, ['one', 'key', 'text']))
  assert.equal(fs.existsSync(f('docs/AI-NOTES.md')), false)
  write('docs/ai-notes/editor.md', '用户手工文档')
  assert.throws(() => setNote(r, c, lesson), /未登记/)
  const alias = f('outside')
  fs.mkdirSync(alias)
  fs.symlinkSync(alias, f('docs/worklog'), process.platform === 'win32' ? 'junction' : 'dir')
  assert.throws(() => recordWork(r, example), /符号链接/)
  assert.throws(() => recall(r, ['自动保存']), /符号链接/)
  assert.deepEqual(fs.readdirSync(alias), [])
  fs.unlinkSync(f('docs/worklog'))
  write(
    'docs/AI-NOTES.md',
    '### editor\n- 笔记：\x60docs/ai-notes/editor.md\x60\n- 代码：\x60src/editor.ts\x60\n',
  )
  c.documents.noteBudgetKiB = 1
  write('docs/ai-notes/editor.md', '测'.repeat(341))
  assert.throws(() => setNote(r, c, lesson), /容量/)
  assert.equal(read('docs/ai-notes/editor.md'), '测'.repeat(341))
})

test('保护外部复验快照，拒绝外部执行者和可识别的原生子会话代写', (t) => {
  const { r, c, call, f } = fixture(t)
  for (const command of [
    'agent-workflow record a b c',
    'agent-workflow.cmd notes --set demo X test',
    'agent-workflow notes --connect',
  ]) {
    const result = hostHook(r, c, 'codex', {
      hook_event_name: 'PreToolUse',
      agent_id: 'child',
      tool_name: 'exec_command',
      tool_input: { command },
    })
    assert.match(JSON.stringify(result), /不得递归派发/)
  }
  assert.match(call(['record', ...example], { AGENT_WORKFLOW_WORKER: 'test' }, 1).stderr, /主会话/)
  const id = randomUUID()
  save(
    record(r, id),
    json({
      id,
      root: r.root,
      status: 'review',
      role: 'build',
      task: 'a.md',
      baseline: 'base',
      provider: 'codex',
      fallback: null,
      readOnly: false,
      start: '2026-01-01',
      pid: 1,
      attempts: 1,
      revision: 'rev',
      snapshot: snapshot(r),
    }),
  )
  assert.throws(() => recordWork(r, example), /待复验/)
  assert.throws(() => setNote(r, c, lesson), /待复验/)
  assert.throws(() => connectNotes(r), /待复验/)
  assert.equal(fs.existsSync(f('docs/worklog')), false)
})

test('按需查询有界，未知位置不读取，深查要求本地知识来源', (t) => {
  const { r, c, f, read, write, call } = fixture(t)
  for (let i = 0; i < 20; i++)
    write(
      'docs/worklog/2026-04-' + String(i + 1).padStart(2, '0') + '-编辑器.md',
      '# 编辑器\n' + '经验'.repeat(8000),
    )
  write('private.txt', 'MUST_NOT_SHOW')
  write('docs/AI-NOTES.md', '### 编辑器\n- 笔记：\x60private.txt\x60\n- 代码：\x60src/editor.ts\x60\n')
  const response = call(['recall', '编辑器']).stdout
  assert.ok(Array.from(response).length <= 1000)
  assert.match(response, /2026-04-20/)
  assert.match(response, /还有更多/)
  assert.doesNotMatch(response, /MUST_NOT_SHOW|2026-04-01/)
  assert.match(call(['recall', '不存在']).stdout, /未命中/)
  for (const name of ['remote', 'unknown']) {
    const input = base.replace('provider: local', 'provider: ' + name)
    write('.comet/config.yaml', input)
    assert.throws(() => recall(r, ['--deep', '编辑器']), /本地/)
    assert.throws(() => connectNotes(r), /配置/)
    assert.equal(read('.comet/config.yaml'), input)
  }
  const ev = { hook_event_name: 'SessionStart', session_id: 'fresh' }
  const a = hostHook(r, c, 'codex', ev)
  fs.writeFileSync(f('docs/AI-NOTES.md'), '故障历史'.repeat(200000))
  assert.deepEqual(hostHook(r, c, 'codex', ev), a)
  assert.doesNotMatch(JSON.stringify(a), /MUST_NOT_SHOW|故障历史|编辑器/)
})

test('显式接入 Comet 保留用户配置，可重复运行，项目无须启动 Native 变更', (t) => {
  const { r, c, read, write, f, call } = fixture(t)
  const cfg = '.comet/config.yaml'
  recordWork(r, example)
  setNote(r, c, lesson)
  assert.equal(fs.existsSync(f(cfg)), false)
  const orig = base + '  local:\n    include:\n      - "docs/custom/**/*.md" # 保留\n    max_total_mb: 20\n'
  write(cfg, orig.replace(/\n/g, '\r\n'))
  call(['notes', '--connect'])
  const linked = read(cfg)
  assert.match(linked, /# 保留/)
  assert.doesNotMatch(linked, /(?<!\r)\n/)
  const next = parse(orig)
  next.knowledge.local.include.push('docs/worklog/**/*.md', 'docs/ai-notes/**/*.md')
  assert.deepEqual(parse(linked), next)
  connectNotes(r)
  assert.equal(read(cfg), linked)
  const local = {
    COMET_DAEMON: 'off',
    COMET_TELEMETRY_DISABLED: '1',
    DO_NOT_TRACK: '1',
    HOME: r.root,
    USERPROFILE: r.root,
    LOCALAPPDATA: f('local'),
    APPDATA: f('roaming'),
    XDG_CACHE_HOME: f('cache'),
    XDG_CONFIG_HOME: f('conf'),
  }
  assert.match(call(['recall', '--deep', '单调版本号'], local).stdout, /docs\/worklog\//)
  assert.match(call(['recall', '--deep', '乱序响应验证'], local).stdout, /docs\/ai-notes\//)
  assert.equal(fs.existsSync(f('docs/comet/changes')), false)
  assert.equal(read(cfg), linked)
})

test('按原始模块范围检索，更新索引不覆盖自定义路径描述与重复模块', (t) => {
  const { r, c, write, read } = fixture(t)
  const p = 'docs/AI-NOTES.md'
  for (const custom of [
    '### editor\n- 笔记：\x60other.md\x60\n- 代码：\x60src\x60\n',
    '### editor\n### Editor\n',
    '### editor\n- 笔记：\x60docs/ai-notes/editor.md\x60\n- 代码：\x60src\x60 人工说明\n',
  ]) {
    write(p, custom)
    write('docs/ai-notes/editor.md', '人工维护')
    assert.throws(() => setNote(r, c, lesson))
    assert.equal(read('docs/ai-notes/editor.md'), '人工维护')
    assert.equal(read(p), custom)
  }
})

test('同键幂等，迁移多条路径，手写备注与不相干模块保持不变', (t) => {
  const { r, c, write, read, f } = fixture(t)
  write('src/models.ts', 'source')
  setNote(r, c, [...lesson, 'src/models.ts'])
  const first = read('docs/AI-NOTES.md')
  setNote(r, c, lesson.slice(0, 3))
  assert.equal(read('docs/AI-NOTES.md'), first)
  write('src/new.ts', 'replacement')
  fs.unlinkSync(f('src/models.ts'))
  setNote(r, c, [...lesson, 'src/new.ts'])
  assert.match(read('docs/AI-NOTES.md'), /src\/new\.ts/)
  assert.doesNotMatch(read('docs/AI-NOTES.md'), /src\/models\.ts/)
  assert.throws(() => recordWork(r, ['任务', 'Authorization: Bearer fixture-secret-value', '未测']), /私密/)
  assert.equal(fs.existsSync(f('docs/worklog')), false)
})

test('配置缺失、非法或引用共享 YAML 节点时不自动初始化、不切换来源', (t) => {
  const { r, write, read, f } = fixture(t)
  const cfg = '.comet/config.yaml'
  assert.throws(() => connectNotes(r))
  assert.equal(fs.existsSync(f(cfg)), false)
  for (const s of [
    base + '  local:\n    include: false\n',
    base + '  local: [',
    base + '  local:\n    include: &shared []\ncopy: *shared\n',
  ]) {
    write(cfg, s)
    assert.throws(() => connectNotes(r))
    assert.equal(read(cfg), s)
  }
})

test('标准读取无需解析角色配置，写入、原生调用和旧版确认仍须验证', (t) => {
  const { call, write } = fixture(t)
  write('.agent-workflow/config.yaml', 'invalid: [')
  const input = (tool_name) =>
    json({
      hook_event_name: 'PreToolUse',
      tool_name,
      session_id: 'case',
      tool_input: { command: 'git status -sb', file_path: 'src/editor.ts' },
    })
  assert.equal(call(['hook', '--host', 'codex'], {}, 0, input('exec_command')).stdout.trim(), '{}')
  for (const tool of ['Edit', 'spawn_agent'])
    assert.ok(call(['hook', '--host', 'codex'], {}, 2, input(tool)).stderr)
  assert.ok(call(['hook'], {}, 2, input('exec_command')).stderr)
})
