import * as fs from 'node:fs'
import * as path from 'node:path'
import { file, asset, git, locked, templates, save, text, type Repo } from './workspace.js'
import { type Config } from './schema.js'

export const rule = text(path.join(templates, 'WORKFLOW.md'))
  .split('<!-- session -->')[1]
  .replace(/\r?\n/g, ' ')
  .trim()

export type Kind = 'guide' | 'handoff'
export const templateNames = [
  'TASK',
  'GUIDE',
  'HANDOFF',
  'NOTE',
  'DESIGN',
  'REVIEW',
  'RETRO',
  'REFLECT',
  'CORRECT',
  'NO-PROSE',
]
export function template(r: Repo, name: string) {
  const key = name?.toUpperCase()
  if (!templateNames.includes(key)) throw Error('请指定模板名称')
  return text(asset(r.root, 'templates/' + key + '.md'))
}
export function body(r: Repo, target: string) {
  const f = file(r.root, target)
  if (!fs.existsSync(f)) return ''
  if (!fs.statSync(f).isFile() || fs.statSync(f).size > 2_000_000)
    throw Error('文档必须为不超过 2 MB 的普通文件')
  return text(f)
}
function sections(s: string) {
  const map = new Map<string, string>()
  let key = '',
    fence = ''
  for (const line of s.split(/\r?\n/)) {
    const delim = line.match(/^ {0,3}(\x60{3,}|~{3,})/)?.[1]
    if (delim) {
      if (!fence) fence = delim
      else if (delim.startsWith(fence)) fence = ''
      continue
    }
    if (!fence && line.startsWith('## ')) {
      key = line.slice(3).trim()
      map.set(key, '')
    } else if (key) map.set(key, map.get(key) + line + '\n')
  }
  return map
}
export function validate(r: Repo, kind: Kind, target: string) {
  if (!['handoff', 'guide'].includes(kind)) throw Error('文档类型应为 handoff 或 guide')
  const required = sections(template(r, kind)),
    actual = sections(body(r, target))
  if (!required.size) throw Error('模板缺少二级标题')
  return [...required]
    .filter(([name, s]) => {
      const v = actual.get(name)?.trim()
      return !v || v === s.trim() || /^(?:<[^>\n]+>|TODO|TBD|待补充|\.{3})$/i.test(v)
    })
    .map(([name]) => name)
}
export function handoffPrompt(r: Repo, target: string) {
  const sectionsMap = sections(body(r, target))
  return sectionsMap.get('新会话提示词')?.trim() ?? ''
}
export function notes(r: Repo, c: Config, topic?: string) {
  const idx = body(r, 'docs/AI-NOTES.md')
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
          .map((x) => x.replace(/^\s*\S{1,2} /, ''))
      : null
  if (changed) topic = undefined
  const rows = idx.split(/^### /m).slice(1)
  let matched = false
  for (const row of rows) {
    const [heading, ...lines] = row.split(/\r?\n/)
    if (topic && heading.split(/\s+/)[0] !== topic) continue

    const fields = (label: string) =>
      lines
        .filter((l) => l.startsWith('- ' + label + '：'))
        .flatMap((l) => [...l.matchAll(/\x60([^\x60]+)\x60/g)].map((m) => m[1]))
    const [note] = fields('笔记'),
      sources = fields('代码'),
      tests = fields('测试')
    if (
      changed &&
      !changed.some((name) =>
        [...sources, ...tests, note].some(
          (p) => p && (name === p || name.startsWith(p.replace(/\/$/, '') + '/')),
        ),
      )
    )
      continue
    matched = true
    if (!note || !sources.length) throw Error(heading + ' 缺少笔记或代码路径')
    for (const item of [note, ...sources, ...tests])
      if (!fs.existsSync(file(r.root, item))) throw Error('找不到索引路径 ' + item)
    const data = body(r, note)
    if (Buffer.byteLength(data) > c.documents.noteBudgetKiB * 1024)
      throw Error(note + ' 超过笔记容量，请整理')
    const last = git(r.root, 'log', '-1', '--format=%H', '--', note)
    const stale =
      !last ||
      git(r.root, 'log', '-1', '--format=%H', last + '..HEAD', '--', ...sources) ||
      git(r.root, 'status', '--porcelain', '--', ...sources)
    console.log('### ' + row.trim(), stale ? '\n可能过期，请先核对源码。' : '')
    if (topic || changed) console.log(data)
  }
  if (!matched) {
    if (topic) throw Error('找不到模块 ' + topic)
    console.log(changed ? '没有匹配本次改动的模块。' : '请在 docs/AI-NOTES.md 登记模块。')
  }
}

export function backlog(r: Repo, [action, ...args]: string[]) {
  const dst = file(r.root, 'docs/BACKLOG.md')
  locked(r.state, () => {
    const old = fs.existsSync(dst) ? text(dst) : text(path.join(templates, 'BACKLOG.md'))
    if (!action || action === 'list') {
      console.log(old)
      return
    }
    if (action === 'add' && args.join(' ').trim() && !/[\r\n]/.test(args.join(' '))) {
      const id = Math.random().toString(36).slice(2, 10)
      save(dst, old.trimEnd() + '\n- [ ] ' + id + ' ' + args.join(' ') + '\n')
      console.log(id)
      return
    }
    if (action === 'close' && args.length === 1 && /^[a-z0-9]+$/.test(args[0])) {
      const next = old
        .split('\n')
        .map((l) => (l.startsWith('- [ ] ' + args[0] + ' ') ? l.replace('[ ]', '[x]') : l))
        .join('\n')
      if (next === old) throw Error('待办不存在或已关闭')
      save(dst, next)
      return
    }
    throw Error('backlog list | add <内容> | close <编号>')
  })
}
