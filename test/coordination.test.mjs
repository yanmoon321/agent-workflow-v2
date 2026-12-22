import { tempProject } from './fixture.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { repo, git, save, text, json, parse } from '../dist/workspace.js'
import { config } from '../dist/config.js'
import { assess } from '../dist/authority.js'
import { hostHook } from '../dist/session.js'
import { hosts } from '../dist/host-context.js'

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url))
function fixture(t) {
  const dir = tempProject(t, 'coordination ')
  const root = path.join(dir, 'first')
  fs.mkdirSync(root)
  git(root, 'init', '-q', '-b', 'main')
  git(root, 'config', 'core.autocrlf', 'false')
  const call = (argv, input = {}, cwd = root, command = cli, extra = {}) => {
    const result = spawnSync(process.execPath, [command, ...argv], {
      cwd,
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, ...extra },
      input: json(input),
      timeout: 60000,
    })
    if (result.error) throw result.error
    return result
  }
  const aw = (...args) => {
    const p = call(args)
    assert.equal(p.status, 0, p.stderr + ' ' + p.stdout)
    return p.stdout
  }
  const f = (n) => path.join(root, n)
  save(f('a.txt'), 'one\ntwo\n')
  save(f('b.txt'), 'three\n')
  save(f('AGENTS.md'), 'project\n<comet-ambient-resume>\noriginal\n</comet-ambient-resume>')
  aw('init', '--host', 'agy')
  const adapter = path.join(dir, 'adapter.json'),
    exe = path.join(dir, 'worker.cjs')
  save(adapter, json({ executable: process.execPath, args: [exe], readOnlyArgs: [] }))
  aw('config', 'executor', adapter)
  aw('config', 'set', 'defaults.platform', 'generic')
  const r = repo(root)
  return { root, r, dir, f, aw, call, exe }
}
const large = {
  hookEventName: 'PreToolUse',
  conversationId: 'session',
  lastUserInput: '实现全套功能',
  toolCall: { name: 'write_file', args: { file_path: 'a.txt', content: 'big\nchange\n' } },
}
const small = {
  ...large,
  lastUserInput: '修正标签',
  toolCall: {
    name: 'replace_file_content',
    args: { TargetFile: 'a.txt', TargetContent: 'one', ReplacementContent: 'first' },
  },
}
const hook = ['hook', '--host', 'agy']
const ticket = (d) => d.reason.match(/assess ([a-f0-9]{24}) /)[1]
const detail = ['更正按钮标题', '同步标题和相关样式', '同一按钮可以一起验证']
const decision = (id, ...files) => ['assess', id, 'direct', ...detail, ...files]

test('首次写入需要判断，多处小改可连续完成，新请求不能沿用旧通行记录', (t) => {
  const { r, call, aw, f } = fixture(t)
  const event = (i) => JSON.parse(call(hook, i).stdout)
  const id = ticket(event(small))
  assert.match(event(large).reason, /run build/)
  assert.deepEqual(
    event({ ...small, toolCall: { name: 'write_file', args: { Path: 'docs/workflow/tasks/a.md' } } }),
    {},
  )
  aw(...decision(id, 'a.txt', 'b.txt'))
  assert.deepEqual(event(small), {})
  save(f('a.txt'), 'first\ntwo\n')
  const other = { ...small, toolCall: { name: 'write_file', args: { Path: 'b.txt', content: 'a\nb\nc' } } }
  assert.deepEqual(event(other), {})
  assert.deepEqual(event(other), {})
  assert.equal(event(large).decision, 'deny')
  assert.equal(event({ ...small, turnId: 'new-turn-same-text' }).decision, 'deny')
  assert.equal(event({ ...small, conversationId: 'other' }).decision, 'deny')
  assert.equal(JSON.parse(aw('status', '--active', '--json')).total, 0)
  const data = text(path.join(r.state, 'assessments', id + '.json'))
  assert.doesNotMatch(data, /修正标签|标题|实现全套功能|first/)
  const item = Object.values(JSON.parse(data).goals)[0]
  assert.equal(item.touched.length, 2)
  assert.equal(item.writes, 3)
})

