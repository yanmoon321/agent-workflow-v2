import { tempProject } from './fixture.mjs'
import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { cli } from '../dist/workspace.js'
import { cometBin } from '../dist/comet.js'

function fixture(t) {
  const dir = tempProject(t, 'dispatch-project-')
  const home = path.join(dir, 'home'),
    cwd = path.join(dir, 'repo')
  for (const d of [home, cwd]) fs.mkdirSync(d)
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    APPDATA: home,
    LOCALAPPDATA: home,
    CODEX_HOME: path.join(home, '.codex'),
    XDG_CONFIG_HOME: home,
    XDG_CACHE_HOME: home,
    COMET_DATA_DIR: path.join(home, '.comet'),
    COMET_TELEMETRY_DISABLED: '1',
    COMET_DAEMON: 'off',
    COMET_TASK: '',
    GIT_CONFIG_GLOBAL: path.join(home, 'gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_COUNT: '0',
    GIT_TERMINAL_PROMPT: '0',
  }
  // These tests intentionally exercise host-neutral installation, even inside an AI shell.
  for (const key of Object.keys(env)) {
    if (
      /^(AGENT_WORKFLOW_(?!DATA_DIR$)|CODEX_SESSION_ID|CODEX_THREAD_ID|CLAUDECODE|CLAUDE_CODE_SESSION_ID|AGY_SESSION_ID|ANTIGRAVITY_SESSION_ID|GEMINI_CLI|GEMINI_SESSION_ID|COPILOT_SESSION_ID|CURSOR_AGENT|CURSOR_TRACE_ID|KIRO_SESSION_ID|QWEN_CODE_SESSION_ID|OPENCODE)/i.test(
        key,
      )
    )
      delete env[key]
  }
  function call(program, ...args) {
    const { status, stdout, stderr, error } = spawnSync(program, args, {
      cwd,
      env,
      windowsHide: true,
      encoding: 'utf8',
      timeout: 90000,
      maxBuffer: 8 * 1024 * 1024,
    })
    if (error) throw error
    return { status, stdout, stderr }
  }
  const ok = (result) => {
    assert.equal(result.status, 0, result.stderr)
    return result.stdout.trim()
  }
  return {
    dir,
    cwd,
    call,
    ok,
    git: (...args) => ok(call('git', ...args)),
    aw: (...args) => ok(call(process.execPath, cli, ...args)),
    comet: (...args) => ok(call(process.execPath, cometBin, ...args)),
  }
}

test('安装包直接注册官方 bin，兼容入口保留参数、输出与错误码', (t) => {
  const { call, cwd, git, aw, comet } = fixture(t)
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url)))
  assert.equal(path.resolve(import.meta.dirname, '..', pkg.bin.comet), cometBin)
  for (const args of [['--version'], ['--help'], ['native', '--help'], ['--invalid-dispatch-test']]) {
    const direct = call(process.execPath, cometBin, ...args)
    assert.deepEqual(call(process.execPath, cli, 'comet', ...args), direct)
    if (args[0].includes('invalid')) assert.notEqual(direct.status, 0)
  }
  git('init', '-q')
  assert.ok(aw('init', '--comet', '--', '--help').endsWith(comet('init', '--help')))
  assert.equal(fs.existsSync(path.join(cwd, '.comet')), false)
})

