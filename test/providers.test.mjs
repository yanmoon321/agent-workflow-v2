import { tempProject } from './fixture.mjs'
import { parse as yaml } from 'yaml'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync, spawn } from 'node:child_process'

const cli = process.env.AW_CLI ?? path.resolve(import.meta.dirname, '../dist/cli.js')
const win = process.platform === 'win32'
const git = spawnSync(win ? 'where.exe' : 'which', ['git'], { encoding: 'utf8', windowsHide: true })
  .stdout.trim()
  .split(/\r?\n/)[0]
const commands = {
  codex: 'codex',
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

function fixture(t, tools = ids, init = []) {
  const tmp = tempProject(t, 'workflow cli 发现 ')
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
    if (
      ['path', 'anthropic_model', 'claude_code_effort_level'].includes(k.toLowerCase()) ||
      /^(?:AGENT_WORKFLOW_(?!DATA_DIR$)|CODEX_THREAD_ID|CODEX_SESSION_ID|CLAUDECODE|CLAUDE_CODE_SESSION_ID|AGY_SESSION_ID|ANTIGRAVITY_SESSION_ID|GEMINI_CLI|GEMINI_SESSION_ID|COPILOT_SESSION_ID|CURSOR_AGENT|CURSOR_TRACE_ID|KIRO_SESSION_ID|QWEN_CODE_SESSION_ID|OPENCODE)/i.test(
        k,
      )
    )
      delete env[k]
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
  const intro = aw('init', ...init)
  write('task.md', 'A1: inspect fixture-123 & "<sample>"')
  return { intro, root, tmp, home, bin, env, aw, fail, write, show, dry, set, run, install }
}

test('零选择启动，未安装 CLI 时仍可直接用主会话', (t) => {
  const { show, aw, fail } = fixture(t, [])
  assert.deepEqual(show().available, [])
  assert.equal(show().defaults.platform, 'auto')
  const diagnostics = aw('doctor')
  assert.match(diagnostics, /主会话/)
  assert.match(diagnostics, /Comet CLI \d+\.\d+\.\d+/)
  assert.match(fail('run', 'research', 'task.md'), /未检测到/)
})
test('自动识别 9 个 CLI，普通配置与派发不触发模型查询', (t) => {
  const { env, show, dry, aw } = fixture(t)
  const before = show()
  assert.deepEqual(before.available, ids)
  assert.equal(before.defaults.platform, 'codex')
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
  assert.equal(d.codex.model, 'model-two')
  assert.equal(d.codex.effort, 'high')
  assert.equal(d.codex.models.length, 2)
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
  assert(!fs.existsSync(path.join(root, '.agent-workflow', 'runtime', 'local.yaml')))
  assert.deepEqual(Object.keys(show('--models', 'agy').discovery), ['agy'])
  env.AW_NO_ACP = '1'
  assert.equal(show('--models', 'gemini').discovery.gemini.source, 'unavailable')
  assert.equal(show('--models', 'opencode').discovery.opencode.models.length, 2)
})
test('真实启动九个离线模拟 CLI，传入任务、接收报告、按需设置模型', (t) => {
  const { run, env } = fixture(t)
  const expected = {
    codex: 'read-only',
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
test('切换平台不把旧模型和档位带过去，本机配置不污染项目', (t) => {
  const { root, show, set, dry, fail, aw } = fixture(t)
  const file = path.join(root, '.agent-workflow/config.yaml')
  const content = fs.readFileSync(file, 'utf8')
  set('roles.research.model', 'previous')
  set('roles.research.effort', 'high')
  set('roles.review.model', 'keep')
  assert(dry().includes('model_reasoning_effort="high"'))
  assert(!dry('--provider', 'gemini').includes('previous'))
  assert(dry().includes('previous'))
  set('roles.research.executor', 'gemini')
  assert(!dry().includes('previous'))
  assert.match(fail('config', 'set', 'roles.research.effort', 'max'), /effortArgs/)
  assert.equal(show().roles.find((r) => r.name === 'review').model, 'keep')
  set('defaults.executor', 'qwen')
  assert.equal(show().roles.find((r) => r.name === 'review').model, null)
  assert.equal(fs.readFileSync(file, 'utf8'), content)
  aw('config', 'unset', 'roles.research.executor')
  assert.equal(dry()[0], 'qwen')
})
test('多自定义平台和旧 generic 同时工作，只在本机注册', (t) => {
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
  assert.match(fail('config', 'executor', 'codex', file), /冲突/)
  assert.deepEqual(show().available, ['generic', 'writer', 'inspector'])
  assert.equal(show('--models', 'writer').discovery.writer.model, 'external-local')
  assert.match(fail('config', 'set', 'providers.inspector.model', 'own'), /roles/)
  set('roles.research.executor', 'inspector')
  set('roles.research.model', 'own')
  assert(run().args.includes('own'))
  assert(!dry('--provider', 'writer').includes('own'))
  assert(!fs.readFileSync(path.join(root, '.agent-workflow/config.yaml'), 'utf8').includes('inspector'))
  assert.equal(show().defaults.platform, 'generic')
})

test('改变 PATH 后不会把用户之前指定的型号传给新 CLI', (t) => {
  const { set, install, dry, show, bin } = fixture(t, ['claude'])
  set('roles.research.model', 'sonnet')
  set('roles.research.effort', 'low')
  assert(dry().includes('sonnet'))
  install('codex')
  assert.equal(show().defaults.platform, 'codex')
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

test('新建项目和新增角色只在角色里展示模型与档位，未设时不向 CLI 传参', (t) => {
  const { aw, root, dry, show } = fixture(t, ['codex'])
  aw('config', 'role', 'docs', '编写操作指南')
  const file = path.join(root, '.agent-workflow/config.yaml')
  const raw = yaml(fs.readFileSync(file, 'utf8'))
  assert.deepEqual(raw.providers, {})
  assert.equal(Object.keys(raw.roles).length, 5)
  for (const role of Object.values(raw.roles)) {
    assert.equal(role.platform, null)
    assert.equal(role.fallback, '')
    assert.equal(role.model, '')
    assert.equal(role.effort, '')
  }
  const routes = show()
  assert.equal(routes.roles.find((r) => r.name === 'docs').source.model.key, 'roles.docs.model')
  assert(!dry().some((arg) => ['-m', '--model', '--effort', '-c'].includes(arg)))
})
test('角色备用平台支持继承、覆盖、关闭、恢复，配置展示与派发一致', (t) => {
  const { aw, show, set } = fixture(t, ['codex', 'agy', 'claude'])
  function check(expected, source) {
    const role = show().roles.find((r) => r.name === 'review')
    assert.equal(role.fallback, expected)
    assert.equal(role.source.fallback.key, source)
    assert.equal(JSON.parse(aw('run', 'review', 'task.md', '--dry-run')).fallback, expected)
  }
  set('defaults.fallback', 'agy')
  check('agy', 'defaults.fallback')
  set('roles.review.fallback', 'claude')
  check('claude', 'roles.review.fallback')
  set('roles.review.fallback', 'codex')
  check(null, 'roles.review.fallback')
  set('roles.review.fallback', 'null')
  check(null, 'roles.review.fallback')
  aw('config', 'unset', 'roles.review.fallback')
  check('agy', 'defaults.fallback')
})
test('旧项目继续读平台模型和档位，角色按字段覆盖，未设备用的旧角色继承默认', (t) => {
  const { root, dry, set, show } = fixture(t, ['codex', 'agy'])
  const file = path.join(root, '.agent-workflow/config.yaml')
  const raw = yaml(fs.readFileSync(file, 'utf8'))
  fs.unlinkSync(file)
  raw.providers.gpt = { model: 'old-model', effort: 'low' }
  raw.defaults.fallback = 'agy'
  raw.roles.research = { description: '旧项目', readOnly: true }
  fs.writeFileSync(path.join(root, '.agent-workflow/config.json'), JSON.stringify(raw))
  assert(dry().includes('old-model'))
  const active = () => show().roles.find((r) => r.name === 'research')
  assert.equal(active().source.model.key, 'roles.research.model')
  assert.equal(active().fallback, 'agy')
  set('roles.research.model', 'role-model')
  const current = active()
  assert.equal(current.model, 'role-model')
  assert.equal(current.effort, 'low')
  assert.equal(current.source.model.key, 'roles.research.model')
  assert(dry().includes('role-model'))
  assert(dry('--model', 'temporary').includes('temporary'))
  assert.equal(active().model, 'role-model')
})

test('首次接入按本次平台展示角色与只读权限，不启动模型或要求选择，重复接入不打扰', (t) => {
  const { intro, env, aw, show } = fixture(t, ['codex', 'agy'], ['--host', 'agy'])
  assert.match(intro, /角色 \| 职责 \| 只读 \| 执行平台 \| 模型 \| 推理档位 \| 备用平台/)
  for (const [name, ro] of [
    ['research', '是'],
    ['build', '否'],
    ['review', '是'],
    ['final', '是'],
  ]) {
    const row = intro.split('\n').find((line) => line.startsWith('| ' + name + ' |'))
    assert.deepEqual(
      row
        .split('|')
        .map((t) => t.trim())
        .slice(3, 8),
      [ro, 'agy', '平台默认', '平台默认', '无'],
    )
  }
  assert.equal(show('--host', 'agy').defaults.platform, 'agy')
  assert.equal(fs.existsSync(env.AW_TRACE), false)
  for (const output of [aw('init', '--host', 'agy'), aw('ensure', '--host', 'agy', '--json'), aw('update')])
    assert.doesNotMatch(output, /首次接入完成|推理档位 \| 备用平台/)
})
test('会话识别和显式参数保持一致，九平台的配置、提示、预演和实际调用匹配', (t) => {
  const { aw, env, show, root } = fixture(t)
  const file = path.join(root, '.agent-workflow/config.yaml')
  const previous = fs.readFileSync(file, 'utf8')
  const markers = [
    'CODEX_THREAD_ID',
    'AGY_SESSION_ID',
    'CLAUDECODE',
    'GEMINI_CLI',
    'OPENCODE_SESSION_ID',
    'COPILOT_SESSION_ID',
    'KIRO_SESSION_ID',
    'CURSOR_AGENT',
    'QWEN_CODE_SESSION_ID',
  ]
  for (const [index, host] of ids.entries()) {
    const marker = markers[index]
    env[marker] = 'yes'
    const current = show()
    assert.equal(current.host, host)
    assert.equal(current.defaults.platform, host)
    assert.equal(current.roles.find((r) => r.name === 'build').platform, host)
    const preview = JSON.parse(aw('run', 'research', 'task.md', '--dry-run'))
    assert.equal(preview.platform, host)
    assert.equal(preview.command[0], commands[host])
    delete env[marker]
    const start = JSON.parse(aw('ensure', '--host', host, '--json'))
    assert.ok(start.instructions.includes('--host ' + host))
    assert.ok(start.instructions.includes('build 执行平台 ' + host))
    assert.match(start.instructions, /并行/)
    const job = aw('run', 'research', 'task.md', '--host', host, '--wait')
    const receipt = JSON.parse(job.split(/\r?\n/).at(-1))
    assert.equal(receipt.id, commands[host])
    assert.equal(receipt.received, true)
    assert.equal(receipt.model, 'first')
    aw('done', job.split(/\r?\n/)[0])
  }
  assert.equal(fs.readFileSync(file, 'utf8'), previous)
  assert.equal(show().defaults.platform, 'codex')
})
test('优先级覆盖、私有模型按平台隔离、未安装与多重会话标记回退', (t) => {
  const { env, set, aw, show, dry } = fixture(t, ['codex', 'agy', 'claude'])
  env.CLAUDECODE = '1'
  assert.equal(dry()[0], 'claude')
  set('roles.research.model', 'claude-choice')
  assert(dry().includes('claude-choice'))
  assert(!dry('--host', 'agy').includes('claude-choice'))
  assert.equal(dry('--host', 'agy')[0], 'agy')
  assert.equal(dry('--host', 'kiro')[0], 'codex')
  env.CODEX_THREAD_ID = '2'
  assert.equal(show().host, null)
  assert.equal(dry()[0], 'codex')
  env.AGENT_WORKFLOW_HOST = 'antigravity'
  assert.equal(dry()[0], 'agy')
  assert(dry('--host', 'claude').includes('claude-choice'))
  set('defaults.platform', 'codex')
  assert.equal(dry('--host', 'agy')[0], 'codex')
  set('roles.research.platform', 'claude')
  set('roles.research.fallback', 'agy')
  assert.equal(dry('--host', 'agy')[0], 'claude')
  const one = JSON.parse(
    aw(
      'run',
      'research',
      'task.md',
      '--host',
      'agy',
      '--dry-run',
      '--platform',
      'codex',
      '--model',
      'one-time',
    ),
  )
  assert.equal(one.platform, 'codex')
  assert.equal(one.fallback, null)
  assert(one.command.includes('one-time'))
  assert(!one.command.includes('claude-choice'))
  assert.equal(show().roles.find((r) => r.name === 'research').platform, 'claude')
  assert.equal(dry('--provider', 'gpt')[0], 'codex')
})
test('两个不同主会话的只读任务确实同时执行，互不覆盖，保留写入互斥与自定义上限', async (t) => {
  const { env, root, bin, aw, fail, set, write } = fixture(t, ['codex', 'agy', 'claude'])
  write('second.md', 'A1: independent')
  set('providers.agy.limit', '1')
  const start = (platform, task) => {
    const ready = path.join(bin, platform + '.ready')
    fs.writeFileSync(
      path.join(bin, platform + '.mjs'),
      [
        "import fs from 'node:fs'",
        'fs.writeFileSync(' + JSON.stringify(ready) + ", 'active')",
        'const until=Date.now()+25000',
        'while(!fs.existsSync(' +
          JSON.stringify(path.join(bin, 'finish')) +
          ')) { if(Date.now()>until) process.exit(6); await new Promise(r=>setTimeout(r,25)) }',
        "console.log('overlap-" + platform + "')",
      ].join('\n'),
    )
    return new Promise((resolve) => {
      const p = spawn(process.execPath, [cli, 'run', 'research', task, '--host', platform, '--wait'], {
        env,
        cwd: root,
        windowsHide: true,
        timeout: 40000,
      })
      let log = ''
      for (const stream of [p.stdout, p.stderr]) stream.on('data', (v) => (log += v))
      p.on('close', (code) => resolve({ code, log }))
    })
  }
  const output = Promise.all([start('agy', 'task.md'), start('claude', 'second.md')])
  try {
    const limit = Date.now() + 17000
    while (!['agy', 'claude'].every((id) => fs.existsSync(path.join(bin, id + '.ready')))) {
      assert(Date.now() < limit, '并行任务未就绪')
      await new Promise((r) => setTimeout(r, 30))
    }
    const current = JSON.parse(aw('status', '--active', '--json')).jobs
    assert.deepEqual(current.map((j) => j.platform).sort(), ['agy', 'claude'])
    assert(current.every((j) => j.readOnly && j.status === 'running'))
    assert.match(fail('run', 'build', 'task.md', '--wait'), /已有外部任务/)
    assert.match(fail('run', 'research', 'task.md', '--host', 'agy', '--wait'), /并发已满/)
  } finally {
    fs.writeFileSync(path.join(bin, 'finish'), 'done')
    await output
  }
  for (const [i, res] of (await output).entries()) {
    assert.equal(res.code, 0, res.log)
    assert(res.log.includes('overlap-' + ['agy', 'claude'][i]))
    aw('done', res.log.split(/\r?\n/)[0])
  }
})

test('2.4.1 的平台专属模型随角色迁移，切换主会话与临时改派均不会把 Codex 型号交给 agy', (t) => {
  const { root, aw, show, dry } = fixture(t, ['codex', 'agy'])
  const file = path.join(root, '.agent-workflow/config.yaml')
  const cfg = yaml(fs.readFileSync(file, 'utf8'))
  cfg.defaults.primary = 'auto'
  delete cfg.defaults.platform
  cfg.providers = { gpt: { model: 'legacy-only-codex', effort: 'high' }, agy: { model: '', effort: '' } }
  cfg.roles = { research: { readOnly: true }, build: { primary: 'agy' } }
  fs.unlinkSync(file)
  const backup = path.join(root, '.agent-workflow/config.json')
  const original = JSON.stringify(cfg)
  fs.writeFileSync(backup, original)
  for (const step of ['before', 'after']) {
    if (step === 'after') aw('update')
    const current = show('--host', 'agy')
    assert.equal(current.defaults.platform, 'agy')
    const row = current.roles.find((r) => r.name === 'research')
    assert.equal(row.model, 'legacy-only-codex')
    assert.equal(row.platform, 'codex')
    assert.equal(current.roles.find((r) => r.name === 'build').platform, 'agy')
    const normal = dry('--host', 'agy')
    assert.equal(normal[0], 'codex')
    assert(normal.includes('legacy-only-codex'))
    const temporary = dry('--host', 'agy', '--platform', 'agy')
    assert.equal(temporary[0], 'agy')
    assert(!temporary.includes('legacy-only-codex'))
    assert(!temporary.includes('--effort'))
    assert.equal(fs.readFileSync(backup, 'utf8'), original)
  }
})

test('单条命令并行派发多份只读任务书，每份独立验收，拒绝写入和重复路径', (t) => {
  const { aw, fail, write, bin } = fixture(t, ['agy'])
  write('second.md', 'A1: EXTRA')
  const source = [
    "import fs from 'node:fs'",
    "const first=process.argv.at(-1).includes('fixture-123')",
    'const dir=' + JSON.stringify(bin + path.sep),
    "fs.writeFileSync(dir+(first?'A':'B'),'ready')",
    'const until=Date.now()+18000',
    "while(!fs.existsSync(dir+(first?'B':'A'))){if(Date.now()>until)process.exit(4);await new Promise(r=>setTimeout(r,20))}",
    "console.log(first?'proof-A':'proof-B')",
  ].join('\n')
  fs.writeFileSync(path.join(bin, 'agy.mjs'), source)
  const pair = ['task.md', 'second.md', '--host', 'agy', '--wait']
  assert.match(fail('run', 'build', ...pair), /只读/)
  assert.match(fail('run', 'research', 'task.md', './task.md', '--wait'), /重复/)
  assert.equal(JSON.parse(aw('run', 'research', ...pair, '--dry-run')).length, 2)
  assert.equal(JSON.parse(aw('status', '--json')).total, 0)
  const output = aw('run', 'research', ...pair)
  assert(output.includes('proof-A') && output.includes('proof-B'))
  const jobs = JSON.parse(aw('status', '--json')).jobs
  assert.equal(jobs.length, 2)
  assert(jobs.every((j) => j.status === 'review' && j.readOnly && j.platform === 'agy'))
  assert.notEqual(jobs[0].report, jobs[1].report)
  for (const j of jobs) aw('done', j.id)
})
test('同平台的只读任务组遵守用户上限，部分失败仍能收回其他报告', (t) => {
  const { aw, fail, write, set } = fixture(t, ['agy'])
  write('bad.md', 'A1: missing-input')
  set('providers.agy.limit', '1')
  assert.match(fail('run', 'review', 'bad.md', 'task.md', '--wait'), /bad\.md/)
  const jobs = JSON.parse(aw('status', '--json')).jobs
  assert.equal(jobs.length, 2)
  const good = jobs.find((j) => j.task === 'task.md'),
    bad = jobs.find((j) => j.task === 'bad.md')
  assert.equal(bad.status, 'failed')
  assert.equal(good.status, 'review')
  assert(Date.parse(good.start) >= Date.parse(bad.end))
  assert.match(aw('wait', good.id), /received/)
  aw('done', good.id)
})

test('doctor 区分标准双事件、扩展六事件和缺失事件', (t) => {
  const { aw, fail, root, install, write } = fixture(t, [], ['--host', 'codex'])
  install('agent-workflow')
  assert.match(aw('doctor'), /Codex Hooks:.*已配置/)
  aw('update', '--codex-hooks')
  assert.match(aw('doctor'), /Codex Hooks:.*已配置/)
  const f = '.codex/hooks.json'
  const obj = JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'))
  delete obj.hooks.Stop
  write(f, JSON.stringify(obj))
  assert.match(fail('doctor'), /缺少 Hook Stop/)
})

test('Codex 自动审批仅本机明确授权，旧项目升级不扩大权限', (t) => {
  const { aw, fail, show, root, env, dry } = fixture(t, ['codex', 'kiro'])
  const file = path.join(root, '.agent-workflow/config.yaml')
  const input = fs.readFileSync(file, 'utf8')
  const build = () => JSON.parse(aw('run', 'build', 'task.md', '--dry-run', '--platform', 'codex')).command
  assert.doesNotMatch(input, /autoReview/)
  assert.ok(build().includes('workspace-write'))
  const legacy = input.replace('preferences:', 'preferences:\n  autoReview: true # legacy')
  fs.writeFileSync(file, legacy)
  const update = spawnSync(process.execPath, [cli, 'update'], {
    cwd: root,
    env,
    encoding: 'utf8',
    windowsHide: true,
  })
  assert.equal(update.status, 0, update.stderr)
  assert.match(update.stderr, /providers.codex.autoApproval/)
  assert.equal(fs.readFileSync(file, 'utf8'), legacy)
  assert.equal(show().providers.codex.autoApproval, false)
  assert.ok(!build().includes('--approve-for-me'))
  const modes = Object.fromEntries(show().capabilities.map((c) => [c.provider, c.readOnlyMode]))
  assert.equal(modes.codex, 'sandbox-argument')
  assert.equal(modes.kiro, 'workspace-check')
  aw('config', 'set', 'preferences.stallMinutes', 'null')
  assert.equal(show().preferences.stallMinutes, null)
  const key = 'providers.codex.autoApproval'
  const local = show().local
  fs.appendFileSync(local, '  autoReview: false\n')
  assert.ok(!build().includes('--approve-for-me'))
  assert.match(fail('config', 'set', 'preferences.autoReview', 'true'), /autoReview/)
  assert.match(fail('config', 'set', key, 'yes'), /autoApproval/)
  aw('config', 'set', key, 'true')
  assert.equal(show().providers.codex.autoApproval, true)
  const args = build()
  assert.ok(args.includes('--approve-for-me'))
  assert.ok(!args.includes('workspace-write'))
  const readonly = dry('--platform', 'codex')
  assert.ok(readonly.includes('read-only') && !readonly.includes('--approve-for-me'))
  aw('config', 'unset', key)
  assert.ok(build().includes('workspace-write'))
  aw('config', 'set', key, 'true')
  assert.notEqual(spawnSync(git, ['add', '-f', local], { cwd: root, env, windowsHide: true }).status, 0)
  // Recreate a pre-upgrade checkout to exercise both authorization and the fallback command.
  const legacyDir = path.join(root, '.agent-workflow/runtime')
  const state = path.dirname(local)
  assert.equal(path.dirname(path.dirname(state)), fs.realpathSync(env.AGENT_WORKFLOW_DATA_DIR))
  assert.equal(path.dirname(path.dirname(legacyDir)), root)
  fs.renameSync(state, legacyDir)
  const prior = path.join(legacyDir, 'local.yaml')
  assert.equal(spawnSync(git, ['add', '-f', prior], { cwd: root, env, windowsHide: true }).status, 0)
  assert.match(fail('config', 'set', key, 'true'), /Git 跟踪/)
  assert.equal(show().providers.codex.autoApproval, false)
  assert.ok(build().includes('workspace-write'))
  assert.ok(dry('--platform', 'codex').includes('read-only'))
  aw('config', 'set', key, 'false')
  assert.ok(build().includes('workspace-write'))
  fs.writeFileSync(file, input.replace('providers: {}', 'providers: {codex: {autoApproval: true}}'))
  assert.match(fail('config', 'show'), /providers/)
})
