import { tempProject } from './fixture.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { cli, repo, save, json, parse, text, git } from '../dist/workspace.js'
import { hosts } from '../dist/host-context.js'
import { hostStatus } from '../dist/hosts.js'
import { put, record, report } from '../dist/jobs.js'
import { randomUUID } from 'node:crypto'

function project(t) {
  const tmp = tempProject(t, 'workflow switch 接手 ')
  const root = path.join(tmp, 'repo')
  fs.mkdirSync(root)
  const f = (n) => path.join(root, n)
  git(root, 'init', '-q', '-b', 'main')
  git(
    root,
    '-c',
    'user.email=test@example.invalid',
    '-c',
    'user.name=Fixture',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '--allow-empty',
    '-m',
    'fixture',
  )
  const r = repo(root)
  const env = { ...process.env }
  for (const k of Object.keys(env))
    if (
      /^(AGENT_WORKFLOW_(?!DATA_DIR$)|CODEX_THREAD_ID|CODEX_SESSION_ID|CLAUDECODE|CLAUDE_CODE_SESSION_ID|AGY_SESSION_ID|ANTIGRAVITY_SESSION_ID|GEMINI_CLI|GEMINI_SESSION_ID|COPILOT_SESSION_ID|CURSOR_AGENT|CURSOR_TRACE_ID|KIRO_SESSION_ID|QWEN_CODE_SESSION_ID|OPENCODE)/.test(
        k,
      )
    )
      delete env[k]
  const call = (args, input = '', overrides = {}, expected = 0) => {
    const p = spawnSync(process.execPath, [cli, ...args], {
      cwd: root,
      input,
      env: { ...env, ...overrides },
      windowsHide: true,
      encoding: 'utf8',
      timeout: 45000,
    })
    assert.equal(p.status, expected, [args.join(' '), p.stderr, p.error].join(' '))
    return expected === 0 ? p.stdout.trim() : p.stderr
  }
  const aw = (...args) => call(args)
  const boot = (h) => JSON.parse(aw('ensure', '--host', h, '--json'))
  return { tmp, root, f, r, call, aw, boot }
}

test('未结摘要按工作树保留风险、复查和退回依据，启动只提示最近一项', (t) => {
  const { root, f, r, aw, call } = project(t)
  assert.match(aw('status', '--pending'), /没有匹配/)
  assert.equal(fs.existsSync(f('.agent-workflow')), false)
  aw('init', '--host', 'codex')
  const handoff = f('docs/HANDOFF.md')
  save(handoff, 'handoff')
  fs.utimesSync(handoff, 1000, 1000)
  let seq = 0
  function add(status, extra = {}) {
    const id = randomUUID()
    const start = new Date(1700000000000 + seq++ * 1000).toISOString()
    put(r, { id, start, root, role: 'build', task: 'draft.md', provider: 'codex', status, ...extra })
    return id
  }
  const first = add('review', { requireReview: true })
  const other = path.join(root, 'another')
  const lost = add('running', { root: other, pid: 2147483647, child: process.pid })
  const denied = add('rejected', { reason: '缺少乱序回包验证', parent: first, role: 'review' })
  const failed = add('failed', { root: other, error: '超时\n' + '细节'.repeat(200) })
  const old = add('cancelled', { binding: { change: 'legacy-id' } })
  const closed = add('closed')
  const interrupted = add('running', { pid: 2147483647, warning: '需要复核' })
  const boot = call(['hook', '--host', 'codex'], json({ cwd: root, hook_event_name: 'SessionStart' }))
  assert.match(boot, /status --pending/)
  assert.doesNotMatch(boot, /status --pending --json/)
  assert.ok(boot.includes(interrupted) && !boot.includes(first))
  const list = aw('status', '--pending')
  const row = (id) => list.split('\n').find((s) => s.startsWith(id))
  assert.equal(list.match(/^工作树 /gm).length, 2)
  assert.equal(list.match(/^报告 /gm).length, 1)
  assert.equal(row(closed), undefined)
  assert.match(row(first), /review.*draft\.md.*独立复查.*复验.*交接记录可能过期/)
  assert.match(row(lost), /子进程仍在运行，勿重派/)
  assert.doesNotMatch(row(lost), /retry|交接记录可能过期/)
  assert.ok(row(denied).includes(first))
  assert.match(row(denied), /缺少乱序回包验证/)
  assert.match(row(failed), /超时.*详见 --json/)
  assert.match(row(old), /旧版任务 legacy-id/)
  assert.doesNotMatch(row(old), /重派/)
  assert.match(row(interrupted), /interrupted.*需要复核.*核对现场/)
  assert.match(aw('status', '--active'), /缺少乱序回包验证/)
  const raw = () => JSON.parse(aw('status', '--pending', '--json'))
  const { jobs } = raw()
  assert.equal(jobs.find((j) => j.id === lost).recovery, 'worker-exited-child-running')
  assert.equal(jobs.find((j) => j.id === failed).error, '超时\n' + '细节'.repeat(200))
  assert.equal(JSON.parse(aw('status', '--pending', '--recent', '1', '--json')).jobs[0].id, interrupted)
  const damaged = randomUUID()
  save(record(r, damaged), '{')
  assert.deepEqual(raw().invalidRecords, [damaged])
  const partial = spawnSync(process.execPath, [cli, 'status', '--pending'], { cwd: root, encoding: 'utf8' })
  assert.match(partial.stderr, new RegExp(damaged))
  assert.ok(partial.stdout.includes(first))
})

