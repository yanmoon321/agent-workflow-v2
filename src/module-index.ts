import fs from 'node:fs'
import path from 'node:path'
import { body } from './docs.js'
import { file, git, templates, text, type Repo } from './workspace.js'

export const index = 'docs/AI-NOTES.md'
export const logDir = 'docs/worklog'
export const noteDir = 'docs/ai-notes'
export const lines = (s: string) => (s.includes('\r\n') ? '\r\n' : '\n')
export type Edit = { name: string; before: string; after: string }
const quote = (s: string) => '\x60' + s + '\x60'
function moduleId(id: string) {
  if (
    !/^[\p{L}\p{N}_-]{1,48}$/u.test(id ?? '') ||
    id.startsWith('-') ||
    /^(?:con|prn|aux|nul|com\d|lpt\d)$/i.test(id)
  )
    throw Error('请用简短模块名')
  return id
}
const fields = (row: string) => Array.from(row.matchAll(/\x60([^\x60\n]+)\x60/g), (m) => m[1])
export function modules(source: string) {
  return source
    .split(/^### /m)
    .slice(1)
    .map((raw) => {
      const [heading, ...rows] = raw.split(/\r?\n/)
      const paths = (label: string) =>
        rows.filter((row) => row.startsWith('- ' + label + '：')).flatMap(fields)
      const entries = rows
        .filter((row) => row.startsWith('- 入口：'))
        .map((row) => {
          const [name = '', target = ''] = fields(row)
          return { name, target, row }
        })
      return {
        raw,
        heading,
        id: heading.split(/\s+/)[0],
        note: paths('笔记')[0],
        sources: paths('代码'),
        tests: paths('测试'),
        refs: paths('依据'),
        entries,
        retired: rows.includes('- 状态：已停用'),
      }
    })
}
export type Entry = ReturnType<typeof modules>[number]
export function validateEntries(m: Entry) {
  for (const { name, target } of m.entries) {
    const f = target.split('#')[0]
    if (!name || !f || !m.sources.some((p) => f === p || f.startsWith(p.replace(/\/$/, '') + '/')))
      throw Error('入口不属于模块代码范围 ' + name)
  }
}
export const targets = (m: Entry) => [
  ...m.sources,
  ...m.tests,
  ...m.entries.map((e) => e.target.split('#')[0]),
  ...m.refs,
]
export function matches(m: Entry, name: string) {
  return [...targets(m), m.note].some((p) => p && (name === p || name.startsWith(p.replace(/\/$/, '') + '/')))
}
export function affected(r: Repo, entries: Entry[]) {
  const changed = git(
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
  return entries.filter((m) => !m.retired && changed.some((p) => matches(m, p)))
}
export function checkPaths(r: Repo, paths: string[]) {
  for (const p of paths) if (!fs.existsSync(file(r.root, p))) throw Error('找不到索引路径 ' + p)
}
function relative(r: Repo, p: string) {
  if (!p?.trim() || /[\x60*?<>|:\x00-\x1f]/.test(p) || p.split(/[\\/]/).includes('..'))
    throw Error('请列出实际代码路径')
  return path.relative(r.root, file(r.root, p)).split(path.sep).join('/')
}
export function lookup(before: string, id: string) {
  moduleId(id)
  const name = noteDir + '/' + id + '.md'
  const list = modules(before).filter(
    (m) => m.id.toLowerCase() === id.toLowerCase() || m.note?.toLowerCase() === name.toLowerCase(),
  )
  const [existing] = list
  if (list.length > 1 || (existing && existing.id !== id))
    throw Error('已有同名或自定义索引，请核对原文再合并')
  return { existing, name }
}

type Change = {
  sources: string[]
  tests?: string[]
  refs?: string[]
  entries: Map<string, string>
  note?: string
}
function parseChange(r: Repo, args: string[]): Change {
  const change: Change = { sources: [], entries: new Map() }
  while (args.length) {
    const p = args.shift()!
    if (p === '--test' || p === '--ref') {
      const key = p === '--test' ? 'tests' : 'refs'
      const value = args.shift()
      if (value === '-') {
        if (change[key]) throw Error('不能同时清除并设置路径')
        change[key] = []
        continue
      }
      if (change[key]?.length === 0) throw Error('不能同时清除并设置路径')
      const f = relative(r, value ?? '')
      if (p === '--ref' && !/\.md$/i.test(f)) throw Error('依据应指向项目 Markdown 文档')
      ;(change[key] ??= []).push(f)
    } else if (p === '--entry' || p === '--drop') {
      const name = args.shift() ?? ''
      if (!/^[\p{L}\p{N}_. -]{1,64}$/u.test(name) || !name.trim() || change.entries.has(name))
        throw Error('需要唯一功能名')
      if (p === '--drop') {
        change.entries.set(name, '')
        continue
      }
      const target = args.shift() ?? ''
      const [src, anchor] = target.split('#')
      if ((anchor !== undefined && !/^[\p{L}\p{N}_.$:-]+$/u.test(anchor)) || target.split('#').length > 2)
        throw Error('入口用 文件 或 文件#符号')
      const f = relative(r, src)
      if (!fs.statSync(file(r.root, f)).isFile()) throw Error('入口需要文件')
      change.entries.set(name, f + (anchor ? '#' + anchor : ''))
    } else if (p.startsWith('--')) throw Error('未知索引参数 ' + p)
    else change.sources.push(relative(r, p))
  }
  return change
}

// Edit recognized lines only. Handwritten sections, headings and unrelated paths survive.
function render(original: string, id: string, existing: Entry | undefined, change: Change) {
  const base = original || text(path.join(templates, 'AI-NOTES.md'))
  // Use the section's line ending. Other sections may come from a different OS.
  const nl = lines(existing?.raw ?? base)
  if (existing && nl === '\r\n' && /(?<!\r)\n/.test(existing.raw))
    throw Error('同一模块内换行不一致，请核对原文')
  const rows = (existing?.raw ?? id + nl).split(nl)
  if (rows.some((row) => /^[ \t]*(?:\x60{3}|~{3})/.test(row))) throw Error('模块含代码块，请核对原文')
  const append = (row: string) => {
    let at = rows.length
    while (at > 1 && !rows[at - 1].trim()) at--
    rows.splice(at, 0, row)
  }
  const replace = (label: string, values?: string[]) => {
    if (!values) return
    const prefix = '- ' + label + '：'
    const found = rows.filter((s) => s.startsWith(prefix))
    const next = prefix + [...new Set(values)].map(quote).join(' ')
    if (!found.length) {
      if (values.length) append(next)
      return
    }
    if (found.length !== 1 || !/^(?:\s*\x60[^\x60]+\x60)+\s*$/.test(found[0].slice(prefix.length)))
      throw Error('请先核对自定义' + label + '路径')
    rows.splice(rows.indexOf(found[0]), 1, ...(values.length ? [next] : []))
  }
  if (existing?.retired) rows.splice(rows.indexOf('- 状态：已停用'), 1)
  if (change.note && !existing?.note) replace('笔记', [change.note])
  if (change.sources.length) replace('代码', change.sources)
  replace('测试', change.tests)
  replace('依据', change.refs)
  for (const [name, target] of change.entries) {
    const matching = (existing?.entries ?? []).filter((e) => e.name === name)
    const [old] = matching
    if (matching.length > 1 || (old && old.row !== '- 入口：' + quote(name) + ' ' + quote(old.target)))
      throw Error('请核对自定义入口 ' + name)
    const next = '- 入口：' + quote(name) + ' ' + quote(target)
    if (old) rows.splice(rows.indexOf(old.row), 1, ...(target ? [next] : []))
    else if (target) append(next)
  }
  const block = '### ' + rows.join(nl)
  return existing
    ? replaceBlock(original, existing, block)
    : base + (base.endsWith('\n') ? '' : nl) + nl + block
}
export function replaceBlock(original: string, m: Entry, block: string) {
  const old = '### ' + m.raw
  const pos = original.indexOf(old)
  if (pos < 0 || (pos && original[pos - 1] !== '\n') || original.indexOf(old, pos + 1) !== -1)
    throw Error('请核对重复模块 ' + m.id)
  return original.slice(0, pos) + block + original.slice(pos + old.length)
}
export function indexEdit(before: string, after: string): Edit {
  if (Buffer.byteLength(after) > 2_000_000) throw Error('模块索引过大，请先整理')
  return { name: index, before, after }
}
export function changeIndex(r: Repo, id: string, args: string[], note?: string, before = body(r, index)) {
  const { existing } = lookup(before, id)
  if (note && existing?.retired) throw Error('模块已停用，请先核对入口')
  if (!note && !args.length) throw Error('请提供模块路径或入口')
  const patch = parseChange(r, [...args])
  patch.note = note
  if (existing?.retired && !patch.sources.length) throw Error('恢复停用模块需提供完整路径')
  if (!existing?.sources.length && !patch.sources.length) throw Error('新模块需要代码路径')
  const after = render(before, id, existing, patch)
  const m = lookup(after, id).existing!
  checkPaths(r, targets(m))
  validateEntries(m)
  return indexEdit(before, after)
}
export function remap(original: string, m: Entry, found: Map<string, string>) {
  const mapped = (paths: string[]) =>
    paths.some((p) => found.has(p)) ? paths.map((p) => found.get(p) ?? p) : undefined
  const entries = new Map<string, string>()
  for (const { name, target } of m.entries) {
    const p = target.split('#')[0]
    const next = found.get(p)
    if (next) entries.set(name, next + target.slice(p.length))
  }
  const after = render(original, m.id, m, {
    sources: mapped(m.sources) ?? [],
    tests: mapped(m.tests),
    refs: mapped(m.refs),
    entries,
  })
  validateEntries(lookup(after, m.id).existing!)
  return after
}
export function retireIndex(r: Repo, id: string) {
  const before = body(r, index)
  const { existing: m } = lookup(before, id)
  if (!m) throw Error('找不到模块 ' + id)
  if (m.retired) return indexEdit(before, before)
  const next = '### ' + m.raw.replace(/^([^\r\n]*)/, (s) => s + lines(m.raw) + '- 状态：已停用')
  return indexEdit(before, replaceBlock(before, m, next))
}
