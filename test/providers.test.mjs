import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const cli = process.env.AW_CLI ?? path.resolve(import.meta.dirname, '../dist/cli.js')
const win = process.platform === 'win32'
const git = spawnSync(win ? 'where.exe' : 'which', ['git'], { encoding: 'utf8', windowsHide: true })
  .stdout.trim()
  .split(/\r?\n/)[0]
const commands = {
  gpt: 'codex',
  agy: 'agy',
  claude: 'claude',
  gemini: 'gemini',
  opencode: 'opencode',
  copilot: 'copilot',
  kiro: 'kiro-cli',
  cursor: 'cursor-agent',
  qwen: 'qwen',
}
const ids = Object.keys(commands)

function fixture(t, tools = ids) {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workflow cli 发现 ')))
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 }))
  const root = path.join(tmp, 'project'),
    bin = path.join(tmp, 'bin'),
    home = path.join(tmp, 'home')
  for (const p of [root, bin, home]) fs.mkdirSync(p)
  const write = (name, s) => fs.writeFileSync(path.join(root, name), s)
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    CLAUDE_CONFIG_DIR: home,
    AW_CLI_DEFAULT: 'first',
    AW_TRACE: path.join(tmp, 'calls'),
    COMET_DAEMON: 'off',
    COMET_TELEMETRY_DISABLED: '1',
    GIT_CONFIG_GLOBAL: path.join(tmp, 'gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
  }
  for (const k of Object.keys(env))
    if (['path', 'anthropic_model', 'claude_code_effort_level'].includes(k.toLowerCase())) delete env[k]
  env.PATH = [bin, path.dirname(git), ...(win ? [path.join(process.env.SystemRoot, 'System32')] : [])].join(
    path.delimiter,
  )
  const install = (name) => {
    const entry = path.join(bin, name + '.mjs')
    fs.copyFileSync(new URL('./mock-cli.mjs', import.meta.url), entry)
    const file = path.join(bin, name)
    if (win) fs.writeFileSync(file + '.cmd', '@"%_prog%" "%dp0%\\' + name + '.mjs" %*\r\n')
    else
      fs.writeFileSync(file, '#!/bin/sh\nexec "' + process.execPath + '" "' + entry + '" "$@"\n', {
        mode: 0o755,
      })
    return entry
  }
  for (const id of tools) install(commands[id])
  function call(exe, args, fail = false) {
    const res = spawnSync(exe, args, { cwd: root, env, windowsHide: true, encoding: 'utf8', timeout: 60000 })
    assert.equal(
      res.status,
      fail ? 1 : 0,
      String(res.error || res.stderr || res.stdout).slice(0, 900) + ' ' + args.join(' '),
    )
    return (fail ? res.stderr : res.stdout).trim()
  }
  const aw = (...args) => call(process.execPath, [cli, ...args])
  const fail = (...args) => call(process.execPath, [cli, ...args], true)
  const show = (...args) => JSON.parse(aw('config', 'show', '--json', ...args))
  const dry = (...args) => JSON.parse(aw('run', 'research', 'task.md', '--dry-run', ...args)).command
  const set = (key, v) => aw('config', 'set', key, v)
  const run = (...args) => {
    const job = aw('run', 'research', 'task.md', ...args)
    const out = aw('wait', job)
    const result = JSON.parse(out.split(/\r?\n/).at(-1))
    aw('done', job)
    return result
  }
  call(git, ['init', '-b', 'main'])
  aw('init')
  write('task.md', 'A1: inspect fixture-123 & "<sample>"')
  return { root, tmp, home, bin, env, aw, fail, write, show, dry, set, run, install }
}