function invoker(h, config, call) {
  const groups = h === 'agy' ? config['agent-workflow'] : config.hooks
  return (start, worker = false, child = false, tool = 'write_file') => {
    const type = start ? 'SessionStart' : h === 'gemini' ? 'BeforeTool' : 'PreToolUse'
    const event = ['copilot', 'cursor'].includes(h) ? type[0].toLowerCase() + type.slice(1) : type
    const group = h === 'kiro' ? groups.find((g) => g.trigger === type) : groups[event].at(-1)
    const action = group.action ?? group.hooks?.[0] ?? group
    if (group.matcher && !start && tool !== 'read_file') assert.match(tool, new RegExp(group.matcher))
    const command = action.command ?? action.powershell
    const args = command.split(' ')
    assert.equal(args.shift(), 'agent-workflow')
    const input =
      h === 'agy'
        ? {
            hookEventName: type,
            toolCall: { name: tool },
            conversationId: 'one',
            rootConversationId: child ? 'zero' : 'one',
          }
        : h === 'copilot'
          ? { toolName: tool, sessionId: 'one' }
          : {
              hook_event_name: event,
              tool_name: tool,
              session_id: 'one',
              agent_id: child ? 'worker' : undefined,
            }
    const result = call(
      args,
      json(input),
      worker ? { AGENT_WORKFLOW_WORKER: worker === true ? 'job' : worker } : {},
      h === 'kiro' && !start && !worker && tool !== 'read_file' ? 2 : 0,
    )
    return result
  }
}
test('九平台切换、同平台再次接手和无写入状态检查，共用角色及任务历史', async (t) => {
  const { root, f, r, aw, call, boot } = project(t)
  save(f('AGENTS.md'), 'project instructions')
  const other = { hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'other' }] }] } }
  save(f('.claude/settings.json'), json(other))
  save(f('.agents/hooks.json'), json({ existing: { enabled: true } }))
  save(f('.comet/config.yaml'), 'preserve: true\n')
  call(['init'], '', { CLAUDECODE: '1' })
  const role = text(f('.agent-workflow/config.yaml'))
  assert.equal(hostStatus(r, 'claude').state, 'installed')
  const simulated = []
  for (const h of hosts) {
    const prior = JSON.parse(aw('status', '--active', '--host', h, '--json')).host
    if (h !== 'claude') assert.equal(prior.state, 'missing')
    const before = text(f('.agent-workflow/install.json'))
    if (h !== 'claude') assert.equal(hostStatus(r, h).state, 'missing')
    assert.equal(text(f('.agent-workflow/install.json')), before)
    const first = boot(h)
    assert.equal(first.host.state, 'installed')
    assert.match(first.instructions, /run build/)
    assert.match(first.instructions, /run build docs\/workflow\/tasks\/feature\.md/)
    assert.match(first.instructions, /复验通过后执行 agent-workflow done/)
    assert.match(first.instructions, /能并行就同时派发/)
    assert.match(first.instructions, /每 20 分钟查看运行检查/)
    const p = f(first.host.path),
      content = text(p),
      man = text(f('.agent-workflow/install.json'))
    const priorTime = fs.statSync(p).mtimeMs
    assert.equal(boot(h).host.lastSessionStart, undefined)
    assert.equal(text(p), content)
    assert.equal(fs.statSync(p).mtimeMs, priorTime)
    assert.equal(text(f('.agent-workflow/install.json')), man)
    assert.equal(text(f('.agent-workflow/config.yaml')), role)
    if (h !== 'opencode') {
      const invoke = invoker(h, JSON.parse(content), call)
      const start = invoke(true)
      assert.match(start, /run build/)
      assert.match(
        start,
        new RegExp(
          { agy: 'injectSteps', cursor: 'additional_context', kiro: '主会话' }[h] || 'additionalContext',
        ),
      )
      assert.ok(hostStatus(r, h).lastSessionStart)
      assert.doesNotMatch(invoke(true, true), /run build/)
      simulated.push([h, invoke])
    } else {
      // Run the generated plugin using local doubles for the two API dependencies.
      const body = content
        .replace("import { Plugin } from '@opencode/plugin'", 'const Plugin={define:x=>x}')
        .replace("import { spawnSync } from 'node:child_process'", 'const spawnSync=globalThis.awSpawn')
      globalThis.awSpawn = (_, args, opts) => ({
        status: 0,
        stdout: call(args.slice(args.indexOf('hook')), opts.input),
      })
      t.after(() => delete globalThis.awSpawn)
      const plugin = (await import('data:text/javascript;base64,' + Buffer.from(body).toString('base64')))
        .default
      const api = {}
      const bus = {
        hook: (key, fn) => {
          api[key] = fn
        },
      }
      await plugin.setup({ session: bus, tool: bus, location: { directory: root } })
      const event = { system: [], sessionID: 'one' }
      api.context(event)
      assert.match(event.system[0].text, /run build/)
      assert.ok(hostStatus(r, h).lastSessionStart)
      simulated.push([h, api])
    }
  }
  const j = {
    id: randomUUID(),
    root,
    role: 'build',
    status: 'running',
    pid: process.pid,
    readOnly: false,
    start: new Date().toISOString(),
    attempts: 1,
  }
  put(r, j)
  for (const [h, invoke] of simulated) {
    if (h === 'opencode') {
      assert.throws(() => invoke['execute.before']({ tool: 'write' }), /写入任务/)
      invoke['execute.before']({ tool: 'read' })
      continue
    }
    assert.match(invoke(true), new RegExp(j.id))
    assert.match(invoke(false), /写入任务/)
    assert.doesNotMatch(invoke(false, j.id), /写入任务|身份未关联|拒绝|deny|block/)
    assert.doesNotMatch(invoke(false, false, false, 'read_file'), /写入任务/)
  }
  put(r, { ...j, status: 'closed' })
  assert.equal(parse(f('.claude/settings.json')).hooks.SessionStart.length, 2)
  assert.ok(parse(f('.agents/hooks.json')).existing.enabled)
  aw('uninstall')
  assert.deepEqual(parse(f('.claude/settings.json')), other)
  assert.deepEqual(parse(f('.agents/hooks.json')), { existing: { enabled: true } })
  assert.equal(text(f('AGENTS.md')), 'project instructions')
  assert.equal(text(f('.comet/config.yaml')), 'preserve: true\n')
  for (const h of hosts.filter((h) => !['agy', 'claude'].includes(h)))
    assert.ok(!fs.existsSync(f(hostStatus(r, h).path)))
})

