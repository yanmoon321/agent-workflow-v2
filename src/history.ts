import fs from 'node:fs'
import { archives, searchLocal } from './comet.js'
import { body } from './docs.js'
import { index, logDir, noteDir, modules, matches, type Entry } from './module-index.js'
import { file, type Repo } from './workspace.js'

const limit = (s: string, n: number) => {
  const chars = Array.from(s)
  return chars.length <= n ? s : chars.slice(0, n - 1).join('') + '…'
}
const norm = (s: string) => s.toLowerCase().replace(/[\s._-]/g, '')
function compact(s: string, max: number) {
  return limit(
    s
      .replace(/ <!-- aw:[0-9a-f]{12} -->/g, '')
      .replace(/\s+/g, ' ')
      .trim(),
    max,
  )
}
function excerpt(r: Repo, name: string) {
  try {
    const f = file(r.root, name)
    if (!fs.statSync(f).isFile()) return ''
    const fd = fs.openSync(f, 'r')
    try {
      const buf = Buffer.alloc(1024)
      const count = fs.readSync(fd, buf, 0, buf.length, 0)
      return compact(
        buf
          .toString('utf8', 0, count)
          .replace(/\uFFFD$/, '')
          .replace(/^\uFEFF?# .*\r?\n/, ''),
        144,
      )
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    return '请核对原文'
  }
}

type Item = { date: string; kind: string; name: string; path: string; document: string }
function list(r: Repo, dir: string, kind: string, document: string) {
  const abs = file(r.root, dir)
  const rows: Item[] = []
  if (!fs.existsSync(abs)) return rows
  for (const d of fs.readdirSync(abs, { withFileTypes: true })) {
    if (document ? !d.isDirectory() : !d.isFile() || !d.name.endsWith('.md')) continue
    const date = /^(\d{4}-\d\d-\d\d)-/.exec(d.name)?.[1]
    if (!date || /[\x00-\x1f]/.test(d.name)) continue
    const path = dir + '/' + d.name
    rows.push({ date, kind, name: d.name, path, document: document ? path + '/' + document : path })
  }
  return rows
}
function timeline(r: Repo) {
  const items = list(r, logDir, '普通', '')
  try {
    for (const source of archives(r)) {
      try {
        items.push(...list(r, source.dir, source.kind, source.document))
      } catch {
        console.warn('无法读取 ' + source.kind + ' 归档，结果不完整。')
      }
    }
  } catch {
    console.warn('请核对 Comet 配置，已跳过官方归档。')
  }
  return items
}

function context(r: Repo, query: string) {
  const key = query.replaceAll('\\', '/').replace(/^\.\//, '')
  const part = norm(key)
  if (query && !part) throw Error('需要具体路径或关键词')
  const all = part ? modules(body(r, index)) : []
  const related = all.filter(
    (m) =>
      matches(m, key) ||
      norm(m.heading).includes(part) ||
      m.entries.some((e) => norm(e.name).includes(part) || norm(e.target).includes(part)),
  )
  const current = related
    .filter((m) => !m.retired)
    .sort((a, b) => Number(matches(b, key)) - Number(matches(a, key)))
  const names = [
    ...new Set([
      part,
      ...related
        .flatMap((m) => [m.id, ...m.entries.map((e) => e.name)])
        .map(norm)
        .filter((s) => s.length >= 2),
    ]),
  ]
  const refs = related.flatMap((m) => m.refs)
  return {
    part,
    current,
    select: (item: Item) => {
      const s = norm(item.name)
      return (
        names.some((x) => s.includes(x)) || refs.some((p) => p.startsWith(item.path + '/') || p === item.path)
      )
    },
  }
}
function ordered(rows: Item[]) {
  return rows.sort((a, b) => b.date.localeCompare(a.date) || b.path.localeCompare(a.path))
}

// Explicit literal scan of primary records only. No persistent cache or automatic full-text scan.
export function history(r: Repo, args: string[]) {
  let page = 1,
    scan = false,
    query = ''
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--page') page = Number(args[++i])
    else if (arg === '--text') scan = true
    else if (!query && !arg.startsWith('--')) query = arg
    else throw Error('history [主题] [--text] [--page 页码]')
  }
  if (!Number.isSafeInteger(page) || page < 1 || page > 1_000_000 || (scan && !query))
    throw Error('请核对主题和页码')
  const select = scan ? undefined : context(r, query).select
  let skipped = 0
  const hits = ordered(
    timeline(r).filter((item) => {
      if (select) return select(item)
      try {
        const content = body(r, item.document)
        if (!content) skipped++
        return content.toLowerCase().includes(query.toLowerCase())
      } catch {
        skipped++
        return false
      }
    }),
  )
  const rows = hits.slice((page - 1) * 5, page * 5).map((item) => limit(item.kind + ' ' + item.path, 185))
  if (skipped) console.warn('未读取 ' + skipped + ' 份主文档，请核对原文。')
  console.log(
    rows.join('\n') +
      (rows.length ? '\n' : '') +
      hits.length +
      ' 条，第 ' +
      page +
      ' 页' +
      (hits.length > page * 5 ? '，还有更多。' : ''),
  )
}

function describe(r: Repo, m: Entry, part: string) {
  const entry =
    m.entries.find((e) => norm(e.name).includes(part) || norm(e.target).includes(part)) ?? m.entries[0]
  const target = entry ? entry.name + ' ' + entry.target : m.sources[0]
  const hint =
    m.note?.startsWith(noteDir + '/') && /^[\p{L}\p{N}._-]+\.md$/u.test(m.note.slice(noteDir.length + 1))
      ? excerpt(r, m.note)
      : ''
  const paths = [target, m.refs[0], m.note].filter(Boolean).join(' ')
  return limit('模块（核对现状）' + m.heading + ' ' + paths, 187) + (hint ? ' ' + hint : '')
}
export function search(r: Repo, query: string, deep: boolean) {
  if (deep) {
    const rows = searchLocal(r, query).map(
      ({ source, content }) => limit(source, 130) + '　' + compact(content, 180),
    )
    console.log(limit(rows.join('\n') || '未命中，请核对知识来源及本地文件。', 1000))
    return
  }
  const { select, current, part } = context(r, query)
  const hits = ordered(timeline(r).filter(select))
  // Reserve a place for the other workflow even after a burst of ordinary work.
  const first = hits[0]
  const other = first && hits.find((x) => (x.kind === '普通') !== (first.kind === '普通'))
  const chosen = ordered([...new Set([first, other, ...hits.slice(0, 3)].filter((x) => !!x))].slice(0, 3))
  const rows = current.slice(0, 2).map((m) => describe(r, m, part))
  const more = hits.length > chosen.length || current.length > rows.length
  const paths = chosen.map((x) => limit(x.kind + ' ' + x.path, 125))
  const suffix = more ? '\n还有更多，请用 history 或缩小范围。' : ''
  const room = 994 - Array.from(paths.join('\n') + suffix).length
  const lines = rows.map((row) => limit(row, Math.floor(room / (rows.length + (first ? 0.5 : 0)))))
  lines.push(...paths)
  if (first) lines.push(excerpt(r, first.document))
  console.log(
    limit(
      lines.join('\n').trim() || '未命中。可用 history 词 --text 查主文档，或 search --comet 词。',
      1000 - Array.from(suffix).length,
    ) + suffix,
  )
}
