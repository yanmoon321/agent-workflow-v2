import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { parse } from 'yaml'
import { cli, git, json, text, save } from '../dist/workspace.js'

function projectFixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aw-yaml-')))
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 4 }))
  git(root, 'init', '-q', '-b', 'main')
  const f = (n) => path.join(root, n)
  const env = { ...process.env }
  for (const key of Object.keys(env))
    if (
      /^(AGENT_WORKFLOW_|CODEX_SESSION_ID|CODEX_THREAD_ID|CLAUDECODE|CLAUDE_CODE_SESSION_ID|AGY_SESSION_ID|GEMINI_SESSION_ID|COPILOT_SESSION_ID|KIRO_SESSION_ID|CURSOR_AGENT|QWEN_CODE_SESSION_ID|OPENCODE_SESSION_ID)/.test(
        key,
      )
    )
      delete env[key]
  const call = (...args) =>
    spawnSync(process.execPath, [cli, ...args], {
      windowsHide: true,
      encoding: 'utf8',
      cwd: root,
      env,
      timeout: 30000,
    })
  const aw = (...args) => {
    const p = call(...args)
    assert.equal(p.status, 0, p.stderr)
    return p.stdout.trim()
  }
  const project = f('.agent-workflow/config.yaml'),
    local = f('.agent-workflow/runtime/local.yaml')
  return { f, aw, call, project, local }
}
test('新配置由 CLI 补齐，标量编辑保持行内注释、其他行排版和换行符', (t) => {
  const { f, aw, project, local, call } = projectFixture(t)
  aw('init')
  assert(!fs.existsSync(f('.agent-workflow/config.json')))
  assert(!fs.existsSync(local))
  assert.equal(JSON.parse(text(f('.agent-workflow/config.schema.json'))).properties.defaults.type, 'object')
  const original = text(project)
    .replace('description: 实现与自测', 'description:   "旧职责" # 团队维护')
    .replaceAll('\n', '\r\n')
  save(project, original)
  aw('config', 'role', 'build', '新的职责')
  assert.equal(text(project), original.replace('旧职责', '新的职责'))
  aw('config', 'set', 'defaults.timeoutMinutes', '42')
  const preference =
    '# yaml-language-server: $schema=./local.schema.json\r\n# 本机备注\r\ndefaults:\r\n  timeoutMinutes:   42   # 仅测试\r\n'
  save(local, preference)
  aw('config', 'set', 'defaults.timeoutMinutes', '43')
  assert.equal(text(local), preference.replace('42', '43'))
  aw('config', 'set', 'preferences.stallMinutes', '15')
  assert(text(local).includes('  timeoutMinutes:   43   # 仅测试\r\n'))
  aw('config', 'unset', 'preferences.stallMinutes')
  assert(text(local).includes('  timeoutMinutes:   43   # 仅测试\r\n'))
  assert.equal(call('config', 'set', 'defaults.timeoutMinutes', '-1').status, 1)
  assert.equal(parse(text(local)).defaults.timeoutMinutes, 43)
  assert(fs.existsSync(f('.agent-workflow/runtime/local.schema.json')))
  const previous = text(project)
  save(project, previous.replace('platform: auto', 'platform: auto\n  platform: agy'))
  assert.notEqual(call('config', 'role', 'api', '维护接口').status, 0)
  assert(text(project).includes('platform: agy'))
})
test('原始 JSON 配置、主备、执行平台档位、本机键与 Git Hook 一起升级，重复更新无漂移', (t) => {
  const { f, aw, project, local } = projectFixture(t)
  aw('init', '--git-hooks')
  const old = parse(text(project))
  fs.unlinkSync(project)
  old.defaults.primary = 'gpt'
  old.defaults.timeoutMinutes = 60
  delete old.defaults.platform
  old.defaults.fallback = 'agy'
  old.providers = { gpt: { model: 'legacy-model', effort: 'low' }, agy: { model: '', effort: '' } }
  old.roles.review = { primary: 'gpt', description: '旧审查', model: 'review-only' }
  old.documents.handoff = 'docs/HANDOFF.md'
  const original = json(old)
  save(f('.agent-workflow/config.json'), original)
  save(
    f('.git/agent-workflow/local.json'),
    json({ 'roles.build.primary': 'gpt', 'roles.build.model': { provider: 'gpt', value: 'local-model' } }),
  )
  const hook = f('.git/hooks/pre-commit')
  save(hook, text(hook).replace('[ -f .agent-workflow/config.yaml ] || ', ''))
  aw('update')
  assert.equal(text(f('.agent-workflow/config.json')), original)
  const fresh = parse(text(project))
  assert.equal(fresh.defaults.platform, 'codex')
  assert.equal(fresh.defaults.timeoutMinutes, null)
  assert.equal(fresh.documents.handoff, 'auto')
  assert.equal(fresh.roles.research.model, 'legacy-model')
  assert.deepEqual(fresh.providers, {})
  assert.match(text(hook), /config.yaml/)
  assert.equal(parse(text(local)).roles.build.model.platform, 'codex')
  const cfg = JSON.parse(aw('config', 'show', '--json'))
  assert.equal(cfg.roles.find((r) => r.name === 'build').model, 'local-model')
  assert.equal(cfg.roles.find((r) => r.name === 'review').model, 'review-only')
  assert.equal(cfg.roles.find((r) => r.name === 'review').effort, 'low')
  const before = text(project),
    prefs = text(local)
  aw('update')
  assert.equal(text(project), before)
  assert.equal(text(local), prefs)
  save(f('task.md'), 'A1: Test')
  const oldArgs = JSON.parse(aw('run', 'review', 'task.md', '--provider', 'gpt', '--dry-run'))
  assert.equal(oldArgs.command[0], 'codex')
  assert.equal(oldArgs.provider, 'codex')
})
test('只迁移旧默认时限，保留自定义时限、本机覆盖和注释，省略时不限时', (t) => {
  const { aw, project, local } = projectFixture(t)
  aw('init')
  const current = text(project).replaceAll('\n', '\r\n')
  const old = current.replace(
    /  timeoutMinutes: null +# [^\r\n]+/,
    '  timeoutMinutes: 60      # 单次执行的超时分钟数',
  )
  assert.notEqual(current, old)
  save(project, old)
  aw('config', 'set', 'defaults.timeoutMinutes', '60')
  const before = text(local)
  aw('update')
  assert.equal(text(project), current)
  assert.equal(text(local), before)
  const effective = () => JSON.parse(aw('config', 'show', '--json')).defaults.timeoutMinutes
  assert.equal(effective(), 60)
  aw('config', 'unset', 'defaults.timeoutMinutes')
  assert.equal(effective(), null)
  const custom = old.replace('单次执行的超时分钟数', '团队明确设定')
  save(project, custom)
  aw('update')
  assert.equal(text(project), custom)
  assert.equal(effective(), 60)
  save(project, custom.replace(/  timeoutMinutes: [^\r\n]+\r\n/, ''))
  assert.equal(effective(), null)
})
test('跨平台共用标准 Skill，保留用户已有技能和修改，卸载只撤回托管内容', (t) => {
  const { aw, f } = projectFixture(t)
  const main = f('.agents/skills/agent-workflow/SKILL.md')
  const cl = f('.claude/skills/agent-workflow/SKILL.md')
  const official = f('.agents/skills/comet-native/SKILL.md')
  save(official, 'original')
  aw('init', '--host', 'claude')
  assert(fs.existsSync(cl))
  assert(!fs.existsSync(main))
  aw('ensure', '--host', 'codex', '--json')
  const stamp = fs.statSync(main).mtimeMs
  const data = text(main)
  assert.equal(parse(data.split('---')[1]).name, 'agent-workflow')
  assert(fs.existsSync(f('.agents/skills/agent-workflow/agents/openai.yaml')))
  for (const h of ['agy', 'codex', 'claude']) aw('ensure', '--host', h, '--json')
  assert.equal(fs.statSync(main).mtimeMs, stamp)
  save(cl, 'custom')
  aw('update')
  assert.equal(text(cl), 'custom')
  aw('uninstall')
  assert.equal(text(cl), 'custom')
  assert.equal(text(official), 'original')
  assert(!fs.existsSync(main))
})
test('已存在的同名 Skill 不被覆盖，重复接入也不自动写入元数据', (t) => {
  const { aw, f } = projectFixture(t)
  const main = f('.agents/skills/agent-workflow/SKILL.md')
  save(main, 'owned')
  aw('init')
  aw('ensure', '--host', 'codex')
  aw('update')
  aw('uninstall')
  assert.equal(text(main), 'owned')
  assert(!fs.existsSync(f('.agents/skills/agent-workflow/agents/openai.yaml')))
})
test('YAML 预设和自定义角色从安装就能生效，项目级模型配置仅接受角色字段', (t) => {
  const { aw, f, call, project } = projectFixture(t)
  save(
    f('preset.yaml'),
    'defaults:\n  executor: codex\nroles:\n  api:\n    model: demo\n    description: API\n',
  )
  aw('init', '--config', 'preset.yaml')
  save(f('task.md'), 'A1: test')
  assert(JSON.parse(aw('run', 'api', 'task.md', '--dry-run')).command.includes('demo'))
  save(project, text(project).replace('providers: {}', 'providers:\n  codex:\n    model: other'))
  const res = call('config', 'show')
  assert.equal(res.status, 1)
  assert.match(res.stderr, /roles/)
})