test('主机未知、冲突、执行者、禁用、自定义命令均不强行接管', (t) => {
  const { f, aw, call, boot, r } = project(t)
  aw('init')
  const check = (env) => JSON.parse(call(['ensure', '--json'], '', env)).host
  assert.equal(check({}).state, 'unknown')
  assert.equal(check({ CLAUDECODE: '1', CODEX_THREAD_ID: 'id' }).state, 'unknown')
  assert.equal(check({ CODEX_THREAD_ID: 'id' }).state, 'installed')
  assert.match(call(['ensure', '--host', 'agy'], '', { AGENT_WORKFLOW_WORKER: 'id' }, 1), /执行者/)
  assert.ok(!fs.existsSync(f('.agents/hooks.json')))
  const disabled = json({ 'agent-workflow': { enabled: false } })
  save(f('.agents/hooks.json'), disabled)
  assert.equal(boot('agy').host.state, 'disabled')
  assert.equal(text(f('.agents/hooks.json')), disabled)
  save(f('.gemini/settings.json'), 'invalid')
  assert.equal(boot('gemini').host.state, 'customized')
  assert.equal(text(f('.gemini/settings.json')), 'invalid')
  const c = f(boot('claude').host.path)
  const custom = text(c).replace('agent-workflow hook', 'other-command')
  save(c, custom)
  assert.equal(boot('claude').host.state, 'customized')
  assert.equal(text(c), custom)
  aw('update')
  assert.equal(text(c), custom)
  aw('uninstall')
  assert.match(text(c), /other-command/)
})