test('普通项目按需复用官方本机事实，深查保留来源且无需启动工作流', (t) => {
  const { cwd, git, aw, comet, call } = fixture(t)
  git('init', '-q')
  fs.writeFileSync(path.join(cwd, 'editor.ts'), 'export const save = 1\n')
  const record = (text) =>
    aw(
      'knowledge', 'record', '.', '--id', 'model-editor-save', '--type', 'topology',
      '--title', '保存入口', '--text', text, '--paths', 'editor.ts', '--evidence', 'editor.ts#L1', '--json',
    )
  record('DraftQuartz862 旧事实')
  record('DraftQuartz862 修订事实')
  const direct = JSON.parse(comet('knowledge', 'query', '.', '--task', 'DraftQuartz862', '--json'))
  assert.equal(direct.provider, 'local')
  assert.equal(direct.result.hits.filter((h) => h.record.id === 'model-editor-save').length, 1)
  const deep = aw('search', '--comet', 'DraftQuartz862')
  assert.match(deep, /editor\.ts#L1.*修订事实/)
  assert.doesNotMatch(deep, /旧事实/)
  assert.equal(deep.match(/修订事实/g)?.length, 1)
  fs.renameSync(path.join(cwd, 'editor.ts'), path.join(cwd, 'active.ts'))
  assert.match(aw('search', '--comet', 'DraftQuartz862'), /依据缺失 editor\.ts#L1/)
  aw(
    'knowledge', 'remember', '.', '--title', '保存顺序', '--text', 'EchoQuill732 串行写入',
    '--paths', 'active.ts', '--evidence', 'active.ts#L1', '--json',
  )
  const memo = aw('search', '--comet', 'EchoQuill732')
  assert.equal(memo.match(/串行写入/g)?.length, 1)
  assert.doesNotMatch(aw('search', 'DraftQuartz862'), /修订事实/)
  assert.match(aw('history'), /0 条/)
  assert.notEqual(call(process.execPath, cli, 'history', 'add', '测试', '改动', '验证').status, 0)
  for (const name of ['.agent-workflow', '.comet', 'docs/comet', 'openspec', 'docs/workflow/archive'])
    assert.equal(fs.existsSync(path.join(cwd, name)), false, name)

  const archive = path.join(cwd, 'docs/comet/archive/2026-01-01-login')
  fs.mkdirSync(archive, { recursive: true })
  fs.writeFileSync(path.join(archive, 'brief.md'), '# 登录恢复')
  assert.match(aw('history', 'login'), /2026-01-01-login/)
  assert.match(aw('search', '登录恢复'), /2026-01-01-login/)
  assert.equal(fs.existsSync(path.join(cwd, '.agent-workflow')), false)

  const cfg = path.join(cwd, '.comet/config.yaml')
  fs.mkdirSync(path.dirname(cfg))
  for (const data of ['', 'knowledge: [', 'knowledge: {provider: remote}', 'knowledge: {provider: unknown}']) {
    fs.writeFileSync(cfg, data)
    const result = call(process.execPath, cli, 'search', '--comet', 'DraftQuartz862')
    assert.notEqual(result.status, 0)
    assert.doesNotMatch(result.stdout, /修订事实/)
    assert.equal(fs.readFileSync(cfg, 'utf8'), data)
  }
})

test('本机深查把已知范围交给 Comet，路径失配不自动扩大查询', (t) => {
  const { cwd, aw, git, call } = fixture(t)
  git('init', '-q')
  for (const file of ['editor.ts', 'upload.ts']) {
    fs.writeFileSync(path.join(cwd, file), 'export {}')
    aw('knowledge', 'remember', '.', '--title', 'DraftCache ' + file, '--text', 'DraftCache for ' + file,
      '--paths', file, '--evidence', file, '--json')
  }
  const wide = aw('search', '--comet', 'DraftCache')
  assert.match(wide, /editor\.ts/)
  assert.match(wide, /upload\.ts/)
  const narrow = aw('search', 'DraftCache', '--comet', '--path', './editor.ts', '--phase', 'build', '--operation', 'edit')
  assert.match(narrow, /editor\.ts/)
  assert.doesNotMatch(narrow, /upload\.ts/)
  const legacy = aw('recall', '--deep', 'DraftCache', '--path', 'upload.ts')
  assert.match(legacy, /upload\.ts/)
  assert.doesNotMatch(legacy, /editor\.ts/)
  assert.match(aw('search', '--comet', 'DraftCache', '--path', 'missing.ts'), /去掉 --path/)
  for (const flags of [
    ['--path', 'editor.ts'], ['--comet', '--path', '../file'], ['--comet', '--path', '.git/config'],
    ['--comet', '--path', 'editor.ts', '--path', 'upload.ts'], ['--comet', '--operation'],
    ['--comet', '--phase', ''], ['--comet', '--path', '*.ts'], ['--comet', '--unknown'],
  ]) {
    const out = call(process.execPath, cli, 'search', 'DraftCache', ...flags)
    assert.notEqual(out.status, 0, flags.join(' '))
    assert.equal(out.stdout, '')
  }
  fs.mkdirSync(path.join(cwd, '.comet'))
  fs.writeFileSync(path.join(cwd, '.comet/config.yaml'), 'knowledge: {provider: remote}\n')
  const denied = call(process.execPath, cli, 'search', '--comet', 'DraftCache', '--path', 'editor.ts')
  assert.notEqual(denied.status, 0)
  assert.match(denied.stderr, /仅使用本地/)
})

test('普通项目按需用官方上下文，重复、换人、恢复和更新均遵循会话边界', (t) => {
  const { cwd, aw, git } = fixture(t)
  git('init', '-q')
  fs.writeFileSync(path.join(cwd, 'editor.ts'), 'export {}')
  const guide = fs.readFileSync(new URL('../skills/agent-workflow/references/handoff.md', import.meta.url), 'utf8')
  assert.match(guide, /comet task .*--session .*--context-mode snapshot .*--context-budget/)
  assert.match(guide, /incremental/)
  const remember = (text) => aw('knowledge', 'remember', '.', '--title', 'DraftCache editor',
    '--text', 'DraftCache ' + text, '--paths', 'editor.ts', '--evidence', 'editor.ts', '--json')
  const context = (mode, session = 'reader1') =>
    aw('comet', 'task', '.', '--task', 'DraftCache', '--path', 'editor.ts', '--session', session,
      '--context-mode', mode, '--context-budget', '4000')
  remember('EditorFact823')
  const before = git('status', '--porcelain')
  assert.match(context('snapshot'), /EditorFact823/)
  assert.equal(context('incremental'), '')
  assert.match(context('incremental', 'reader2'), /EditorFact823/)
  assert.match(context('snapshot'), /EditorFact823/)
  remember('NewFact659')
  const change = context('incremental')
  assert.match(change, /NewFact659/)
  assert.doesNotMatch(change, /EditorFact823/)
  assert.equal(context('incremental'), '')
  assert.equal(git('status', '--porcelain'), before)
  for (const name of ['.agent-workflow', '.comet', 'docs/comet', 'openspec'])
    assert.equal(fs.existsSync(path.join(cwd, name)), false, name)
})

test('Eval 只收集当前技能，独立于项目任务与变更', (t) => {
  const { cwd, aw } = fixture(t)
  const skill = path.join(cwd, 'agent-workflow')
  fs.cpSync(path.resolve(import.meta.dirname, '../skills/agent-workflow'), skill, { recursive: true })
  const plan = aw('comet', 'eval', skill, '--collect')
  assert.match(plan, /agent-workflow/)
  assert.equal(fs.existsSync(path.join(cwd, '.agent-workflow')), false)
  assert.equal(fs.existsSync(path.join(cwd, 'docs/comet')), false)
})

test('派发安装、配置、更新和卸载保留官方文件及现有钩子', (t) => {
  const { cwd, call, git, aw } = fixture(t)
  git('init', '-q')
  const files = {
    '.comet/config.yaml': 'native:\n  language: zh-CN\n',
    '.codex/hooks.json': '{"hooks":{}}\n',
  }
  for (const [file, data] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true })
    fs.writeFileSync(path.join(cwd, file), data)
  }
  for (const op of ['init', 'update', 'uninstall']) {
    aw(op)
    if (op === 'init') {
      assert.equal('comet' in JSON.parse(aw('config', 'show', '--json')), false)
      assert.notEqual(call(process.execPath, cli, 'config', 'set', 'native.language', 'en').status, 0)
      assert.notEqual(call(process.execPath, cli, 'config', 'set', 'integrations.learning', 'on').status, 0)
    }
    for (const [file, data] of Object.entries(files))
      assert.equal(fs.readFileSync(path.join(cwd, file), 'utf8'), data)
  }
})

