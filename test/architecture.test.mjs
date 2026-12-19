import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

const root = path.resolve(import.meta.dirname, '../src')
const leaf = new Set(['roles', 'verification', 'size', 'brief', 'schema'])
const foundation = new Set(['actor', 'workspace', 'providers', 'host-context', 'runtime', 'schema'])
const hooks = new Set(['session', 'native', 'write-intent', 'authority', 'document-session', 'approval'])
const external = new Set(['dispatch', 'invocation', 'execution', 'lifecycle', 'monitor', 'attempt'])
const configuration = new Set(['yaml-config', 'config', 'config-view', 'settings', 'setup'])
const projectDocs = new Set([
  'knowledge',
  'history',
  'module-index',
  'index-sync',
  'catalog',
  'catalog-migration',
  'relevance',
])
const allowed = (from, to) => {
  // No knowledge lookup in startup, dispatch or hooks. The CLI loads one command boundary on demand.
  if (
    projectDocs.has(to) &&
    !projectDocs.has(from) &&
    !(from === 'cli' && to === 'knowledge') &&
    !(from === 'install' && to === 'catalog-migration')
  )
    return false
  if (projectDocs.has(from) && (external.has(to) || hooks.has(to) || configuration.has(to))) return false
  if (to === 'cli' || (to === 'host-cli' && from !== 'cli')) return false
  if (from === 'cli') return ['workspace', 'docs', 'comet', 'config', 'knowledge', 'host-cli'].includes(to)
  if (foundation.has(from)) return foundation.has(to)
  if (leaf.has(from)) return to === 'schema' || to === 'jobs' || (from === 'size' && to === 'brief')
  if ((hooks.has(from) && external.has(to)) || (external.has(from) && hooks.has(to))) return false
  if (from === 'jobs' && !foundation.has(to)) return false
  if (configuration.has(from) && (hooks.has(to) || external.has(to))) return false
  return true
}

function graphOf(files) {
  const graph = new Map()
  const issues = []
  for (const [name, text] of files) {
    const src = ts.createSourceFile(name + '.ts', text, ts.ScriptTarget.Latest, true)
    const edges = new Map()
    graph.set(name, edges)
    function edge(spec, typeOnly = false) {
      if (!spec || !ts.isStringLiteralLike(spec)) {
        issues.push(name + ' has an unresolved module path')
        return
      }
      if (spec.text.startsWith('@rpamis/comet') && (name !== 'comet' || spec.text !== '@rpamis/comet/bin/comet.js'))
        issues.push(name + ' bypasses the official Comet CLI')
      if (!spec.text.startsWith('.')) {
        if (leaf.has(name) && spec.text !== 'zod' && !(name === 'brief' && spec.text === 'marked'))
          issues.push(name + ' depends on ' + spec.text)
        return
      }
      const to = path.posix
        .normalize(path.posix.join(path.posix.dirname(name), spec.text))
        .replace(/\.(?:ts|js)$/, '')
      if (!files.has(to)) issues.push(name + ' has no target ' + to)
      if (!allowed(name, to)) issues.push(name + ' -> ' + to)
      if (leaf.has(name) && !typeOnly) issues.push(name + ' imports runtime code from ' + to)
      edges.set(to, (edges.get(to) ?? true) && typeOnly)
    }
    function visit(n) {
      if (ts.isImportDeclaration(n)) {
        const c = n.importClause
        const b = c?.namedBindings
        edge(
          n.moduleSpecifier,
          !!c?.isTypeOnly ||
            !!(
              !c?.name &&
              b &&
              ts.isNamedImports(b) &&
              b.elements.length &&
              b.elements.every((e) => e.isTypeOnly)
            ),
        )
      }
      if (ts.isImportTypeNode(n) && ts.isLiteralTypeNode(n.argument)) edge(n.argument.literal, true)
      if (ts.isExportDeclaration(n)) {
        if (n.moduleSpecifier) edge(n.moduleSpecifier, n.isTypeOnly)
        if (!n.isTypeOnly) issues.push(name + ' uses a forwarding export')
      }
      if (
        ts.isCallExpression(n) &&
        (n.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(n.expression) && n.expression.text === 'require'))
      )
        edge(n.arguments[0])
      if (ts.isCallExpression(n) && n.expression.getText(src) === 'import.meta.resolve') edge(n.arguments[0])
      if (
        name !== 'actor' &&
        (ts.isIdentifier(n) || ts.isStringLiteralLike(n)) &&
        n.text === 'AGENT_WORKFLOW_WORKER'
      )
        issues.push(name + ' bypasses worker identity')
      if (leaf.has(name) && ts.isIdentifier(n) && ['console', 'process', 'fetch'].includes(n.text))
        issues.push(name + ' reads ambient state ' + n.text)
      ts.forEachChild(n, visit)
    }
    visit(src)
  }
  const done = new Set()
  function walk(name, trail) {
    if (done.has(name)) return
    if (trail.includes(name)) {
      issues.push('cycle ' + [...trail.slice(trail.indexOf(name)), name].join(' -> '))
      return
    }
    for (const next of graph.get(name)?.keys() ?? []) walk(next, [...trail, name])
    done.add(name)
  }
  for (const name of graph.keys()) walk(name, [])
  return { graph, issues }
}

test('生产源码依赖无环，领域规则、存储和执行边界单向', () => {
  const files = new Map(
    fs
      .readdirSync(root, { recursive: true })
      .filter((f) => f.endsWith('.ts'))
      .sort()
      .map((f) => [f.replaceAll('\\', '/').slice(0, -3), fs.readFileSync(path.join(root, f), 'utf8')]),
  )
  const { graph, issues } = graphOf(files)
  assert.deepEqual(issues, [])
  const edges = [...graph.values()].flatMap((m) => [...m.values()])
  console.log(
    'Architecture',
    graph.size,
    'modules',
    edges.filter((t) => !t).length,
    'runtime edges',
    edges.filter(Boolean).length,
    'type edges',
  )
  if (process.env.AW_PRINT_GRAPH === '1')
    for (const [from, targets] of graph)
      console.log(
        '| ' +
          from +
          ' | ' +
          [...targets]
            .filter(([, t]) => !t)
            .map(([n]) => n)
            .sort()
            .join(', ') +
          ' | ' +
          [...targets]
            .filter(([, t]) => t)
            .map(([n]) => n)
            .sort()
            .join(', ') +
          ' |',
      )
})

test('架构检查会拒绝静态和动态回边、跨层转发、环境变量旁路与纯规则 I/O', () => {
  const { issues } = graphOf(
    new Map([
      ['session', "import type { Job } from './dispatch.js'; import('./knowledge.js')"],
      ['knowledge', "import './monitor.js'"],
      ['monitor', "import '@rpamis/comet/applications'"],
      ['dispatch', "export { f } from './session.js'"],
      ['jobs', "import('./session.js'); process.env['AGENT_WORKFLOW_WORKER']"],
      ['roles', "import fs from 'node:fs'"],
    ]),
  )
  assert.ok(issues.some((x) => x.startsWith('cycle ')))
  for (const problem of [
    'dispatch -> session',
    'monitor bypasses the official Comet CLI',
    'session -> dispatch',
    'session -> knowledge',
    'knowledge -> monitor',
    'jobs -> session',
    'jobs bypasses worker identity',
    'roles depends on node:fs',
    'dispatch uses a forwarding export',
  ])
    assert.ok(issues.includes(problem), problem)
})