test('禁止空话、重放、目录放行、伪造用户或流程依据，扩大范围须重新判断', (t) => {
  const { call, aw, r } = fixture(t)
  const event = (i) => JSON.parse(call(hook, i).stdout)
  const id = ticket(event(small))
  for (const args of [
    ['assess', id, 'direct', '小需求', '小改', '简单', 'a.txt'],
    ['assess', id, 'direct', ...detail.slice(0, 2), '只是一个小任务。', 'a.txt'],
    ['assess', id, 'direct', ...detail.slice(0, 2), 'just a small change', 'a.txt'],
    ['assess', id, 'direct', '改按钮', '改按钮', '改按钮', 'a.txt'],
    ['assess', id, 'direct', ...detail],
    ['direct', id, 'flow', '我可以直接改'],
    ['direct', id, 'user', '授权'],
    ['assess', id, 'parallel', ...detail, 'a.txt'],
    decision(id, '.'),
    decision(id, '**'),
    decision(id, '../x'),
    decision(id, '.agent-workflow'),
    decision(id, '.agent-workflow/runtime/a.json'),
  ])
    assert.notEqual(call(args).status, 0, args.join(' '))
  assert.equal(call(decision(id, 'a.txt'), {}, r.root, cli, { AGENT_WORKFLOW_WORKER: 'fake' }).status, 1)
  assert.equal(event(small).decision, 'deny')
  aw(...decision(id, 'a.txt'))
  assert.deepEqual(event(small), {})
  const second = { ...small, toolCall: { name: 'write_file', args: { path: 'b.txt' } } }
  assert.match(event(second).reason, /extend/)
  assert.notEqual(call(decision(id, 'b.txt')).status, 0)
  aw('assess', id, 'direct', '换一个目标', '只更改帮助提示', '局部修改可复验', 'b.txt')
  assert.match(event(second).reason, /不能另换目标/)
  assert.notEqual(call(['assess', id, 'extend', ...detail, 'b.txt']).status, 0)
  aw('assess', id, 'extend', detail[0], '补充按钮的悬停样式', '同一组件内新增悬停验证', 'b.txt')
  assert.deepEqual(event(second), {})
  assert.deepEqual(event(small), {})
  assert.match(event({ ...second, lastUserInput: '再调一下这个按钮' }).reason, /assess/)
  aw(...decision(id, 'b.txt'))
  assert.deepEqual(event({ ...second, lastUserInput: '再调一下这个按钮' }), {})
  assert.equal(Object.keys(parse(path.join(r.state, 'assessments', id + '.json')).goals).length, 1)
  aw('assess', id, 'direct', '修正另一标签', '调整帮助提示', '现有断言能覆盖', 'b.txt')
  assert.deepEqual(event({ ...second, lastUserInput: '修正另一个标题' }), {})
  assert.equal(Object.keys(parse(path.join(r.state, 'assessments', id + '.json')).goals).length, 2)
})

test('九种宿主先评估再直做，保留读操作与任务书编写', (t) => {
  const { r } = fixture(t)
  const c = config(r)
  for (const h of hosts) {
    const invoke = (tool_name, tool_input) =>
      hostHook(r, c, h, {
        hook_event_name: h === 'gemini' ? 'BeforeTool' : 'PreToolUse',
        session_id: 's',
        tool_name,
        tool_input,
      })
    assert.match(json(invoke('Write', { file_path: 'a.txt', content: 'abc\ndef\n' })), /run build/, h)
    assert.deepEqual(invoke('Read', { file_path: 'a.txt' }), {})
    assert.deepEqual(invoke('Write', { file_path: '.agent-workflow/tasks/a.md' }), {})
    const id = json(invoke('Edit', { file_path: 'a.txt' })).match(/assess ([a-f0-9]{24})/)[1]
    assess(r, decision(id, 'a.txt', 'b.txt').slice(1))
    assert.deepEqual(invoke('Write', { file_path: 'a.txt', content: 'foo\nbar' }), {}, h)
    assert.deepEqual(invoke('Write', { file_path: 'b.txt', content: 'x' }), {}, h)
    assert.match(json(invoke('Write', { file_path: 'c.txt' })), /extend/, h)
  }
})

