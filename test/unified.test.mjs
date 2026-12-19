import { changeIndex } from '../dist/module-index.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fixture, base } from './knowledge-fixture.mjs'
import { git } from '../dist/workspace.js'
import { projectKnowledge } from '../dist/knowledge.js'
import { hostHook } from '../dist/session.js'

const index = '.agent-workflow/modules.json'
function example(t) {
  const f = fixture(t)
  const aw = (cmd, ...args) => projectKnowledge(f.r, () => f.c, cmd, args)
  const commit = () => {
    git(f.r.root, 'add', 'src', index)
    git(
      f.r.root,
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=f@local.invalid',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '-qm',
      'sample',
    )
  }
  const setup = () => aw('index', 'set', 'editor', 'src/editor.ts', '--entry', '编辑', 'src/editor.ts#edit')
  const query = (...args) => f.call(args).stdout
  return { ...f, aw, commit, query, setup }
}
test('纯索引维护与经验独立，入口换位置时旧文件和其他功能继续可用', (t) => {
  const { write, f, setup, read, aw, query } = example(t)
  setup()
  assert.equal(fs.existsSync(f('docs/workflow/knowledge')), false)
  write('src/save.ts', 'export function persist(){}')
  write('tests/editor.ts', 'check')
  write('docs/comet/specs/editor/spec.md', '保存规则')
  aw(
    'index',
    'set',
    'editor',
    'src/editor.ts',
    'src/save.ts',
    '--entry',
    '保存',
    'src/save.ts#persist',
    '--test',
    'tests/editor.ts',
    '--ref',
    'docs/comet/specs/editor/spec.md',
  )
  let text = query('search', '保存')
  assert.match(text, /save.ts#persist/)
  assert.match(text, /spec.md/)
  aw('index', 'set', 'editor', '--entry', '保存', 'src/editor.ts#save')
  const current = read(index)
  assert.match(current, /editor.ts#edit/)
  assert.match(current, /editor.ts#save/)
  assert.doesNotMatch(current, /persist/)
  assert.throws(() => aw('index', 'set', 'editor', 'src/save.ts'), /范围/)
  assert.equal(read(index), current)
  aw('notes', 'set', 'editor', '重试', '离线场景仅重试一次，经断网复验')
  assert.match(query('search', 'src/save.ts'), /断网复验/)
  assert.deepEqual(Object.keys(JSON.parse(read(index)).modules), ['editor'])
  assert.match(read(index), /tests\/editor.ts/)
  aw('index', 'set', 'editor', '--drop', '保存')
  assert.doesNotMatch(read(index), /#save/)
  assert.match(read(index), /editor.ts#edit/)
})
test('普通留档自动识别未暂存纯改名，入口与测试一起修正，重复留档幂等', (t) => {
  const { f, write, read, aw, commit, query } = example(t)
  write('src/test.ts', 'spec fixture\n')
  aw(
    'index',
    'set',
    'editor',
    'src/editor.ts',
    '--entry',
    '编辑',
    'src/editor.ts#edit',
    '--test',
    'src/test.ts',
  )
  commit()
  fs.renameSync(f('src/editor.ts'), f('src/编辑 器.ts'))
  fs.renameSync(f('src/test.ts'), f('src/验证.ts'))
  const log = () => aw('history', 'add', '编辑器迁移', '保持原逻辑', '已复核')
  log()
  const saved = read(index)
  assert.match(saved, /编辑 器.ts#edit/)
  assert.match(saved, /验证.ts/)
  assert.doesNotMatch(saved, /src\/editor.ts/)
  log()
  assert.equal(read(index), saved)
  assert.equal(fs.readdirSync(f('docs/workflow/archive')).length, 1)
  assert.match(query('search', '编辑 器.ts'), /编辑 器.ts#edit/)
})
test('已暂存和已提交的 Git 改名均可同步，保留同模块的人工说明和笔记', (t) => {
  const { f, setup, write, read, aw, commit, r } = example(t)
  setup()
  aw('notes', 'set', 'editor', '约束', '保留真机证据')
  const doc = JSON.parse(read(index))
  doc.modules.editor.description = '人工说明'
  write(index, '\uFEFF' + JSON.stringify(doc, null, 2).replace(/\n/g, '\r\n'))
  const old = read('docs/workflow/knowledge/editor.md')
  commit()
  git(r.root, 'mv', 'src/editor.ts', 'src/new.ts')
  commit()
  aw('index', 'sync')
  assert.match(read(index), /new.ts#edit/)
  assert.match(read(index), /人工说明/)
  assert.ok(fs.readFileSync(f(index), 'utf8').startsWith('\uFEFF'))
  assert.doesNotMatch(read(index), /(?<!\r)\n/)
  commit()
  git(r.root, 'mv', 'src/new.ts', 'src/other.ts')
  aw('index', 'sync')
  assert.match(read(index), /other.ts#edit/)
  assert.equal(read('docs/workflow/knowledge/editor.md'), old)
  assert.equal(fs.existsSync(f('docs/workflow/archive')), false)
})
test('删除、歧义和同名改写不自动绑定，保留旧索引并提示核对', (t) => {
  const { f, setup, read, aw, write, call, commit } = example(t)
  setup()
  commit()
  const original = read(index)
  fs.unlinkSync(f('src/editor.ts'))
  write('src/one.ts', 'test')
  write('src/two.ts', 'test')
  assert.match(call(['index', 'sync']).stderr, /索引待核对/)
  assert.equal(read(index), original)
  write('src/one.ts', 'rewrite')
  write('src/two.ts', 'different')
  aw('index', 'sync')
  assert.equal(read(index), original)
  assert.match(call(['index', 'affected']).stdout, /editor/)
  aw('index', 'set', 'editor', 'src/one.ts', '--entry', '编辑', 'src/one.ts#edit')
  assert.match(read(index), /one.ts#edit/)
})
test('模块拆合与停用保留历史，已停用模块不再作为现行入口', (t) => {
  const { setup, read, aw, query, write } = example(t)
  setup()
  aw('notes', 'set', 'editor', '真机', '旧机证据保留')
  aw('history', 'add', 'editor 修复', '保留原结果', '通过')
  write('src/pad.ts', 'new')
  aw('index', 'set', 'pad', 'src/pad.ts', '--entry', '编辑', 'src/pad.ts#edit')
  aw('index', 'retire', 'editor')
  const snapshot = read(index)
  aw('index', 'retire', 'editor')
  assert.equal(read(index), snapshot)
  assert.match(read('docs/workflow/knowledge/editor.md'), /旧机证据保留/)
  const result = query('search', '编辑')
  assert.match(result, /pad.ts#edit/)
  assert.doesNotMatch(result, /editor.ts#edit|旧机证据保留/)
  assert.match(query('history', 'editor'), /editor-修复/)
  assert.throws(() => aw('notes', 'set', 'editor', '真机', '新经验'), /停用/)
  aw('index', 'set', 'editor', 'src/editor.ts')
  assert.doesNotMatch(read(index), /已停用/)
})
test('按日期合并普通、Native 与 Classic，支持定制根、正文、路径、分页，排除在办变更', (t) => {
  const { write, query, read, f, aw } = example(t)
  const cfg =
    base.replace('artifact_root: docs', 'artifact_root: 资料') + 'classic:\n  artifact_layout: docs\n'
  write('.comet/config.yaml', cfg)
  const a = '资料/comet/archive/2026-01-03-login/brief.md'
  const b = 'docs/openspec/changes/archive/2026-01-02-login/proposal.md'
  write(a, '# 认证\n验证码原因 needle725')
  write(b, '# 登录改造\nneedle725')
  write('资料/comet/changes/2026-01-05-login/brief.md', '在办')
  write('docs/comet/archive/2026-01-06-login/brief.md', '旧根')
  write('docs/workflow/archive/2026-01-01-login.md', '正文 needle725')
  aw('index', 'set', 'login', 'src/editor.ts', '--entry', '登录', 'src/editor.ts#login', '--ref', a)
  const timeline = query('history', 'src/editor.ts')
  assert.match(timeline, /Native.*01-03[\s\S]*Classic.*01-02[\s\S]*普通.*01-01/)
  assert.doesNotMatch(timeline, /01-05|01-06/)
  assert.match(query('history', 'needle725', '--text'), /3 条/)
  for (let i = 10; i <= 16; i++) write('docs/workflow/archive/2026-01-' + i + '-login.md', '更多')
  assert.match(query('history', '登录', '--page', '2'), /10 条，第 2 页/)
  const result = query('search', '登录')
  assert.match(result, /Native/)
  assert.match(result, /普通/)
  assert.ok(Array.from(result.trim()).length <= 1000)
  assert.equal(read('.comet/config.yaml'), cfg)
  assert.equal(read(a), '# 认证\n验证码原因 needle725')
  assert.equal(fs.readdirSync(f('docs/workflow/archive')).length, 8)
})
test('未配置 Comet 时仍可直接追溯归档，异常配置和链接不可越界', (t) => {
  const { f, query, call, write } = example(t)
  write('openspec/changes/archive/2024-02-02-cart/proposal.md', '购物车')
  write('docs/comet/archive/2024-01-01-cart/brief.md', '旧订单')
  write('docs/workflow/archive/2024-01-03-cart.md', '普通说明')
  assert.match(query('history', 'cart'), /3 条/)
  write('.comet/config.yaml', base.replace('artifact_root: docs', 'artifact_root: ../outside'))
  assert.match(call(['history', 'cart']).stderr, /Comet 配置/)
  write('.comet/config.yaml', base)
  fs.mkdirSync(f('private'))
  write('private/brief.md', '不可输出的材料')
  fs.symlinkSync(
    f('private'),
    f('docs/comet/archive/2024-02-08-cart'),
    process.platform === 'win32' ? 'junction' : 'dir',
  )
  assert.doesNotMatch(query('search', 'cart'), /不可输出|02-08/)
  fs.unlinkSync(f('docs/comet/archive/2024-02-08-cart'))
})
test('新命令与旧命令走同一实现，保留 pstack 三个入口与未结查询', (t) => {
  const { query, call, setup, aw } = example(t)
  setup()
  aw('notes', '--set', 'editor', '兼容', '使用原内容')
  assert.equal(query('search', '编辑'), query('recall', '编辑'))
  assert.equal(query('status', '--pending', '--json'), query('status', '--active', '--json'))
  for (const k of ['reflect', 'correct', 'no-prose']) assert.equal(query(k), query('template', k))
  assert.equal(query('comet-guide', '--json'), query('guide', '--json'))
  for (const args of [
    ['index', 'set', '../../a', 'src'],
    ['index', 'set', 'a', 'src', '--entry', '写入', '../bad'],
    ['index', 'set', 'a', 'src', '--ref', '.git/config'],
    ['index', 'sync', 'extra'],
    ['history', '--page', '-1'],
    ['history', '--text'],
  ])
    call(args, {}, 1)
})
test('原生子会话、外部执行者无法通过标准写命令修改项目索引、记录或知识', (t) => {
  const { r, c, call, f } = example(t)
  for (const cmd of [
    'history add a b c',
    'index set editor src',
    'index retire editor',
    'index sync',
    'index connect-comet',
    'notes set editor key note src',
  ]) {
    const e = {
      hook_event_name: 'PreToolUse',
      agent_id: 'child',
      tool_name: 'exec_command',
      tool_input: { command: 'agent-workflow.cmd ' + cmd },
    }
    assert.match(JSON.stringify(hostHook(r, c, 'codex', e)), /不得递归派发/)
    call(cmd.split(' '), { AGENT_WORKFLOW_WORKER: 'w' }, 1)
  }
  assert.equal(fs.existsSync(f(index)), false)
})

test('可清除失效的测试与规格链接，不影响手写段落，冲突时保护原行', (t) => {
  const { setup, write, aw, read, f } = example(t)
  setup()
  write('spec.md', '原文')
  write('tests/module.ts', 'case')
  aw('index', 'set', 'editor', '--test', 'tests/module.ts', '--ref', 'spec.md')
  fs.unlinkSync(f('spec.md'))
  fs.unlinkSync(f('tests/module.ts'))
  const data = JSON.parse(read(index))
  data.modules.editor.description = '人工结论 保留'
  write(index, JSON.stringify(data))
  aw('index', 'set', 'editor', '--test', '-', '--ref', '-')
  const section = JSON.parse(read(index)).modules.editor
  assert.equal(section.tests, undefined)
  assert.equal(section.refs, undefined)
  assert.match(section.description, /人工结论/)
  section.custom = '手写原因'
  const edited = JSON.stringify({ version: 1, modules: { editor: section } })
  write(index, edited)
  assert.throws(() => aw('index', 'set', 'editor', '--drop', '编辑'), /格式无效/)
  assert.equal(read(index), edited)
})
test('索引影响查询限制输出，避免为每个模块加载整份笔记', (t) => {
  const { write, query } = example(t)
  write('docs/workflow/knowledge/a.md', '不应载入'.repeat(500))
  write(
    'docs/AI-NOTES.md',
    Array.from(
      { length: 80 },
      (_, i) =>
        '### module' + i + '\n- 代码：\x60src/editor.ts\x60\n- 笔记：\x60docs/workflow/knowledge/a.md\x60\n',
    ).join('\n'),
  )
  write('src/editor.ts', 'changed')
  const data = query('index', 'affected')
  assert.match(data, /module0/)
  assert.doesNotMatch(data, /不应载入/)
  assert.ok(Array.from(data).length <= 1000)
})

test('混合换行旧目录保留手写说明和原文，反复同步不重写', (t) => {
  const { write, read, aw, f } = example(t)
  const legacy = 'docs/AI-NOTES.md'
  const original = '# 团队索引\r\n### editor 编辑器\n- 代码：\x60src/editor.ts\x60\n提示：保留\n'
  write(legacy, original)
  aw('index', 'sync')
  assert.equal(fs.existsSync(f(legacy)), false)
  const data = JSON.parse(read(index))
  assert.equal(data.description, '# 团队索引')
  assert.equal(data.modules.editor.description, '提示：保留')
  aw('notes', 'set', 'editor', '约束', '只执行一次')
  const first = read(index)
  aw('notes', 'set', 'editor', '约束', '只执行一次')
  assert.equal(read(index), first)
  aw('index', 'retire', 'editor')
  assert.deepEqual(JSON.parse(read(index)).modules, {})
  aw('index', 'set', 'editor', 'src/editor.ts')
  assert.match(read(index), /docs\/workflow\/knowledge\/editor.md/)
})

test('跨提交演进后按删除前版本匹配改名，旧副本不接管现行入口', (t) => {
  const { setup, write, commit, r, f, aw, read } = example(t)
  setup()
  commit()
  write('src/editor.ts', 'export const next = true\n')
  commit()
  fs.renameSync(f('src/editor.ts'), f('src/active.ts'))
  write('src/legacy.ts', 'test')
  const before = read(index)
  aw('history', 'add', '移到新文件', '旧版只作对照', '通过')
  assert.match(read(index), /active\.ts#edit/)
  write(index, before)
  git(r.root, 'add', 'src')
  aw('index', 'sync')
  assert.match(read(index), /active\.ts#edit/)
  write(index, before)
  commit()
  aw('index', 'sync')
  assert.match(read(index), /active\.ts#edit/)
  write(index, before)
  write('src/active.ts', 'updated')
  write('src/legacy.ts', 'export const next = true\n')
  aw('index', 'sync')
  assert.equal(read(index), before)
})
test('身份唯一，修改显示名和位置时原键不变，索引不随操作次数增长', (t) => {
  const { aw, write, read, r } = example(t)
  const args = ['src/editor.ts', '--name', '账号', '--entry', 'login=登录', 'src/editor.ts#login']
  aw('index', 'set', 'auth', ...args)
  const bytes = read(index)
  for (let i = 0; i < 1000; i++) {
    const patch = changeIndex(r, 'auth', [
      '--entry',
      'login=' + (i % 2 ? '登录' : '登入'),
      'src/editor.ts#login',
    ])
    if (patch.before !== patch.after) write(index, patch.after)
  }
  assert.equal(read(index), bytes)
  const diff = changeIndex(r, 'auth', ['--entry', 'login=认证', 'src/editor.ts#signIn'])
  const updated = JSON.parse(diff.after)
  assert.deepEqual(Object.keys(updated.modules.auth.entries), ['login'])
  assert.deepEqual(updated.modules.auth.entries.login, { name: '认证', target: 'src/editor.ts#signIn' })
  assert.throws(() => aw('index', 'set', 'AUTH', 'src/editor.ts'), /同名/)
  assert.throws(() => aw('index', 'set', 'other', 'src/editor.ts', '--name', '账号'), /重复/)
  assert.throws(() => aw('index', 'set', 'auth', '--entry', 'second=登录', 'src/editor.ts#login'), /重复/)
  for (const key of ['"auth": {},', '"\\u0061uth": {},', '"__proto__": {},']) {
    const bad = bytes.replace('"auth":', key + '"auth":')
    write(index, bad)
    assert.throws(() => aw('index', 'sync'), /重复键/)
    assert.equal(read(index), bad)
  }
})
test('升级保留原件字节，遇重复、忽略和冲突停止，保留已有经验和历史', (t) => {
  const { write, read, r, aw, query, f } = example(t)
  const old = 'docs/AI-NOTES.md'
  const block =
    '### editor 编辑器\r\n- 代码：\x60src/editor.ts\x60\r\n- 笔记：\x60docs/ai-notes/editor.md\x60\r\n'
  const source = '\uFEFF# 模块索引\r\n' + block
  write('docs/ai-notes/editor.md', '# editor\n\n手写保留\n')
  write('docs/worklog/2026-01-01-editor.md', '历史')
  write(old, source + block)
  assert.throws(() => aw('index', 'sync'), /重复/)
  write(old, source)
  write('.gitignore', index + '\n')
  assert.throws(() => aw('index', 'sync'), /忽略/)
  write('.gitignore', '')
  write(index, '{}')
  assert.throws(() => aw('index', 'sync'), /冲突/)
  assert.equal(read(index), '{}')
  assert.equal(fs.readFileSync(f(old), 'utf8'), source)
  fs.unlinkSync(f(index))
  aw('index', 'sync')
  const backup = r.state + '/backups'
  assert.equal(
    fs.readFileSync(backup + '/' + fs.readdirSync(backup).find((n) => n.endsWith('.md.bak')), 'utf8'),
    source,
  )
  assert.match(query('history', 'editor'), /docs\/worklog\//)
  aw('notes', 'set', 'editor', '约束', '已验证条件')
  assert.match(read('docs/ai-notes/editor.md'), /已验证条件/)
  aw('notes', 'set', 'editor', '约束', '--drop')
  assert.equal(read('docs/ai-notes/editor.md'), '# editor\n\n手写保留\n')
  assert.ok(!fs.existsSync(f('docs/workflow/knowledge/editor.md')))
})
test('功能精确命中优于同模块和日期，时间线仍按时间，全文按需', (t) => {
  const { write, aw, query } = example(t)
  aw(
    'index',
    'set',
    'auth',
    'src/editor.ts',
    '--name',
    '账号',
    '--entry',
    'login=登录',
    'src/editor.ts#login',
    '--entry',
    'logout=退出登录',
    'src/editor.ts#logout',
  )
  write('docs/workflow/archive/2026-01-01-账号-登录故障.md', '# 登录\n\n修复凭证')
  for (let i = 1; i <= 6; i++) write('docs/workflow/archive/2026-02-0' + i + '-账号-退出登录.md', '清理会话')
  const result = query('search', '登录')
  assert.match(result, /登录故障/)
  assert.match(result, /修复凭证/)
  assert.doesNotMatch(result, /退出登录|清理会话/)
  assert.match(query('history', '账号'), /7 条/)
  assert.match(query('history', 'src/editor.ts'), /7 条/)
  assert.match(query('history', '清理会话', '--text'), /6 条/)
  assert.match(query('search', 'login'), /登录故障/)
})
test('新项目按需创建工作流目录，不将项目记录散落在 docs', (t) => {
  const { setup, aw, query, f } = example(t)
  setup()
  aw('notes', 'set', 'editor', '示例', '依据已复核')
  aw('history', 'add', '需求', '验证', '结果')
  query('backlog', 'add', '待复核')
  query('handoff', '接手')
  for (const p of [
    index,
    'docs/workflow/knowledge/editor.md',
    'docs/workflow/archive',
    'docs/workflow/handoff',
    'docs/workflow/backlog.md',
  ])
    assert.ok(fs.existsSync(f(p)), p)
  assert.deepEqual(fs.readdirSync(f('docs')), ['workflow'])
  assert.equal(fs.existsSync(f('workflow')), false)
})

test('归档目录英文名用主文档标题补充，正文需显式查询', (t) => {
  const { write, query } = example(t)
  write('docs/comet/archive/2026-01-01-opaque/brief.md', '# 账号 登录\n\n凭证失效')
  write('docs/workflow/archive/2026-03-01-登录界面.md', '样式')
  assert.match(query('search', '登录'), /Native.*opaque[\s\S]*普通.*登录界面/)
  assert.match(query('search', '凭证失效'), /未命中/)
  assert.match(query('history', '凭证失效', '--text'), /1 条/)
})

test('跨版本读取历史，既有笔记和待办在原处修订，新归档按新布局写入', (t) => {
  const { write, setup, query, read, aw, f } = example(t)
  setup()
  const mod = JSON.parse(read(index))
  const note = 'workflow/notes/editor.md'
  mod.modules.editor.note = note
  write(index, JSON.stringify(mod))
  write(note, '# editor\n\n手写内容\n')
  write('workflow/history/2026-01-01-旧需求.md', '历史内容')
  write('workflow/BACKLOG.md', '# 待办\n')
  aw('notes', 'set', 'editor', '约束', '旧知识修订')
  query('backlog', 'add', '保留原清单')
  assert.match(read(note), /手写内容[\s\S]*旧知识修订/)
  assert.match(read('workflow/BACKLOG.md'), /保留原清单/)
  assert.ok(!fs.existsSync(f('docs/workflow/backlog.md')))
  assert.ok(!fs.existsSync(f('docs/workflow/knowledge/editor.md')))
  aw('history', 'add', '新需求', '原因', '通过')
  assert.match(query('history'), /2 条/)
  assert.match(query('search', '旧需求'), /历史内容/)
  assert.equal(fs.readdirSync(f('docs/workflow/archive')).length, 1)
})

test('升级当天重复留档沿用旧路径，避免同一条历史出现两次', (t) => {
  const { f, aw, query } = example(t)
  const args = ['history', 'add', '登录', '同一次修复', '通过']
  aw(...args)
  const dir = 'docs/workflow/archive'
  const [record] = fs.readdirSync(f(dir))
  fs.mkdirSync(f('workflow/history'), { recursive: true })
  fs.renameSync(f(dir + '/' + record), f('workflow/history/' + record))
  aw(...args)
  assert.deepEqual(fs.readdirSync(f(dir)), [])
  assert.match(query('history'), /1 条/)
})

test('显式功能关联随名称、路径和符号变化保留，拒绝不存在的关联', (t) => {
  const { write, aw, query } = example(t)
  aw('index', 'set', 'editor', 'src/editor.ts', '--entry', 'save=保存', 'src/editor.ts#save')
  const record = () => aw('history', 'add', '@editor.save 旧格式兼容', '依据保留', '已复验')
  record()
  record()
  assert.throws(() => aw('history', 'add', '@editor.unknown 错误指向', '记录', '实测'), /未知功能/)
  write('src/writer.ts', 'export function write(){}')
  aw('index', 'set', 'editor', 'src/writer.ts', '--entry', 'save=写入', 'src/writer.ts#write')
  for (const name of ['写入', '@editor.save', 'src/writer.ts'])
    assert.match(query('search', name), /旧格式兼容/)
  assert.doesNotMatch(query('history', '@editor.other'), /旧格式兼容/)
  assert.equal(query('history', '@editor.save').match(/旧格式兼容/g)?.length, 1)
})
