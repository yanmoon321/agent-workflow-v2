import fs from 'node:fs'
import { workerId } from './actor.js'
import { body } from './docs.js'
import { connectLocal } from './comet.js'
import { outstanding } from './jobs.js'
import { file, git, hash, locked, save, type Repo } from './workspace.js'
import type { Config } from './schema.js'
import {
  index,
  logDir,
  noteDir,
  modules,
  lines,
  lookup,
  affected,
  checkPaths,
  targets,
  changeIndex,
  retireIndex,
  type Edit,
} from './module-index.js'
import { syncIndex } from './index-sync.js'
import { history, search } from './history.js'

function checkBudget(c: Config, name: string, data: string) {
  if (Buffer.byteLength(data) > c.documents.noteBudgetKiB * 1024) throw Error(name + ' 超过笔记容量，请整理')
}
export function notes(r: Repo, c: Config, topic?: string) {
  const changed = topic === '--changed'
  const all = modules(body(r, index))
  const selected = changed ? affected(r, all) : all.filter((m) => (topic ? m.id === topic : !m.retired))
  for (const entry of selected) {
    const { raw, heading, note, sources } = entry
    if (entry.retired) {
      console.log('### ' + raw.trim())
      continue
    }
    if (!sources.length) throw Error(heading + ' 缺少代码路径')
    const missing = targets(entry).filter((p) => !fs.existsSync(file(r.root, p)))
    if (!changed) checkPaths(r, targets(entry))
    if (!note || (changed && missing.length)) {
      console.log('### ' + raw.trim(), missing.length ? '\n索引待核对 ' + missing.join('、') : '')
      continue
    }
    checkPaths(r, [note])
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
  if (!selected.length) {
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
export function connectNotes(r: Repo) {
  publish(r, () => connectLocal(r, [logDir + '/**/*.md', noteDir + '/**/*.md']), '已接入本地 Comet。')
}

function publish(r: Repo, prepare: () => Edit[], empty = '没有自动迁移的路径。') {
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
  if (!edits.length) return console.log(empty)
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
  if (args.length !== 3) throw Error('history add "模块与主题" "路径、改动及原因" "实测与缺口"')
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
    const edits = [{ name, before, after: before || after }]
    try {
      const update = syncIndex(r)
      if (update.before !== update.after) edits.push(update)
    } catch {
      console.warn('索引未自动迁移，请核对后运行 index sync。')
    }
    return edits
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
  if (/[*\x60]/.test(key) || args.slice(3).some((s) => s.startsWith('--')))
    throw Error('请用简短条目键和完整代码路径')
  publish(r, () => {
    const original = body(r, index)
    const { existing, name } = lookup(original, id)
    if (existing?.note && existing.note !== name) throw Error('已有同名或自定义索引，请核对原文再合并')
    const before = body(r, name)
    if (existing?.note && !before) throw Error('已登记的笔记不存在或为空，请先核对')
    if (
      !existing?.note &&
      fs.existsSync(file(r.root, name)) &&
      before !== setLesson('# ' + id + '\n', key, lesson)
    )
      throw Error('请先核对未登记的同名笔记')
    const after = setLesson(before || '# ' + id + '\n', key, lesson)
    checkBudget(c, name, after)
    return [{ name, before, after }, changeIndex(r, id, args.slice(3), name, original)]
  })
}

export function recall(r: Repo, args: string[]) {
  const terms = args.filter((s) => s !== '--comet' && s !== '--deep')
  if (terms.length !== 1 || args.length > 2) throw Error('search [--comet] 路径或关键词')
  return search(r, field(terms[0], 160), args.length === 2)
}

function manageIndex(r: Repo, args: string[]) {
  const [op, id, ...rest] = args
  if (op === 'set' && id) return publish(r, () => [changeIndex(r, id, rest)])
  if (op === 'retire' && id && args.length === 2) return publish(r, () => [retireIndex(r, id)])
  if (args.length === 1) {
    if (op === 'sync')
      return publish(r, () => {
        const edit = syncIndex(r)
        return edit.before === edit.after ? [] : [edit]
      })
    if (op === 'connect-comet') return connectNotes(r)
    if (op === 'affected') {
      const hits = affected(r, modules(body(r, index)))
      const rows = hits.slice(0, 10).map((m) => {
        const missing = targets(m).filter((p) => !fs.existsSync(file(r.root, p)))
        return m.id + (missing.length ? ' 待核对 ' + missing[0] : '')
      })
      if (hits.length > 10) rows.push('还有 ' + (hits.length - 10) + ' 个模块，详见 ' + index)
      return console.log(
        Array.from(rows.join('\n') || '没有匹配本次改动的模块。')
          .slice(0, 1000)
          .join(''),
      )
    }
  }
  throw Error(
    'index set 模块 [完整代码路径...] [--entry 功能 文件#符号] [--test 测试路径] [--ref 文档] [--drop 功能] | retire 模块 | affected | sync | connect-comet',
  )
}

// Old spellings remain input adapters for installed project rules and scripts.
export function projectKnowledge(r: Repo, c: Config, action: string, args: string[]) {
  if (action === 'search' || action === 'recall') return recall(r, args)
  if (action === 'record') return recordWork(r, args)
  if (action === 'history') return args[0] === 'add' ? recordWork(r, args.slice(1)) : history(r, args)
  if (action === 'index') return manageIndex(r, args)
  if (args[0] === '--connect') return manageIndex(r, ['connect-comet', ...args.slice(1)])
  if (args[0] === '--set' || (args[0] === 'set' && args.length > 1)) return setNote(r, c, args.slice(1))
  if (args.length > 1) throw Error('notes [模块] | notes set 模块 键 经验 [代码路径...]')
  return notes(r, c, args[0])
}
