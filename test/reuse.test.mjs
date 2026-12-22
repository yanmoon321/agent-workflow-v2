import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import * as fc from 'fast-check'
import { fixture } from './knowledge-fixture.mjs'
import { checkTask } from '../dist/policy.js'
import { parseBrief } from '../dist/brief.js'
import { decode, encode } from '../dist/catalog.js'
import { capture } from '../dist/runtime.js'
import { git, save, text } from '../dist/workspace.js'
import { put, readJob, record, report, reportExcerpt } from '../dist/jobs.js'
import { transition } from '../dist/lifecycle.js'
import { command } from '../dist/invocation.js'

test('退回两次只补同一任务的前次线索，不把轮数、平台重试或只读复查当成复发', (t) => {
  const { r, c } = fixture(t)
  const job = { role: 'build', task: 'bug.md', provider: 'codex', root: r.root }
  const first = { ...job, id: randomUUID(), status: 'superseded', rounds: 1, reason: '旧假设' + '🐟'.repeat(300) }
  const previous = { ...job, id: randomUUID(), status: 'superseded', previous: first.id, rounds: 2 }
  put(r, first)
  put(r, previous)
  const prompt = (args = {}) =>
    command(r, c, { ...job, previous: previous.id, reason: '当前原因', rounds: 2, ...args }, 'out', () => ['node']).at(-1)
  const p = prompt()
  assert.match(p, /旧假设.*…\n返工原因 当前原因/)
  assert.ok(p.isWellFormed())
  assert.match(p, /同一检查.*证伪.*独立事故.*correct/)
  assert.match(p, /自测失败.*\[FAILED\].*必验项受阻.*\[BLOCKED\]/)
  assert.doesNotMatch(prompt({ rounds: 1, attempts: 8 }), /旧假设/)
  assert.doesNotMatch(prompt({ readOnly: true }), /旧假设|correct|证伪/)
  assert.doesNotMatch(prompt({ previous: randomUUID() }), /旧假设/)
  for (const change of [{ task: 'other.md' }, { root: 'other' }, { role: 'other' }, { rounds: 2 }]) {
    put(r, { ...first, ...change })
    assert.doesNotMatch(prompt(), /旧假设/)
  }
})

test('自动收取限制长报告，优先展示风险，显式 wait 仍可读完整原文', (t) => {
  const { r, call } = fixture(t)
  const short = 'a'.repeat(4096)
  assert.equal(reportExcerpt(short), short)
  const raw = '开头' + '🐟'.repeat(1200) + '\n' + 'A1: pass\n'.repeat(500) + '\n未通过：导出缺列\n' +
    '原始载荷' + 'y'.repeat(2000) + '结尾'
  const out = reportExcerpt(raw)
  assert.ok(out.length < 4096 && out.isWellFormed())
  assert.match(out, /节选[\s\S]*开头[\s\S]*未通过：导出缺列[\s\S]*结尾/)
  assert.doesNotMatch(out, /原始载荷/)
  const id = randomUUID()
  put(r, { id, root: r.root, status: 'review' })
  save(report(r, id), raw)
  assert.ok(call(['wait', id]).stdout.includes(raw))
  assert.equal(text(report(r, id)), raw)
})

test('任务书中的示例不参与范围、验收、拆分和外部引用判断', () => {
  const real = '## 范围\n- `src/real.ts`\n负责路径：`src/real.ts`\nA1: 实测\n'
  const fields = '负责路径：`example.ts`\nA2: 示例\n引用：demo.md\n拆分：示例\n'
  fc.assert(
    fc.property(
      fc.constantFrom('```', '~~~', '````'),
      fc.constantFrom('\n', '\r\n'),
      fc.nat(3),
      (f, n, k) => {
        const fence = ' '.repeat(k) + f
        const example = fence + 'md\n' + fields + fence + '\n'
        const b = parseBrief((example + real).replaceAll('\n', n))
        assert.deepEqual(b.owns, ['src/real.ts'])
        assert.deepEqual([...b.files], b.owns)
        assert.deepEqual(b.ids, ['A1'])
        assert.deepEqual([...b.mentions], b.ids)
        assert.deepEqual(b.links, [])
        assert.equal(b.decision, undefined)
        assert.equal(parseBrief(example).exampleOwns, true)
      },
    ),
    { seed: 240401, numRuns: 60 },
  )
})