test('执行器声称成功时仍由主会话复核，退回、重派与收尾不推进已有官方变更', (t) => {
  const { cwd, dir, git, aw, comet } = fixture(t)
  git('init', '-q', '-b', 'main')
  git('config', 'user.name', 'Fixture')
  git('config', 'user.email', 'test@example.invalid')
  git('config', 'commit.gpgsign', 'false')
  aw('init')
  const file = path.join(cwd, 'demo.txt')
  const adapter = path.join(dir, 'adapter.json')
  const agent = path.join(dir, 'agent.cjs')
  fs.writeFileSync(
    agent,
    [
      "const fs = require('node:fs')",
      "const input = fs.readFileSync(0, 'utf8')",
      "if (!input.includes('expected READY') || /AW_INPUT|AW_RESULT_TEMPLATE|private-note/.test(input)) process.exit(1)",
      "if (input.includes('write again')) fs.writeFileSync('demo.txt', 'READY')",
      "console.log('PASS')",
    ].join('\n'),
  )
  fs.writeFileSync(adapter, JSON.stringify({ executable: process.execPath, args: [agent], readOnlyArgs: [] }))
  aw('config', 'executor', adapter)
  aw('config', 'set', 'defaults.primary', 'generic')
  fs.writeFileSync(path.join(cwd, 'task.md'), 'A1 expected READY in demo.txt')
  comet('native', 'init', '--json')
  git('add', '.')
  git('commit', '-qm', 'Fixture')
  const name = 'dispatch-check'
  comet('native', 'new', name, '--task', 'private-note', '--json')
  const status = () => JSON.parse(comet('native', 'status', name, '--details', '--json')).data
  const before = status()
  const first = aw('run', 'build', 'task.md')
  assert.match(aw('wait', first), /PASS/)
  assert.equal(fs.existsSync(file), false)
  assert.equal(JSON.parse(aw('status', '--json')).jobs[0].status, 'review')
  aw('reject', first, 'missing file, write again')
  const next = aw('retry', first)
  assert.match(aw('wait', next), /PASS/)
  assert.equal(fs.readFileSync(file, 'utf8'), 'READY')
  aw('done', next, 'A1: checked full file content')
  aw('close', next, 'report checked')
  assert.equal(JSON.parse(aw('status', '--json')).redispatches, 1)
  assert.deepEqual(status(), before)
})