test('多文件补丁完整核对，覆盖常见脚本写入，读命令与测试保持放行', (t) => {
  const { r, aw } = fixture(t)
  const c = config(r)
  const invoke = (name, input) =>
    hostHook(r, c, 'codex', {
      hook_event_name: 'PreToolUse',
      tool_name: name,
      session_id: 'c',
      turn_id: 'first',
      tool_input: input,
    })
  const patch = (command) => invoke('apply_patch', { command })
  const shell = (command) => invoke('Bash', { command })
  const start = json(hostHook(r, c, 'codex', { hook_event_name: 'SessionStart', session_id: 'c' }))
  const id = start.match(/assess ([a-f0-9]{24})/)[1]
  const diff = '*** Begin Patch\n*** Update File: a.txt\n@@\n-one\n+first\n'
  for (const command of [
    "sed -i 's/one/first/' a.txt",
    'Copy-Item x a.txt -Force',
    'cp x a.txt',
    'echo x > a.txt',
    'Set-Content -Path a.txt x',
    "node -e \"require('fs').writeFileSync('a.txt','x')\"",
    "python -c \"open('a.txt','w')\"",
  ])
    assert.match(json(shell(command)), /assess/, command)
  for (const command of [
    'git status --short',
    'rg "a > b"',
    'Get-Content a.txt | Select-String "rm test"',
    'npm test',
    'Get-Content a.txt',
    'echo ok > .agent-workflow/tasks/a.md',
    'agent-workflow run build t.md --wait',
  ])
    assert.deepEqual(shell(command), {})
  assert.match(json(patch(diff + '*** End Patch')), /assess/)
  assert.deepEqual(
    patch('*** Begin Patch\n*** Add File: docs/comet/changes/demo/brief.md\n+shape\n*** End Patch'),
    {},
  )
  aw(...decision(id, 'a.txt', 'b.txt'))
  assert.deepEqual(patch(diff + '*** Update File: b.txt\n@@\n-three\n+four\n*** End Patch'), {})
  assert.match(json(patch(diff + '*** Move to: c.txt\n*** End Patch')), /extend/)
  assert.match(json(patch(diff + '*** Add File: c.txt\n+x\n*** End Patch')), /extend/)
  assert.match(json(invoke('write_file', {})), /路径/)
  assert.match(json(shell('echo x > b.txt; echo y > c.txt')), /extend/)
  assert.match(json(shell('echo x > .agent-workflow/runtime/assessments/x.json')), /运行记录/)
})