test('零选择启动，未安装 CLI 时仍可直接用主会话', (t) => {
  const { show, aw, fail } = fixture(t, [])
  assert.deepEqual(show().available, [])
  assert.equal(show().defaults.primary, 'auto')
  const diagnostics = aw('doctor')
  assert.match(diagnostics, /主会话/)
  assert.match(diagnostics, /Comet CLI \d+\.\d+\.\d+/)
  assert.match(fail('run', 'research', 'task.md'), /未检测到/)
})
test('自动识别 9 个 CLI，普通配置与派发不触发模型查询', (t) => {
  const { env, show, dry, aw } = fixture(t)
  const before = show()
  assert.deepEqual(before.available, ids)
  assert.equal(before.defaults.primary, 'gpt')
  assert.equal(before.discovery, undefined)
  assert.equal(fs.existsSync(env.AW_TRACE), false)
  for (const id of ids) {
    const args = dry('--provider', id)
    assert.equal(args[0], commands[id])
    assert(!args.some((v) => ['--effort', '--model', '-m', '-c'].includes(v)))
    const explicit = dry('--provider', id, '--model', 'demo')
    assert(explicit.includes('demo'))
    const build = JSON.parse(aw('run', 'build', 'task.md', '--provider', id, '--dry-run')).command
    assert(!build.includes('plan') && !build.includes('ask') && !build.includes('--trust-all-tools'))
  }
  assert.equal(fs.existsSync(env.AW_TRACE), false)
})
test('查询实际默认值、翻页和 ACP 模型，不泄露设置也不回写', (t) => {
  const { show, home, root, env, write } = fixture(t)
  fs.writeFileSync(
    path.join(home, 'settings.json'),
    JSON.stringify({ model: 'user', effortLevel: 'high', token: 'DO_NOT_PRINT' }),
  )
  fs.mkdirSync(path.join(root, '.claude'))
  write('.claude/settings.local.json', '{"model":"project"}')
  const cfg = show('--models')
  const d = cfg.discovery
  assert.equal(d.gpt.model, 'model-two')
  assert.equal(d.gpt.effort, 'high')
  assert.equal(d.gpt.models.length, 2)
  assert.equal(d.agy.model, 'agy-local')
  assert.equal(d.agy.effort, 'medium')
  assert.equal(d.agy.models.length, 2)
  assert.equal(d.claude.model, 'project')
  assert.equal(d.claude.effort, 'high')
  assert.equal(d.kiro.model, 'kiro-2')
  assert.equal(d.cursor.model, 'cursor-1')
  for (const id of ['gemini', 'opencode', 'copilot', 'qwen']) {
    assert.equal(d[id].model, id + '-local', JSON.stringify(d[id]))
    assert.equal(d[id].models[0].id, id + '-local')
    if (id !== 'copilot') assert.deepEqual(d[id].efforts, ['low', 'high'])
  }
  assert(!JSON.stringify(cfg).includes('DO_NOT_PRINT'))
  assert.equal(cfg.roles[0].model, null)
  assert.equal(cfg.roles[0].effective.model, 'model-two')
  assert(!fs.existsSync(path.join(root, '.git', 'agent-workflow', 'local.json')))
  assert.deepEqual(Object.keys(show('--models', 'agy').discovery), ['agy'])
  env.AW_NO_ACP = '1'
  assert.equal(show('--models', 'gemini').discovery.gemini.source, 'unavailable')
  assert.equal(show('--models', 'opencode').discovery.opencode.models.length, 2)
})
test('真实启动九个离线模拟 CLI，传入任务、接收报告、按需设置模型', (t) => {
  const { run, env } = fixture(t)
  const expected = {
    gpt: 'read-only',
    agy: 'plan',
    claude: 'plan',
    gemini: 'plan',
    opencode: 'plan',
    copilot: '--available-tools=view,grep,glob',
    cursor: 'ask',
    qwen: 'plan',
  }
  for (const [id, name] of Object.entries(commands)) {
    env.AW_CLI_DEFAULT = id + '-own'
    const report = run('--provider', id)
    assert.equal(report.id, name)
    assert.equal(report.model, env.AW_CLI_DEFAULT)
    if (expected[id]) assert(report.args.includes(expected[id]))
    assert(!report.args.includes('--model') && !report.args.includes('-m'))
  }
  assert(run('--model', 'explicit', '--provider', 'claude').args.includes('explicit'))
  assert(!fs.readFileSync(env.AW_TRACE, 'utf8').includes('app-server'))
})
test('切换通道不把旧模型和档位带过去，本机配置不污染项目', (t) => {
  const { root, show, set, dry, fail, aw } = fixture(t)
  const file = path.join(root, '.agent-workflow/config.json')
  const content = fs.readFileSync(file, 'utf8')
  set('roles.research.model', 'previous')
  set('roles.research.effort', 'high')
  set('roles.review.model', 'keep')
  assert(dry().includes('model_reasoning_effort="high"'))
  assert(!dry('--provider', 'gemini').includes('previous'))
  assert(dry().includes('previous'))
  set('roles.research.primary', 'gemini')
  assert(!dry().includes('previous'))
  assert.match(fail('config', 'set', 'roles.research.effort', 'max'), /effortArgs/)
  assert.equal(show().roles.find((r) => r.name === 'review').model, 'keep')
  set('defaults.primary', 'qwen')
  assert.equal(show().roles.find((r) => r.name === 'review').model, null)
  assert.equal(fs.readFileSync(file, 'utf8'), content)
  aw('config', 'unset', 'roles.research.primary')
  assert.equal(dry()[0], 'qwen')
})
test('多自定义通道和旧 generic 同时工作，只在本机注册', (t) => {
  const { tmp, root, install, aw, show, run, set, dry, fail } = fixture(t, [])
  const entry = install('external')
  const file = path.join(tmp, 'adapter.json')
  const config = {
    executable: process.execPath,
    args: [entry],
    readOnlyArgs: ['--read'],
    modelArgs: ['--model', '{value}'],
    acpArgs: [entry, '--acp'],
  }
  fs.writeFileSync(file, JSON.stringify(config))
  aw('config', 'executor', file)
  aw('config', 'executor', 'writer', file)
  aw('config', 'executor', 'inspector', file)
  assert.match(fail('config', 'executor', 'gpt', file), /冲突/)
  assert.deepEqual(show().available, ['generic', 'writer', 'inspector'])
  assert.equal(show('--models', 'writer').discovery.writer.model, 'external-local')
  set('providers.inspector.model', 'own')
  set('roles.research.primary', 'inspector')
  assert(run().args.includes('own'))
  assert(!dry('--provider', 'writer').includes('own'))
  assert(!fs.readFileSync(path.join(root, '.agent-workflow/config.json'), 'utf8').includes('inspector'))
  assert.equal(show().defaults.primary, 'generic')
})

test('改变 PATH 后不会把用户之前指定的型号传给新 CLI', (t) => {
  const { set, install, dry, show, bin } = fixture(t, ['claude'])
  set('roles.research.model', 'sonnet')
  set('roles.research.effort', 'low')
  assert(dry().includes('sonnet'))
  install('codex')
  assert.equal(show().defaults.primary, 'gpt')
  assert(!dry().includes('sonnet'))
  assert(!dry().includes('-c'))
  fs.unlinkSync(path.join(bin, win ? 'codex.cmd' : 'codex'))
  assert(dry().includes('sonnet'))
})
test('agy 拒绝工具但进程正常退出时保留检查提示', (t) => {
  const { run, aw, env } = fixture(t, ['agy'])
  env.AW_DENIED = '1'
  run()
  assert.match(JSON.parse(aw('status', '--json')).jobs[0].warning, /权限被拒/)
})
