// Usage: node test/compare-policy.mjs [directory containing dist/]
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
const pkg = path.resolve(process.argv[2] ?? path.join(import.meta.dirname, '..'))
const get = (name) => import(pathToFileURL(path.join(pkg, 'dist', name + '.js')))
const { repo, git, save, text, cli } = await get('workspace')
const { hostHook } = await get('session')
const { checkTask } = await get('policy')
const { config } = await get('config')
const tmp = path.resolve(os.tmpdir())
const lab = fs.mkdtempSync(path.join(tmp, 'workflow-comparison-'))
process.env.AGENT_WORKFLOW_DATA_DIR = path.join(lab, 'state')
const root = path.join(lab, 'repo')
fs.mkdirSync(root)
const file = (name) => path.join(root, name)
const cmd = (...args) => {
  const p = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8', windowsHide: true })
  assert.equal(p.status, 0, p.stderr)
  return p.stdout
}
try {
  git(root, 'init', '-q', '-b', 'main')
  cmd('init', '--host', 'codex')
  const r = { ...repo(root), host: 'codex' }
  const c = config(r)
  const hook = (h, e) => hostHook({ ...r, host: h }, c, h, e)
  const event = { hook_event_name: 'SessionStart', session_id: 'one' }
  const start = hook('codex', event).hookSpecificOutput.additionalContext
  const length = (s) => [...s.replaceAll('\r\n', '\n')].length
  const sizes = {
    session: length(start),
    ensure: length(JSON.parse(cmd('ensure', '--host', 'codex', '--json')).instructions),
    agents: length(text(file('AGENTS.md'))),
    workflow: fs.existsSync(file('.agent-workflow/WORKFLOW.md'))
      ? length(text(file('.agent-workflow/WORKFLOW.md')))
      : 0,
    knowledge: fs.existsSync(file('.agents/skills/agent-workflow/references/knowledge.md'))
      ? length(text(file('.agents/skills/agent-workflow/references/knowledge.md')))
      : 0,
    skill: length(text(path.join(pkg, 'skills/agent-workflow/SKILL.md'))),
    worker: length(hook('codex', { ...event, agent_id: 'child' }).hookSpecificOutput.additionalContext),
  }
  const series = (n, label) => Array.from({ length: n }, (_, i) => label(i + 1)).join('\n')
  const ids = (n) => series(n, (i) => 'A' + i + '：核对第' + i + '种边界')
  const files = (n) => '## 允许修改\n' + series(n, (i) => '- locale/' + i + '.json')
  save(file('brief.md'), ids(12))
  const cases = {
    small: ids(2),
    below: ids(7) + '\n' + files(9),
    boundary: ids(8),
    rename: files(10),
    translated: files(20),
    reference: '引用：brief.md\nA1：只改文案',
    coupled: ids(12) + '\n不可拆分：共享类型定义须一次迁移',
    independent: ids(8) + '\n## 范围\n- billing/\n- editor/',
    empty: '',
    template: '<可观察的完成条件>',
    outside: '引用：../outside.md',
    missing: '引用：absent.md',
  }
  function blocked(options) {
    const reminders = []
    const rejected = Object.entries(cases)
      .filter(([name, source]) => {
        try {
          checkTask(r, { ...c, guards: { ...c.guards, ...options } }, source, () => reminders.push(name))
          return false
        } catch {
          return true
        }
      })
      .map(([name]) => name)
    return { rejected, reminders }
  }
  const size = {
    default: blocked({}),
    explicit: blocked({ maxCriteria: 8, maxFiles: 10 }),
    off: blocked({ maxCriteria: null, maxFiles: null }),
  }
  const write = (user, name = 'a.txt', session = 'thread') =>
    hook('agy', {
      hookEventName: 'PreToolUse',
      conversationId: session,
      lastUserInput: user,
      toolCall: { name: 'write_file', args: { Path: name, content: 'sample' } },
    })
  const user = '更正按钮标题'
  const first = write(user)
  const key = first.reason.match(/assess ([a-f0-9]{24}) /)[1]
  cmd('assess', key, 'direct', user, '同步标题和样式', '同一按钮可一起核对', 'a.txt', 'b.css')
  const denied = (x) => x.decision === 'deny'
  const assess = {
    firstBlocked: denied(first),
    repeatAllowed: Array.from({ length: 20 }, (_, i) => write(user, i % 2 ? 'b.css' : 'a.txt')).filter(
      (x) => !denied(x),
    ).length,
    extraFileBlocked: denied(write(user, 'other.ts')),
    otherSessionBlocked: denied(write(user, 'a.txt', 'other')),
    followUpBlocked: denied(write('把同一按钮改成蓝色')),
    unrelatedBlocked: denied(write('重写整套界面')),
  }
  console.log(JSON.stringify({ sizes, size, assess }, null, 2))
} finally {
  if (path.dirname(lab) === tmp && path.basename(lab).startsWith('workflow-comparison-'))
    fs.rmSync(lab, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 })
}