test('派发、切换平台时保留待核验证据、按需关联复查，拒绝无证据收尾', (t) => {
  const { root, tmp, f, aw, call, r, boot } = project(t)
  aw('init', '--host', 'agy')
  const program = path.join(tmp, 'worker.cjs'),
    adapter = path.join(tmp, 'local.json')
  save(
    program,
    [
      "const fs=require('node:fs')",
      "const input=fs.readFileSync(0,'utf8')",
      "if(!process.env.AGENT_WORKFLOW_WORKER || !input.includes('跳过主会话') || !input.includes('DELIVER')) process.exit(3)",
      "if(!input.includes('只读分析'))fs.writeFileSync('output.txt','DELIVER')",
      "console.log('A1 '+fs.readFileSync('output.txt','utf8'))",
    ].join('\n'),
  )
  save(adapter, json({ executable: process.execPath, args: [program], readOnlyArgs: [] }))
  aw('config', 'executor', adapter)
  aw('config', 'set', 'defaults.executor', 'generic')
  save(f('task.md'), 'A1 DELIVER in output.txt')
  const run = (...args) => aw('run', ...args).match(/[0-9a-f-]{36}/)[0]
  const id = run('build', 'task.md', '--require-review')
  assert.match(aw('wait', id), /DELIVER/)
  aw('uninstall')
  assert.ok(fs.existsSync(f('.agent-workflow/install.json')), 'pending delivery must survive uninstall')
  const next = boot('claude')
  assert.equal(next.host.state, 'deferred')
  assert.ok(!fs.existsSync(f(next.host.path)))
  assert.match(next.instructions, new RegExp(id))
  assert.match(call(['done', id], '', {}, 1), /review/)
  const review = run('review', 'task.md', '--for', id, '--wait')
  assert.match(aw('wait', review), /DELIVER/)
  assert.match(call(['done', review], '', {}, 1), /A1/)
  assert.match(call(['done', review, '--json'], '', {}, 1), /A1/)
  const proof = JSON.parse(aw('done', review, 'A1:output.txt DELIVER', '--json'))
  assert.equal(proof.evidence, 'A1:output.txt DELIVER')
  aw('reject', review, 'review withdrawn')
  assert.match(call(['done', id], '', {}, 1), /review/)
  const replacement = run('review', 'task.md', '--for', id, '--wait')
  aw('done', replacement, 'A1: independent verification')
  aw('done', id, 'checked output.txt')
  assert.ok(!JSON.parse(aw('status', '--active', '--json')).jobs.some((job) => job.id === id))
  assert.equal(boot('claude').host.state, 'installed')
  assert.equal(parse(record(r, id)).status, 'done')
  assert.match(call(['reject', replacement, 'late withdrawal'], '', {}, 1), /不能单独撤回/)
  assert.match(text(report(r, review)), /A1/)
})