test('多目录大范围要求复评，批量翻译仍能一起完成，首次声明不能覆盖同请求已执行的决定', (t) => {
  const { call, r, aw } = fixture(t)
  const first = { ...small, toolCall: { name: 'write_file', args: { Path: 'lang/0/copy.json' } } }
  const event = (i) => JSON.parse(call(hook, i).stdout)
  const id = ticket(event(first))
  const files = Array.from({ length: 12 }, (_, i) => 'lang/' + i + '/copy.json')
  assert.match(call(decision(id, ...files)).stderr, /重新判断/)
  assert.match(
    call(['assess', id, 'direct', ...detail.slice(0, 2), '我觉得是小需求', files[0]]).stderr,
    /具体说明/,
  )
  assert.match(
    call(['assess', id, 'direct', detail[0], 'A1 A2 A3 A4 A5 A6 A7 A8', detail[2], files[0]]).stderr,
    /重新判断/,
  )
  assert.equal(event(first).decision, 'deny')
  aw(
    'assess',
    id,
    'direct',
    '统一多语言短句',
    '所有现有词典同步按钮标题',
    '不可拆分：同一词条，用一次全语言快照核对',
    ...files,
  )
  const c = config(r)
  for (const name of files)
    assert.deepEqual(
      hostHook(r, c, 'agy', { ...first, toolCall: { name: 'write_file', args: { Path: name } } }),
      {},
    )
  const entry = Object.values(parse(path.join(r.state, 'assessments', id + '.json')).goals)[0]
  assert.equal(entry.touched.length, 12)
  assert.equal(entry.writes, 12)
})
test('单行权限修改与同组件多次样式修改、补丁混写、跨文件续改', (t) => {
  const { r, aw } = fixture(t),
    c = config(r)
  const invoke = (name, input, turn = 'initial') =>
    hostHook(r, c, 'claude', {
      session_id: 'scope',
      turn_id: turn,
      hook_event_name: 'PreToolUse',
      tool_name: name,
      tool_input: input,
    })
  const policy = { file_path: 'access.ts', old_string: 'return true', new_string: 'return admin' }
  const id = json(invoke('Edit', policy)).match(/assess ([a-f0-9]{24})/)[1]
  aw('assess', id, 'direct', '纠正权限条件', '替换一行授权条件', '现有正反用例足够覆盖', 'access.ts')
  assert.deepEqual(invoke('Edit', policy), {})
  aw(...decision(id, 'button.css', 'button.json'))
  for (let i = 0; i < 26; i++)
    assert.deepEqual(
      invoke(
        'Edit',
        { file_path: i % 2 ? 'button.css' : 'button.json', new_string: 'x'.repeat(200) },
        'next',
      ),
      {},
    )
  assert.match(
    json(
      invoke(
        'apply_patch',
        {
          input:
            '*** Begin Patch\n*** Add File: .agent-workflow/tasks/s.md\n+brief\n*** Add File: foo.ts\n+x\n*** End Patch',
        },
        'next',
      ),
    ),
    /extend/,
  )
  assert.match(json(invoke('Edit', policy, 'next')), /extend/)
})
test('实际任务书识别行内验收项、修改清单、引用，默认提醒，保留只读与显式配置', (t) => {
  const { f, call, aw } = fixture(t)
  const big = Array.from({ length: 8 }, (_, i) => 'A' + (i + 1)).join('、')
  const scope =
    '## 允许修改的文件范围（严格限定）\n- ' +
    Array.from({ length: 10 }, (_, i) => '\x60src/a' + i + '.ts\x60').join('、')
  const dry = ['run', 'build', 'task.md', '--dry-run']
  save(f('brief.md'), big + '\n不可拆分：别的任务')
  const plain = '## 范围\n' + Array.from({ length: 10 }, (_, i) => '- src/a' + i + '.ts').join('\n')
  for (const source of [big, scope, plain, scope + '\n拆分：<方案>', '引用：brief.md']) {
    save(f('task.md'), source)
    for (const args of [dry, ['check-task', 'task.md']]) {
      const result = call(args)
      assert.equal(result.status, 0, result.stderr)
      assert.match(result.stderr, /复核分工/)
      if (args === dry) assert.ok(JSON.parse(result.stdout).command)
    }
  }
  const policy = () => JSON.parse(aw('config', 'show', '--json')).taskSizePolicy
  assert.deepEqual(policy(), { maxCriteria: 'advisory', maxFiles: 'advisory' })
  aw('config', 'set', 'guards.maxCriteria', '8')
  assert.match(call(dry).stderr, /显式阈值/)
  assert.notEqual(call(['check-task', 'task.md']).status, 0)
  aw('run', 'review', 'task.md', '--dry-run')
  save(f('task.md'), plain)
  aw(...dry)
  aw('config', 'set', 'guards.maxFiles', '10')
  assert.notEqual(call(dry).status, 0)
  save(f('task.md'), big + '\n拆分：只做底座，页面组独立交付')
  aw(...dry)
  save(f('task.md'), scope + '\n不可拆分：共享声明和定义需要同步改名')
  aw(...dry)
  aw('config', 'set', 'guards.maxCriteria', '10')
  save(f('task.md'), big)
  aw(...dry)
  aw('config', 'set', 'guards.maxFiles', 'null')
  assert.deepEqual(policy(), { maxCriteria: 'required', maxFiles: 'off' })
  save(f('task.md'), plain)
  aw(...dry)
})
test('没有可用 CLI 时仍判断规模，允许直做且不伪造派发', (t) => {
  const { r, dir } = fixture(t)
  const c = config(r),
    saved = process.env.PATH
  const empty = { ...r, state: path.join(dir, 'empty') }
  fs.mkdirSync(empty.state)
  try {
    process.env.PATH = empty.state
    const key = ticket(hostHook(empty, c, 'agy', large))
    assess(empty, decision(key, 'a.txt').slice(1))
    assert.deepEqual(hostHook(empty, c, 'agy', large), {})
  } finally {
    process.env.PATH = saved
  }
  assert.equal(fs.existsSync(path.join(empty.state, 'runs')), false)
})
function linked(x) {
  const { dir, root, f } = x
  git(root, 'add', 'a.txt', 'b.txt', '.agent-workflow/config.yaml')
  git(
    root,
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=dev@example.invalid',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-qm',
    'fixture',
  )
  const second = path.join(dir, 'second')
  git(root, 'worktree', 'add', '-q', '-b', 'second', second)
  save(f('first.md'), 'A1: left\n负责路径：a.txt')
  save(path.join(second, 'second.md'), 'A2: right\n负责路径：b.txt')
  return second
}
test('真实并行写入双工作树，共享文件在启动前拒绝，执行者越界拒绝，证据逐项收取', (t) => {
  const x = fixture(t),
    second = linked(x)
  const { r, f, dir, aw, exe, call } = x
  const args = ['run', 'build', 'first.md', '../second/second.md', '--wait']
  const other = path.join(second, 'second.md')
  const clean = text(other)
  for (const source of ['A2: missing', 'A2: conflict\n负责路径：a.txt', 'A2: bad\n负责路径：../a.txt']) {
    save(other, source)
    assert.notEqual(call(args).status, 0)
    assert.equal(JSON.parse(aw('status', '--json')).total, 0)
  }
  save(other, clean)
  const previews = JSON.parse(aw(...args, '--dry-run'))
  assert.deepEqual(
    previews.map((item) => item.owns),
    [['a.txt'], ['b.txt']],
  )
  save(
    exe,
    [
      "const fs=require('fs'),path=require('path'),cp=require('child_process')",
      "const left=path.basename(process.cwd())==='first',name=left?'a.txt':'b.txt',other=left?'b.txt':'a.txt'",
      "const prompt=fs.readFileSync(0,'utf8')",
      "if(!prompt.includes(left?'A1: left':'A2: right'))process.exit(3)",
      'fs.writeFileSync(path.join(__dirname,name),String(Date.now()))',
      'const until=Date.now()+24000',
      'while(!fs.existsSync(path.join(__dirname,other))){if(Date.now()>until)process.exit(4);Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,25)}',
      'const hook=p=>JSON.parse(cp.execFileSync(process.execPath,[' +
        JSON.stringify(cli) +
        ",'hook','--host','agy'],{input:JSON.stringify({hookEventName:'PreToolUse',toolCall:{name:'write_file',args:{path:p}}}),encoding:'utf8',windowsHide:true}))",
      "if(hook(name).decision||hook(other).decision!=='deny')process.exit(6)",
      "fs.writeFileSync(name,'verified '+name);console.log('proof '+name)",
    ].join('\n'),
  )
  const result = aw(...args)
  assert.match(result, /proof a.txt/)
  assert.match(result, /proof b.txt/)
  assert.equal(text(f('a.txt')), 'verified a.txt')
  assert.equal(text(path.join(second, 'b.txt')), 'verified b.txt')
  const jobs = JSON.parse(aw('status', '--json')).jobs
  assert.equal(jobs.length, 2)
  assert.ok(jobs[0].allocation.batch)
  assert.equal(jobs[0].allocation.batch, jobs[1].allocation.batch)
  assert.equal(jobs[0].allocation.size, 2)
  assert.equal(JSON.parse(call(hook, small).stdout).decision, 'deny')
  assert(jobs.every((j) => j.status === 'review'))
  assert(Date.parse(jobs[1].start) < Date.parse(jobs[0].end))
  for (const job of jobs) {
    assert.match(call(['done', job.id], {}, job.root).stderr, /复验证据/)
    const p = call(['done', job.id, 'checked ' + job.owns[0]], {}, job.root)
    assert.equal(p.status, 0, p.stderr)
  }
  assert.equal(parse(path.join(r.state, 'runs', jobs[0].id + '.json')).status, 'done')
})
test('无宿主 Hook 的子进程越界仍被工作区快照检出，保留现场', (t) => {
  const { aw, f, call, exe } = fixture(t)
  save(f('task.md'), 'A1: only a\n负责路径：a.txt')
  save(
    exe,
    "const fs=require('fs');fs.readFileSync(0,'utf8');fs.writeFileSync('b.txt','unexpected');console.log('ok')",
  )
  assert.match(call(['run', 'build', 'task.md', '--wait']).stderr, /负责路径以外/)
  assert.equal(text(f('b.txt')), 'unexpected')
  assert.equal(JSON.parse(aw('status', '--active', '--json')).jobs[0].status, 'failed')
})