test('模块索引往返稳定，拒绝转义后的重复键、注释和尾逗号', () => {
  fc.assert(
    fc.property(fc.uniqueArray(fc.nat(999), { minLength: 1, maxLength: 10 }), fc.boolean(), (keys, crlf) => {
      const modules = Object.fromEntries(keys.map((k) => ['app' + k, { sources: ['src/' + k + '.ts'] }]))
      const data = { version: 1, modules }
      const s = encode(data, crlf ? '\r\n' : '')
      assert.deepEqual(decode(s), data)
      assert.equal(encode(decode(s), s), s)
      const key = 'app' + keys[0]
      assert.throws(
        () => decode(s.replace('"' + key + '"', '"\\u0061pp' + keys[0] + '":{}, "' + key + '"')),
        /重复键/,
      )
    }),
    { seed: 240402, numRuns: 300 },
  )
  for (const bad of ['{"version":1,"modules":{},}', '{"version":1,/*注释*/"modules":{}}'])
    assert.throws(() => decode(bad))
})

test('状态序列中不得无报告确认、越过终态或丢失退回轮数', (t) => {
  const { r, c } = fixture(t)
  const edges = {
    review: { reject: 'rejected', close: 'closed' },
    done: { reject: 'rejected', close: 'closed' },
    rejected: { close: 'closed' },
    failed: { close: 'closed' },
    cancelled: { close: 'closed' },
  }
  fc.assert(
    fc.property(
      fc.constantFrom(...Object.keys(edges), 'accepted', 'closed', 'superseded'),
      fc.array(fc.constantFrom('reject', 'close', 'done'), { minLength: 1, maxLength: 6 }),
      (initial, actions) => {
        const id = randomUUID()
        put(r, { id, root: r.root, status: initial, role: 'build', rounds: 0 })
        let state = initial,
          rounds = 0
        for (const action of actions) {
          const next = edges[state]?.[action]
          const step = () => transition(r, c, action, id, ['复核'])
          if (next) {
            step()
            state = next
            if (action === 'reject') rounds++
          } else assert.throws(step)
          const observed = readJob(record(r, id))
          assert.equal(observed.status, state)
          assert.equal(observed.rounds, rounds)
        }
      },
    ),
    { seed: 240403, numRuns: 60 },
  )
})

test('长返工保留开头、中段证据、结尾及完整退回原因，原报告保持不变', (t) => {
  const { r, c } = fixture(t)
  assert.throws(() => checkTask(r, c, 'A1: 用例\n~~~md\nOwns: demo.ts\n~~~'), /示例外/)
  const previous = randomUUID(),
    file = report(r, previous)
  const prompt = () =>
    command(
      r,
      c,
      { role: 'build', task: 'next.md', provider: 'codex', root: r.root, previous, reason: '完整退回原因' },
      'out',
      () => ['node'],
    ).at(-1)
  save(file, '首轮短报告')
  assert.match(prompt(), /首轮短报告/)
  assert.doesNotMatch(prompt(), /节选/)
  const data = '开头X' + '🧪'.repeat(4000) + '\n风险：检查编号312\nA43: 超时\n' + 'x'.repeat(5000) + '末尾'
  save(file, data)
  const out = prompt()
  for (const word of ['开头', '末尾', '检查编号312', 'A43', '节选', '完整退回原因', 'next.md', previous])
    assert.ok(out.includes(word))
  assert.ok(out.length < 4600 && out.isWellFormed())
  assert.equal(text(file), data)
})

test('一次采集区分无关改动、交付范围和上级配置，暂存跨范围改名也可复验', (t) => {
  const { r, write } = fixture(t)
  const target = 'packages/ui/src/editor.ts'
  const snap = (phase) => capture(r, [target], phase)
  write(target, 'one')
  const first = snap()
  write('unrelated.txt', 'noise')
  const second = snap()
  assert.equal(second.delivery, first.delivery)
  assert.notEqual(second.full, first.full)
  assert.notEqual(second.outside, first.outside)
  write(target, 'two')
  const third = snap()
  assert.notEqual(third.delivery, second.delivery)
  assert.equal(third.outside, second.outside)
  write('packages/ui/package.json', '{}')
  const shared = snap()
  assert.notEqual(shared.delivery, third.delivery)
  git(r.root, 'add', target, 'packages/ui/package.json')
  git(r.root, 'mv', 'src/editor.ts', 'packages/ui/src/original.ts')
  const staged = snap()
  assert.equal(staged.delivery, snap('review').delivery)
  assert.equal(staged.outside, snap('before').outside)
  assert.equal(staged.full, capture(r).full)
})