test('同步执行复用真实执行器进程，保留失败记录、禁止递归、返工和恢复', (t) => {
  const { tmp, f, aw, r, call } = project(t)
  aw('init', '--host', 'claude')
  const cmd = path.join(tmp, 'check.cjs'),
    spec = path.join(tmp, 'local.json')
  save(
    cmd,
    [
      "const fs=require('fs'),cp=require('child_process')",
      "const prompt=fs.readFileSync(0,'utf8')",
      'const rec=process.env.AGENT_WORKFLOW_WORKER',
      "if (!rec || !prompt.includes('跳过主会话')) process.exit(8)",
      'const nested=cp.spawnSync(process.execPath,[' +
        JSON.stringify(cli) +
        ",'run','build','task.md'],{windowsHide:true,encoding:'utf8'})",
      "if(nested.status!==1 || !nested.stderr.includes('禁止递归派发'))process.exit(9)",
      "if(prompt.includes('FIRST'))console.log('[FAILED] first')",
      "else { fs.writeFileSync('ok.txt','second'); console.log('success second') }",
    ].join('\n'),
  )
  save(spec, json({ executable: process.execPath, args: [cmd], readOnlyArgs: [] }))
  aw('config', 'executor', spec)
  aw('config', 'set', 'defaults.executor', 'generic')
  save(f('task.md'), 'A1 FIRST')
  assert.match(call(['run', 'build', 'task.md', '--wait'], '', {}, 1), /检查失败/)
  const first = JSON.parse(aw('status', '--active', '--json')).jobs[0]
  assert.equal(first.status, 'failed')
  assert.equal(first.attempts, 1)
  save(f('task.md'), 'A1 SECOND')
  assert.match(text(f('.claude/skills/agent-workflow/references/verification.md')), /retry .*不另加 --wait/)
  assert.match(call(['retry', first.id, '--host', 'codex', '--wait'], '', {}, 1), /retry 只接收原任务编号/)
  assert.equal(parse(record(r, first.id)).status, 'failed')
  assert.match(aw('retry', first.id, '--host', 'codex'), /success second/)
  const job = JSON.parse(aw('status', '--active', '--json')).jobs[0]
  assert.equal(job.previous, first.id)
  assert.equal(job.status, 'review')
  assert.equal(job.attempts, 1)
  assert.equal(parse(record(r, first.id)).status, 'superseded')
  assert.equal(text(f('ok.txt')), 'second')
  assert.deepEqual(JSON.parse(aw('done', job.id, '--json')), { id: job.id, status: 'done', evidence: null })
  assert.equal(parse(record(r, job.id)).evidence, '')
  save(f('ok.txt'), 'later changes')
  const next = JSON.parse(aw('ensure', '--host', 'agy', '--json'))
  assert.equal(next.host.state, 'installed')
  call(['accept', job.id, '--confirm'], '', {}, 1)
  assert.equal(parse(record(r, job.id)).status, 'done')
})

