import { tempProject } from './fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { parse } from 'yaml'
import { cli, git, hash, json, text, save, repo } from '../dist/workspace.js'

function projectFixture(t) {
  const root = tempProject(t, 'aw-yaml-')
  git(root, 'init', '-q', '-b', 'main')
  const f = (n) => path.join(root, n)
  const env = { ...process.env }
  for (const key of Object.keys(env))
    if (
      /^(AGENT_WORKFLOW_(?!DATA_DIR$)|CODEX_SESSION_ID|CODEX_THREAD_ID|CLAUDECODE|CLAUDE_CODE_SESSION_ID|AGY_SESSION_ID|GEMINI_SESSION_ID|COPILOT_SESSION_ID|KIRO_SESSION_ID|CURSOR_AGENT|QWEN_CODE_SESSION_ID|OPENCODE_SESSION_ID)/.test(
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
    local = path.join(repo(root).state, 'local.yaml')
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
  assert(fs.existsSync(path.join(path.dirname(local), 'local.schema.json')))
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
  save(path.join(path.dirname(local), 'local.schema.json'), '{"properties":{"executor":{}}}')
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
  const schema = JSON.parse(text(path.join(path.dirname(local), 'local.schema.json')))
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
  assert.equal(
    localSchema.safeParse({ providers: { agy: { mode: 'auto' }, other: { limit: 3 } } }).success,
    true,
  )
  assert.ok(providers.properties.agy.properties.mode)
  assert.ok(!providers.additionalProperties.properties.mode)
})

test('三个专项技能与 CLI 共用正文，离线安装携带许可和按需盲评指引', (t) => {
  const { f, aw } = projectFixture(t)
  aw('init', '--host', 'claude', '--full')
  aw('ensure', '--host', 'codex')
  const names = ['reflect', 'correct', 'no-prose']
  for (const dir of ['.claude', '.agents']) {
    for (const name of names) {
      const prefix = dir + '/skills/' + name + '/'
      const doc = text(f(prefix + 'SKILL.md'))
      const header = parse(doc.split('---')[1])
      assert.equal(header.name, name)
      assert.ok(header.description.trim())
      assert.ok(!header['disable-model-invocation'])
      assert.equal(doc.trim(), aw(name))
      assert.equal(text(f(prefix + 'LICENSE')), text(new URL('../skills/LICENSE.pstack', import.meta.url)))
      for (const [, ref] of doc.matchAll(/\]\((references\/[^)]+\.md)\)/g)) assert.ok(text(f(prefix + ref)))
      assert(!fs.existsSync(f('.agent-workflow/templates/' + name.toUpperCase() + '.md')))
    }
    assert.ok(text(f(dir + '/skills/no-prose/references/evaluation.md')))
  }
  assert.equal(aw('template', 'RETRO'), aw('reflect'))
  assert(!fs.existsSync(f('.agent-workflow/templates/RETRO.md')))
  const file = f('.agents/skills/no-prose/references/evaluation.md')
  const stamp = fs.statSync(file).mtimeMs
  aw('update')
  assert.equal(fs.statSync(file).mtimeMs, stamp)
  aw('uninstall')
  assert(!fs.existsSync(file))
  aw('init', '--host', 'codex')
  assert.ok(fs.existsSync(file))
  assert.ok(fs.existsSync(f('.agents/skills/agent-workflow/SKILL.md')))
})

test('同名外部技能、目录链接、单独修改的评估指引和 Comet 保持原样', (t) => {
  const { f, aw } = projectFixture(t)
  const base = '.agents/skills/'
  const custom = f(base + 'reflect/SKILL.md')
  const ref = f(base + 'no-prose/references/evaluation.md')
  const foreign = f(base + 'comet-native')
  save(custom, 'my reflect')
  save(path.join(foreign, 'SKILL.md'), 'official')
  fs.symlinkSync(foreign, f(base + 'correct'), process.platform === 'win32' ? 'junction' : 'dir')
  aw('init', '--host', 'codex')
  save(ref, 'custom eval')
  const customClaude = f('.claude/skills/no-prose/SKILL.md')
  aw('ensure', '--host', 'claude')
  save(customClaude, 'own instructions')
  aw('update')
  aw('ensure', '--host', 'codex')
  assert.equal(text(custom), 'my reflect')
  assert(!fs.existsSync(f(base + 'reflect/LICENSE')))
  assert.deepEqual(fs.readdirSync(foreign), ['SKILL.md'])
  assert.equal(text(ref), 'custom eval')
  aw('uninstall')
  assert.equal(text(custom), 'my reflect')
  assert.equal(text(ref), 'custom eval')
  assert.equal(text(f(base + 'correct/SKILL.md')), 'official')
  assert(!fs.existsSync(f(base + 'no-prose/SKILL.md')))
  assert.ok(fs.existsSync(f(base + 'no-prose/LICENSE')))
  assert.equal(text(customClaude), 'own instructions')
  assert.ok(fs.existsSync(f('.claude/skills/no-prose/references/evaluation.md')))
})

test('旧版完整安装只清理有原始指纹的模板，保留自定义 CLI 覆盖和手写指引', (t) => {
  const { f, aw } = projectFixture(t)
  aw('init', '--full')
  const manifest = f('.agent-workflow/install.json')
  const plan = JSON.parse(text(manifest))
  const old = '原版\n'
  for (const key of ['REFLECT', 'CORRECT', 'NO-PROSE', 'RETRO']) {
    const rel = '.agent-workflow/templates/' + key + '.md'
    save(f(rel), key === 'CORRECT' ? 'project override' : '原版\r\n')
    plan.assets[rel] = hash(old)
  }
  save(manifest, json(plan))
  const instructions = [
    '用户规则',
    '',
    '<!-- agent-workflow:start -->',
    '主会话按 agent-workflow 技能分工、复验与收尾。按需读 .agents/skills/agent-workflow/SKILL.md，Claude 使用 .claude 下的同名技能。执行者只处理收到的任务书。Comet 遵循官方技能。',
    '<!-- agent-workflow:end -->',
  ].join('\r\n')
  save(f('AGENTS.md'), instructions)
  aw('update')
  assert.match(text(f('AGENTS.md')), /^用户规则[\s\S]*reflect.*correct.*no-prose/)
  assert.equal(aw('correct'), 'project override')
  for (const k of ['REFLECT', 'NO-PROSE', 'RETRO'])
    assert(!fs.existsSync(f('.agent-workflow/templates/' + k + '.md')))
  assert.ok(!JSON.parse(text(manifest)).assets['.agent-workflow/templates/CORRECT.md'])
  aw('uninstall')
  assert.equal(text(f('AGENTS.md')), '用户规则')
  assert.equal(text(f('.agent-workflow/templates/CORRECT.md')), 'project override')
})

test('提交检查覆盖托管的专项技能，跳过项目已有同名技能', (t) => {
  const { f, aw, call } = projectFixture(t)
  const owned = '.agents/skills/correct/SKILL.md'
  const foreign = '.agents/skills/reflect/SKILL.md'
  const dated = '# 2026-01-01 临时规则\n'
  save(f(foreign), dated)
  aw('init', '--host', 'codex')
  git(f('.'), 'add', foreign)
  aw('check', 'pre-commit')
  save(f(owned), dated)
  git(f('.'), 'add', owned)
  assert.match(call('check', 'pre-commit').stderr, /correct.*按日期追加/)
})
