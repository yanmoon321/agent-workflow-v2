import fs from 'node:fs'
import { body } from './docs.js'
import { file, git, type Repo } from './workspace.js'
import { index, indexEdit, modules, targets, remap, logDir, noteDir } from './module-index.js'

// Git can pair two identical additions arbitrarily. Accept a one-to-one blob match only.
// Keep rename discovery off the normal path until a registered file is actually missing.
function moves(r: Repo, base: string) {
  const diff = git(r.root, 'diff', '--raw', '-z', '--no-abbrev', '--no-renames', base, '--').split('\0')
  const removed = new Map<string, string[]>()
  const added = new Set<string>()
  function candidate(f: string) {
    if (!f || f === index || [logDir, noteDir, '.agent-workflow'].some((p) => f.startsWith(p + '/'))) return
    added.add(f)
  }
  for (let i = 0; i < diff.length - 1; i += 2) {
    const [mode, , oid, , status] = diff[i].split(' ')
    const name = diff[i + 1]
    if (status === 'D' && mode.startsWith(':100')) removed.set(oid, [...(removed.get(oid) ?? []), name])
    if (status === 'A') candidate(name)
  }
  if (!removed.size) return new Map<string, string>()
  for (const f of git(r.root, 'ls-files', '--others', '--exclude-standard', '-z').split('\0')) candidate(f)
  const candidates = [...added]
  const result = new Map<string, string>()
  if (!candidates.length || candidates.length > 128 || candidates.join(' ').length > 20000) return result
  let total = 0
  for (const f of candidates) {
    const stat = fs.statSync(file(r.root, f))
    total += stat.size
    if (!stat.isFile() || total > 16 * 1024 * 1024) return result
  }
  const hashes = git(r.root, 'hash-object', '--no-filters', '--', ...candidates).split(/\r?\n/)
  for (const [oid, from] of removed) {
    const i = hashes.indexOf(oid)
    if (from.length !== 1 || i < 0 || hashes.lastIndexOf(oid) !== i) continue
    const dest = candidates[i]
    if (fs.statSync(file(r.root, dest)).size && !/[\x60#\r\n]/.test(dest)) result.set(from[0], dest)
  }
  return result
}

export function syncIndex(r: Repo) {
  const before = body(r, index)
  const all = modules(before).filter((m) => !m.retired)
  const missing = new Set(all.flatMap(targets).filter((p) => !fs.existsSync(file(r.root, p))))
  if (!missing.size) return indexEdit(before, before)
  const last = git(r.root, 'log', '-1', '--format=%H', '--', index)
  const found = moves(r, last || 'HEAD')
  for (const key of found.keys()) if (!missing.has(key)) found.delete(key)
  let after = before
  for (const m of all) {
    if (targets(m).some((p) => found.has(p))) after = remap(after, m, found)
  }
  const pending = [...missing].filter((p) => !found.has(p))
  if (pending.length)
    console.warn('索引待核对，未推断迁移 ' + pending.slice(0, 4).join('、') + '。请用 index set 或 retire。')
  return indexEdit(before, after)
}