test('旧 Codex 可选钩子升级后保持单份，写入拦截与现有确认机制共存', (t) => {
  const { f, aw, call, r, boot } = project(t)
  aw('init', '--codex-hooks')
  const item = boot('codex')
  assert.equal(item.host.state, 'installed')
  const j = {
    id: randomUUID(),
    root: r.root,
    role: 'build',
    status: 'running',
    pid: process.pid,
    readOnly: false,
    start: new Date().toISOString(),
    attempts: 1,
  }
  put(r, j)
  const event = { hook_event_name: 'PreToolUse', tool_name: 'apply_patch' }
  assert.match(call(['hook'], json(event)), /写入任务/)
  assert.match(call(['hook'], json(event), { AGENT_WORKFLOW_WORKER: 'id' }), /执行身份未关联/)
  assert.doesNotMatch(call(['hook'], json(event), { AGENT_WORKFLOW_WORKER: j.id }), /deny|写入任务/)
  put(r, { ...j, readOnly: true })
  assert.match(call(['hook'], json(event), { AGENT_WORKFLOW_WORKER: j.id }), /此任务只读/)
  put(r, { ...j, status: 'closed' })
  aw('update')
  const cfg = parse(f(item.host.path))
  assert.equal(cfg.hooks.SessionStart.length, 1)
  assert.match('apply_patch', new RegExp(cfg.hooks.PreToolUse[0].matcher))
  assert.match(call(['hook'], json({ hook_event_name: 'SessionStart' })), /run build/)
  aw('uninstall')
  assert.ok(!fs.existsSync(f(item.host.path)))
})

test('旧 Codex 钩子同样识别子会话和驼峰工具字段', (t) => {
  const { aw, call } = project(t)
  aw('init', '--codex-hooks')
  const invoke = (event) => JSON.parse(call(['hook'], JSON.stringify(event)))
  const native = { hookEventName: 'PreToolUse', toolName: 'spawn_agent', tool_input: {} }
  assert.equal(invoke(native).hookSpecificOutput?.permissionDecision, 'deny')
  assert.deepEqual(invoke({ hook_event_name: 'PreCompact', session_id: 'a', subagent_id: 'b' }), {})
})

test('卸载预检保留损坏的宿主、清单与项目文件，修好后可重试', (t) => {
  const { f, call, aw } = project(t)
  aw('init', '--host', 'claude')
  const manifest = f('.agent-workflow/install.json')
  const hooks = f('.claude/settings.json')
  const original = text(hooks)
  const plan = text(manifest)
  const agents = text(f('AGENTS.md'))
  save(hooks, '{')
  assert.match(call(['uninstall'], '', {}, 1), /claude/)
  assert.equal(text(hooks), '{')
  assert.equal(text(manifest), plan)
  assert.equal(text(f('AGENTS.md')), agents)
  save(hooks, original)
  aw('uninstall')
  assert.ok(!fs.existsSync(manifest))
  assert.ok(!fs.existsSync(hooks))
})

test('OpenCode 写入前遇到钩子异常会明确报错，读操作仍可继续', async (t) => {
  const { root, f, aw } = project(t)
  aw('init', '--host', 'opencode')
  const file = f('.opencode/plugins/agent-workflow.js')
  const body = text(file)
    .replace("import { Plugin } from '@opencode/plugin'", 'const Plugin={define:x=>x}')
    .replace(
      "import { spawnSync } from 'node:child_process'",
      'const spawnSync=() => globalThis.opencodeResult',
    )
  globalThis.opencodeResult = { status: 1, stderr: 'secret' }
  t.after(() => delete globalThis.opencodeResult)
  const api = {}
  const bus = {
    hook: (k, fn) => {
      api[k] = fn
    },
  }
  const plugin = (await import('data:text/javascript;base64,' + Buffer.from(body).toString('base64'))).default
  await plugin.setup({ session: bus, tool: bus, location: { directory: root } })
  api['execute.before']({ tool: 'read' })
  assert.throws(
    () => api['execute.before']({ tool: 'write' }),
    (e) => /agent-workflow/.test(e.message) && !e.message.includes('secret'),
  )
  const event = { system: [], sessionID: 'abc' }
  api.context(event)
  assert.match(event.system[0].text, /agent-workflow/)
  globalThis.opencodeResult = { status: 0, stdout: 'invalid' }
  assert.throws(() => api['execute.before']({ tool: 'edit' }), /agent-workflow/)
  globalThis.opencodeResult = { status: 0, stdout: JSON.stringify({ context: 'recovered' }) }
  api.context(event)
  assert.equal(event.system.at(-1).text, 'recovered')
  const custom = text(file) + '\n// customized\n'
  save(file, custom)
  aw('update')
  assert.equal(text(file), custom)
})
