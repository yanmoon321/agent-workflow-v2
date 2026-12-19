import { archived, modules, entries, folded, heading, matches, type Entry } from './catalog.js'
import { readCatalog } from './catalog-migration.js'
import type { Repo } from './workspace.js'

const norm = (s: string) => folded(s).replace(/[\s._-]/g, '')
const includes = (s: string, key: string) => !!key && s.includes(key)
type Candidate = { name: string; path: string }
type Feature = ReturnType<typeof entries>[number]

function identify(m: Entry, key: string, term: string) {
  const options = entries(m)
    .map((e) => {
      const path = e.target.split('#')[0]
      const labels = [e.key, e.name, e.target.split('#')[1] ?? ''].map(folded)
      const rank =
        labels.includes(folded(key)) || e.target === key
          ? 5
          : path === key
            ? 4
            : labels.some((s) => includes(norm(s), term)) || includes(norm(e.target), term)
              ? 2
              : 0
      return { e, rank }
    })
    .sort((a, b) => b.rank - a.rank)
  const direct = [m.id, m.name].some((n) => n && folded(n) === folded(key))
  const rank = Math.max(
    direct ? 6 : matches(m, key) ? 3 : includes(norm(heading(m)), term) ? 1 : 0,
    options[0]?.rank ?? 0,
  )
  // A file shared by two features does not identify either feature.
  const best = options[0]
  const feature = !direct && best?.rank && best.rank !== options[1]?.rank ? best.e : undefined
  return { m, rank, feature }
}

function keywords(s: string) {
  if (!/[\s\u3400-\u9fff]/u.test(s)) return []
  const seg = new Intl.Segmenter('zh', { granularity: 'word' })
  return [
    ...new Set(
      [...seg.segment(s)].filter((x) => x.isWordLike && x.segment.length >= 2).map((x) => folded(x.segment)),
    ),
  ].slice(0, 8)
}

export function context(r: Repo, query: string, historical = false) {
  const key = query.replaceAll('\\', '/').replace(/^\.\//, '')
  const term = norm(key)
  if (query && !term) throw Error('需要具体路径或关键词')
  const all = term ? modules(readCatalog(r).catalog) : []
  const current = all
    .map((m) => identify(m, key, term))
    .filter((v) => v.rank)
    .sort((a, b) => b.rank - a.rank)
  const relevant = historical
    ? [
        ...current,
        ...archived(r)
          .map((m) => identify(m, key, term))
          .filter((v) => v.rank),
      ]
    : current
  const own = new Set<string>(),
    siblings = new Set<string>(),
    refs = new Set<string>(),
    related = new Set<string>()
  for (const { m, feature } of relevant) {
    for (const f of entries(m)) {
      const set = feature ? (feature.key === f.key ? own : siblings) : related
      for (const s of [f.key, f.name]) if (norm(s).length >= 2) set.add(norm(s))
    }
    for (const p of m.refs ?? []) refs.add(p)
    for (const s of [m.id, m.name]) if (s && norm(s).length >= 2) related.add(norm(s))
  }
  for (const k of own) siblings.delete(k)
  const parts = keywords(key),
    keyText = folded(key)
  const peers = [...siblings],
    aliases = [...own],
    links = [...refs],
    moduleTerms = [...related]
  function score(item: Candidate) {
    if (!term) return 1
    const title = item.name.replace(/^\d{4}-\d\d-\d\d-/, '').replace(/(?:-[a-f0-9]{12})?\.md$/, '')
    const s = norm(title)
    const words = title.split(/[-_\s]/).map(folded)
    const token = words.includes(keyText)
    const peer = peers.some((t) => s.includes(t))
    const target = aliases.some(
      (t) => s.includes(t) && !peers.some((other) => other.includes(t) && s.includes(other)),
    )
    const exact = folded(title) === keyText
    const phrase = includes(s, term)
    if (exact) return 90
    if (peer && !target && !token) return 0
    if (target || phrase) return (target ? 60 : 50) + (phrase ? 5 : 0) + (token ? 10 : 0)
    if (links.some((p) => p === item.path || p.startsWith(item.path + '/'))) return 40
    const count = parts.filter((t) => s.includes(t)).length
    if (count >= 2) return 20 + count
    if (moduleTerms.some((t) => s.includes(t))) return 10
    return 0
  }
  return { current, score }
}

export type MatchedModule = { m: Entry; feature: Feature | undefined }