test('执行中改写嵌套引用不得生成可验收回执', (t) => {
  const { aw, f, call, exe } = fixture(t)
  save(f('task.md'), 'A1: task\n引用：brief.md')
  save(f('brief.md'), 'Brief: criteria.md')
  save(f('criteria.md'), 'original')
  save(exe, "require('fs').writeFileSync('criteria.md','drift'); console.log('ok')")
  const p = call(['run', 'build', 'task.md', '--wait'])
  assert.equal(p.status, 1, p.stdout)
  assert.match(p.stderr, /引用/)
  assert.equal(JSON.parse(aw('status', '--json')).jobs[0].status, 'failed')
})

test('第二工作树复查策略错误时整组不得启动，预演与执行一致', (t) => {
  const x = fixture(t)
  const second = linked(x)
  save(x.exe, "console.log('should never launch')")
  const cfg = path.join(second, '.agent-workflow/config.yaml')
  save(cfg, text(cfg).replace('crossReview: []', 'crossReview: [build]'))
  const args = ['run', 'build', 'first.md', '../second/second.md']
  const dry = x.call([...args, '--dry-run'])
  const live = x.call(args)
  assert.equal(JSON.parse(x.aw('status', '--json')).total, 0)
  for (const p of [dry, live]) {
    assert.equal(p.status, 1)
    assert.match(p.stderr, /跨平台复查/)
  }
})

