import fs from 'node:fs'
import path from 'node:path'
import { workerId } from './actor.js'
import { body } from './docs.js'
import { searchLocal, connectLocal } from './comet.js'
import { outstanding } from './jobs.js'
import { file, git, hash, locked, save, templates, text, type Repo } from './workspace.js'
import type { Config } from './schema.js'

const index = 'docs/AI-NOTES.md'
const logDir = 'docs/worklog'
const noteDir = 'docs/ai-notes'
const lines = (s: string) => (s.includes('\r\n') ? '\r\n' : '\n')
const limit = (s: string, n: number) => {
  const chars = Array.from(s)
  return chars.length <= n ? s : chars.slice(0, n - 1).join('') + '…'
}

// Use the same Markdown path index for legacy notes, maintenance and quick lookup.
function modules(source: string) {
  return source
    .split(/^### /m)
    .slice(1)
    .map((raw) => {
      const [heading, ...rest] = raw.split(/\r?\n/)
      const paths = (label: string) =>
        rest
          .filter((l) => l.startsWith('- ' + label + '：'))
          .flatMap((l) => Array.from(l.matchAll(/\x60([^\x60\n]+)\x60/g), (m) => m[1]))
      const [note] = paths('笔记')
      const sources = paths('代码')
      const tests = paths('测试')
      return { raw, heading, id: heading.split(/\s+/)[0], note, sources, tests }
    })
}
type Entry = ReturnType<typeof modules>[number]
function matches(entry: Entry, name: string) {
  return [...entry.sources, ...entry.tests, entry.note].some(
    (p) => p && (name === p || name.startsWith(p.replace(/\/$/, '') + '/')),
  )
}
function checkPaths(r: Repo, paths: string[]) {
  for (const p of paths) if (!fs.existsSync(file(r.root, p))) throw Error('找不到索引路径 ' + p)
}
function checkBudget(c: Config, name: string, data: string) {
  if (Buffer.byteLength(data) > c.documents.noteBudgetKiB * 1024) throw Error(name + ' 超过笔记容量，请整理')
}
export function notes(r: Repo, c: Config, topic?: string) {
  const changed =
    topic === '--changed'
      ? git(
          r.root,
          '-c',
          'core.quotePath=false',
          'status',
          '--porcelain',
          '-z',
          '--untracked-files=all',
          '--no-renames',
        )
          .split('\0')
          .filter(Boolean)
          .map((s) => s.slice(3))
      : null
  let found = false
  for (const entry of modules(body(r, index))) {
    const { raw, heading, id, note, sources, tests } = entry
    if (changed ? !changed.some((p) => matches(entry, p)) : topic && id !== topic) continue
    found = true
    if (!note || !sources.length) throw Error(heading + ' 缺少笔记或代码路径')
    checkPaths(r, [note, ...sources, ...tests])
    const data = body(r, note)
    checkBudget(c, note, data)
    const last = git(r.root, '--literal-pathspecs', 'log', '-1', '--format=%H', '--', note)
    const stale =
      !last ||
      git(r.root, '--literal-pathspecs', 'log', '-1', '--format=%H', last + '..HEAD', '--', ...sources) ||
      git(r.root, '--literal-pathspecs', 'status', '--porcelain', '--', ...sources)
    console.log('### ' + raw.trim(), stale ? '\n可能过期，请先核对源码。' : '')
    if (topic || changed) console.log(data)
  }
  if (!found) {
    if (topic && !changed) throw Error('找不到模块 ' + topic)
    console.log(changed ? '没有匹配本次改动的模块。' : '请在 docs/AI-NOTES.md 登记模块。')
  }
}

// No history search, model calls or automatic capture of prompts/diffs during writes.
function field(s: string | undefined, max: number) {
  const v = s?.trim()
  if (
    v &&
    /-----BEGIN [\w ]*PRIVATE KEY-----|\bBearer\s+[A-Za-z0-9._~-]{10,}|\b(?:api[_-]?key|password|access[_-]?token)\s*[:=]\s*["']?[^\s"']{8,}/i.test(
      v,
    )
  )
    throw Error('请移除私密字段，仅保留脱敏结论')
  if (
    !v ||
    !/[\p{L}\p{N}]/u.test(v) ||
    /[\u0000-\u001f\u007f]|<!--|-->|^(?:TODO|TBD|待补充)$/i.test(v) ||
    v.length > max
  )
    throw Error('请提供单行有效内容，每项最多 ' + max + ' 字符')
  return v
}
type Edit = { name: string; before: string; after: string }
export function connectNotes(r: Repo) {
  publish(r, () => connectLocal(r, [logDir + '/**/*.md', noteDir + '/**/*.md']))
}

function publish(r: Repo, prepare: () => Edit[]) {
  if (workerId()) throw Error('项目记录由主会话维护')
  const edits = locked(r.state, () => {
    if (outstanding(r)) throw Error('有运行或待复验任务，请收尾后再写项目记录')
    const plan = prepare()
    for (const { name, before, after } of plan) {
      if (before === after) continue
      const target = file(r.root, name)
      const actual = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : ''
      if (actual.replace(/^\uFEFF/, '') !== before) throw Error('文件已变化，请先复核 ' + name)
      save(target, actual.startsWith('\uFEFF') ? '\uFEFF' + after : after)
    }
    return plan.map((e) => e.name)
  })
  if (!edits.length) return console.log('已接入本地 Comet。')
  console.log(edits.join('\n'))
  try {
    if (
      git(
        r.root,
        '--literal-pathspecs',
        'ls-files',
        '--others',
        '--ignored',
        '--exclude-standard',
        '-z',
        '--',
        ...edits,
      )
    )
      console.warn('记录被 Git 忽略，重新克隆不会带回，请按项目隐私要求备份。')
  } catch {
    console.warn('记录已写入，未确认 Git 跟踪状态。')
  }
}

export function recordWork(r: Repo, args: string[], now = new Date()) {
  if (args.length !== 3) throw Error('record "模块与主题" "路径、改动及原因" "实测与缺口"')
  const title = field(args[0], 72),
    decision = field(args[1], 600),
    proof = field(args[2], 600)
  const stamp = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((n) => String(n).padStart(2, '0'))
    .join('-')
  const tag = title.replace(/[^\p{L}\p{N}._-]+/gu, '-')
  const after = '# ' + title + '\n\n' + stamp + '\n\n' + decision + '\n\n验证与边界　' + proof + '\n'
  const name = logDir + '/' + stamp + '-' + tag + '-' + hash(after).slice(0, 12) + '.md'
  publish(r, () => {
    const before = body(r, name)
    if (fs.existsSync(file(r.root, name)) && before.replace(/\r\n/g, '\n') !== after)
      throw Error('同名记录已修改，保留原文 ' + name)
    return [{ name, before, after: before || after }]
  })
}

function setLesson(source: string, key: string, content: string) {
  // Only replace this key's own, unchanged line. Preserve other keys and handwritten sections.
  const prefix = '- **' + key + '** '
  const rendered = prefix + content
  const sign = (s: string) => s + ' <!-- aw:' + hash(s).slice(0, 12) + ' -->'
  const rows = source.split('\n')
  const matches = rows.filter((row) => row.startsWith(prefix))
  if (!matches.length) {
    const nl = lines(source)
    return source + (source.endsWith('\n') ? '' : nl) + nl + sign(rendered) + nl
  }
  const old = matches[0].replace(/\r$/, '')
  if (matches.length !== 1 || old !== sign(old.split(' <!-- aw:')[0]))
    throw Error('经验条目重复或已手改，请核对原文再合并')
  rows[rows.indexOf(matches[0])] = sign(rendered) + (matches[0].endsWith('\r') ? '\r' : '')
  return rows.join('\n')
}

export function setNote(r: Repo, c: Config, args: string[]) {
  const id = field(args[0], 48),
    key = field(args[1], 64),
    lesson = field(args[2], 600)
  if (
    !/^[\p{L}\p{N}_-]+$/u.test(id) ||
    id.startsWith('-') ||
    /^(?:con|prn|aux|nul|com\d|lpt\d)$/i.test(id) ||
    /[*\x60]/.test(key)
  )
    throw Error('请用简短模块名和条目键')
  const name = noteDir + '/' + id + '.md'
  const paths = [
    ...new Set(
      args.slice(3).map((p) => {
        if (!p.trim() || /[\x60*?<>|:]/.test(p) || p.split(/[\\/]/).includes('..'))
          throw Error('请列出实际代码路径')
        return path.relative(r.root, file(r.root, p)).split(path.sep).join('/')
      }),
    ),
  ]
  publish(r, () => {
    const original = body(r, index)
    const entries = modules(original)
    const matching = entries.filter(
      (m) => m.id.toLowerCase() === id.toLowerCase() || m.note?.toLowerCase() === name.toLowerCase(),
    )
    const [existing] = matching
    if (matching.length > 1 || (existing && (existing.id !== id || existing.note !== name)))
      throw Error('已有同名或自定义索引，请核对原文再合并')
    const sources = paths.length ? paths : existing?.sources
    if (!sources?.length) throw Error('新模块需要代码路径')
    checkPaths(r, [...sources, ...(existing?.tests ?? [])])
    const before = body(r, name)
    if (existing && !before) throw Error('已登记的笔记不存在或为空，请先核对')
    if (!existing && fs.existsSync(file(r.root, name)) && before !== setLesson('# ' + id + '\n', key, lesson))
      throw Error('请先核对未登记的同名笔记')
    const after = setLesson(before || '# ' + id + '\n', key, lesson)
    checkBudget(c, name, after)
    const code = '- 代码：' + sources.map((p) => '\x60' + p + '\x60').join(' ')
    let next = original
    if (!existing) {
      const nl = lines(original)
      const base = original || text(path.join(templates, 'AI-NOTES.md'))
      next =
        base +
        (base.endsWith('\n') ? '' : nl) +
        nl +
        ['### ' + id, '- 笔记：\x60' + name + '\x60', code, ''].join(nl)
    } else if (paths.length && paths.join('\n') !== existing.sources.join('\n')) {
      const rows = existing.raw.match(/^- 代码：[^\r\n]*/gm)
      if (rows?.length !== 1 || !/^- 代码：(?:\s*\x60[^\x60]+\x60)+\s*$/.test(rows[0]))
        throw Error('请先核对自定义代码路径')
      const block = '### ' + existing.raw
      next = original.replace(block, () => block.replace(/^- 代码：[^\r\n]*/m, () => code))
    }
    if (Buffer.byteLength(next) > 2_000_000) throw Error('模块索引过大，请先整理')
    return [
      { name, before, after },
      { name: index, before: original, after: next },
    ]
  })
}

function compact(s: string, max: number) {
  return limit(
    s
      .replace(/ <!-- aw:[0-9a-f]{12} -->/g, '')
      .replace(/\s+/g, ' ')
      .trim(),
    max,
  )
}

// Keep this a navigation aid. Never read an arbitrary path supplied by the index.
function excerpt(r: Repo, name: string) {
  try {
    const target = file(r.root, name)
    if (!fs.statSync(target).isFile()) return '请核对路径'
    const fd = fs.openSync(target, 'r')
    try {
      const buf = Buffer.alloc(1024)
      const count = fs.readSync(fd, buf, 0, buf.length, 0)
      return compact(buf.toString('utf8', 0, count).replace(/^\uFEFF?# .*\r?\n/, ''), 144)
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    return '无法读取，请核对路径'
  }
}

// Match paths and titles first. Full-text search belongs to Comet.
export function recall(r: Repo, args: string[]) {
  const deep = args[0] === '--deep' || args[1] === '--deep'
  const terms = args.filter((s) => s !== '--deep')
  if (terms.length !== 1 || args.length !== (deep ? 2 : 1)) throw Error('recall [--deep] 路径或关键词')
  const query = field(terms[0], 160)
  if (deep) {
    const rows = searchLocal(r, query).map(
      ({ source, content }) => limit(source, 130) + '　' + compact(content, 180),
    )
    console.log(limit(rows.join('\n') || '未命中，请核对知识来源及本地文件。', 1000))
    return
  }
  const key = query.replaceAll('\\', '/').replace(/^\.\//, '')
  const norm = (s: string) => s.toLowerCase().replace(/[\s._-]/g, '')
  const part = norm(key)
  if (!part) throw Error('需要具体路径或关键词')
  const found = modules(body(r, index))
    .filter((m) => matches(m, key) || norm(m.heading).includes(part))
    .sort((a, b) => Number(matches(b, key)) - Number(matches(a, key)))
  const dir = file(r.root, logDir)
  const history = fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter((n) => /^\d{4}-\d\d-\d\d-.*\.md$/.test(n) && norm(n.slice(0, -3)).includes(part))
        .sort()
        .reverse()
    : []
  const rows = [
    ...found.slice(0, 2).map((m) => {
      const hint =
        m.note?.startsWith(noteDir + '/') && /^[\p{L}\p{N}._-]+\.md$/u.test(m.note.slice(noteDir.length + 1))
          ? '　' + excerpt(r, m.note)
          : ''
      return limit('模块（核对现状）' + m.heading + '　' + (m.note ?? '缺少笔记路径'), 120) + hint
    }),
    ...history.slice(0, 3).map((n, i) => {
      const name = logDir + '/' + n
      return limit(name, 115) + (i === 0 ? '　' + excerpt(r, name) : '')
    }),
  ]

  if (found.length + history.length > rows.length) rows.push('还有更多，请缩小范围。')
  console.log(limit(rows.join('\n') || '未命中。可换短词、查项目文档或用 --deep 查本地 Comet。', 1000))
}