test('前一版 YAML 的平台字段无损升级，模型作用域、行尾注释、同名角色与 CRLF 保留', (t) => {
  const { aw, f, project, local } = projectFixture(t)
  aw('init')
  const shared = text(project)
    .replaceAll('platform:', 'executor:')
    .replace('executor: auto', 'executor: codex')
    .replace('  research:', '  executor:')
    .replaceAll('\n', '\r\n')
  const raw =
    '# 注释 executor: test\r\nroles:\r\n  build:\r\n    executor: codex # 本机平台\r\n    model: {executor: codex, value: normal}\r\n'
  save(project, shared)
  save(local, raw)
  save(f('.agent-workflow/runtime/local.schema.json'), '{"properties":{"executor":{}}}')
  const before = JSON.parse(aw('config', 'show', '--json'))
  assert.equal(before.roles.find((r) => r.name === 'build').model, 'normal')
  assert.equal(text(local), raw)
  aw('update')
  assert.equal(
    text(project),
    shared.replaceAll('executor: codex', 'platform: codex').replaceAll('executor: null', 'platform: null'),
  )
  assert.equal(text(local), raw.replaceAll('executor: codex', 'platform: codex'))
  const after = JSON.parse(aw('config', 'show', '--json'))
  assert.deepEqual(before.roles, after.roles)
  assert(after.roles.some((r) => r.name === 'executor'))
  const schema = JSON.parse(text(f('.agent-workflow/runtime/local.schema.json')))
  assert(schema.properties.defaults.properties.platform)
  assert(!schema.properties.defaults.properties.executor)
})
test('用户预设的角色展示实际模型、档位和备用平台，含自定义角色及内置审查只读保护', (t) => {
  const { f, aw } = projectFixture(t)
  save(
    f('team.yaml'),
    'defaults:\n  platform: codex\n  fallback: agy\nroles:\n  review:\n    readOnly: false\n    model: custom\n    effort: medium\n  api:\n    description: 接口实现\n    platform: agy\n',
  )
  const intro = aw('init', '--config', f('team.yaml'))
  assert.match(intro, /review \| 独立审查与复验 \| 是 \| codex[^|]*\| custom \| medium \| agy/)
  assert.match(intro, /api \| 接口实现 \| 否 \| agy[^|]*\| 平台默认 \| 平台默认 \| 无/)
})

test('本机 schema 与运行时一致，写入模式只对 agy 开放', async () => {
  const { localSchema, jsonSchema } = await import('../dist/schema.js')
  const providers = JSON.parse(jsonSchema(true)).properties.providers
  assert.equal(localSchema.safeParse({ providers: { codex: { mode: 'auto' } } }).success, false)
  assert.equal(localSchema.safeParse({ providers: { agy: { mode: 'auto' }, other: { limit: 3 } } }).success, true)
  assert.ok(providers.properties.agy.properties.mode)
  assert.ok(!providers.additionalProperties.properties.mode)
})