test('外部自动收取只显示长报告节选，原件和显式收取不丢内容', (t) => {
  const { f, exe, aw } = fixture(t)
  save(f('task.md'), 'A1: work')
  save(exe, `console.log('start' + '.'.repeat(2000) + 'payload' + '\\n风险：导出缺列\\n' + '.'.repeat(2500) + 'end')`)
  const summary = aw('run', 'build', 'task.md', '--wait')
  assert.match(summary, /长报告已节选[\s\S]*风险：导出缺列/)
  assert.doesNotMatch(summary, /payload/)
  const [job] = JSON.parse(aw('status', '--json')).jobs
  assert.match(text(job.report), /payload/)
  assert.match(aw('wait', job.id), /payload/)
})

test('外部写入与原生写入共用待复验范围保护，允许只读核验', (t) => {
  const { f, exe, aw, call } = fixture(t)
  save(f('task.md'), 'A1: work\n负责路径：src')
  save(f('second.md'), 'A1: work\n负责路径：src/ui.ts')
  save(exe, "console.log('verified')")
  aw('run', 'build', 'task.md', '--wait')
  const p = call(['run', 'build', 'second.md', '--wait'])
  assert.equal(p.status, 1)
  assert.match(p.stderr, /待复验/)
  aw('run', 'review', 'task.md', '--wait')
  assert.equal(JSON.parse(aw('status', '--json')).total, 2)
})

function independent(t, second = 'b.txt') {
  const { f, exe, aw, call } = fixture(t)
  save(f('left.md'), 'A1: left\n负责路径：a.txt')
  save(f('right.md'), 'A1: right\n负责路径：' + second)
  save(
    exe,
    "const fs=require('fs');const s=fs.readFileSync(0,'utf8');const p=s.match(/负责路径：([^\\r\\n]+)/)[1].trim();fs.writeFileSync(p,'result');console.log('ok')",
  )
  const run = (name) => aw('run', 'build', name, '--wait').match(/[0-9a-f-]{36}/)[0]
  const a = run('left.md'),
    b = run('right.md')
  aw('done', b, 'A1: checked second')
  return { f, call, aw, a }
}
test('同树独立交付可倒序复验，未知改动和本人范围变化仍阻止关闭', (t) => {
  const { f, call, aw, a } = independent(t)
  const done = ['done', a, 'A1: checked a']
  save(f('new.txt'), 'unknown')
  assert.match(call(done).stderr, /现场/)
  fs.unlinkSync(f('new.txt'))
  save(f('a.txt'), 'changed')
  assert.match(call(done).stderr, /现场/)
  save(f('a.txt'), 'result')
  aw(...done)
  assert.match(aw('history'), /0 条/)
})
test('即使任务路径互斥，共享依赖变化也不能沿用旧复验依据', (t) => {
  const { a, call } = independent(t, 'package-lock.json')
  assert.match(call(['done', a, 'A1: checked a']).stderr, /现场/)
})
