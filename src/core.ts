import type { Host } from './hosts.js'
import { readProject, readLocal, data, templateYaml } from './yaml-config.js'
import { builtin, firstDetected, providerNames, validName } from './providers.js'
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'

export const cli = fileURLToPath(new URL('./cli.js', import.meta.url))
export const templates = fileURLToPath(new URL('../templates/', import.meta.url))
export const meta = '.agent-workflow'
export const runtimeDir = meta + '/runtime'
export function git(dir: string, ...args: string[]) {
  const result = execFileSync('git', ['-C', dir, ...args], {
    windowsHide: true,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  return args.includes('-z') ? result : result.trim()
}
export function repo(cwd = process.cwd()) {
  const [top, common] = git(
    cwd,
    'rev-parse',
    '--path-format=absolute',
    '--show-toplevel',
    '--git-common-dir',
  ).split(/\r?\n/)
  const root = fs.realpathSync(top),
    shared = fs.realpathSync(common)
  let home = root
  if (path.relative(shared, path.join(root, '.git')) !== '') {
    // A linked checkout shares the primary checkout's runtime. Never put it in a bare Git directory.
    const first = git(root, 'worktree', 'list', '--porcelain', '-z')
      .split('\0', 1)[0]
      .slice('worktree '.length)
    if (path.relative(shared, first) !== '') home = fs.realpathSync(first)
  }
  return { root, shared, state: file(home, runtimeDir) }
}
export type Repo = ReturnType<typeof repo> & { host?: Host }
export function file(root: string, name: string) {
  if (!name || path.isAbsolute(name) || /[\r\n\0]/.test(name)) throw Error('需要项目相对路径')
  const dst = path.resolve(root, name),
    rel = path.relative(root, dst)
  if (
    !rel ||
    path.isAbsolute(rel) ||
    rel.split(path.sep).some((x) => x === '..' || x.toLowerCase() === '.git')
  )
    throw Error('路径越界 ' + name)
  let base = root
  for (const el of rel.split(path.sep)) {
    base = path.join(base, el)
    if (fs.lstatSync(base, { throwIfNoEntry: false })?.isSymbolicLink()) throw Error('跳过符号链接 ' + name)
  }
  return dst
}
export const text = (f: string) => fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')
export const json = (obj: unknown) => JSON.stringify(obj, null, 2) + '\n'
export const hash = (s: string) => createHash('sha256').update(s).digest('hex')
export function save(f: string, s: string, mode = 0o600) {
  fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 })
  const tmp = f + '.' + randomUUID()
  fs.writeFileSync(tmp, s, { mode, flag: 'wx' })
  try {
    // Windows can briefly deny replacing a job record while a status reader has it open.
    // Retry only the rename so neither the worker nor the write is repeated.
    for (let wait = 10; ; wait *= 2) {
      try {
        fs.renameSync(tmp, f)
        break
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (process.platform !== 'win32' || wait > 160 || !['EPERM', 'EBUSY', 'EACCES'].includes(code ?? ''))
          throw error
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait)
      }
    }
  } finally {
    fs.rmSync(tmp, { force: true })
  }
}
export function parse(f: string) {
  return /\.ya?ml$/i.test(f) ? data(f) : JSON.parse(text(f))
}
export function asset(root: string, name: string) {
  const local = file(root, meta + '/' + name)
  return fs.existsSync(local) ? local : file(templates, name.replace(/^templates\//, ''))
}
export type Provider = string
export type Route = {
  description?: string
  platform?: Provider | null
  fallback?: Provider | null
  readOnly?: boolean
  model?: string
  effort?: string
}
export const roleReadOnly = (name: string, role: Route) =>
  Boolean(role.readOnly || name === 'review' || name === 'final')
export const roleDefaults = { platform: null, fallback: '', model: '', effort: '' } as const

// An empty role fallback inherits the project setting. Explicit null opts out, as in older configs.
export function roleFallback(defaults: Config['defaults'], role: Route) {
  const inherited = role.fallback === undefined || role.fallback === ''
  const selected = inherited ? defaults.fallback : role.fallback
  return {
    inherited,
    provider: selected === (role.platform ?? defaults.platform) ? null : (selected ?? null),
  }
}
export const stages = ['pre-commit', 'pre-merge-commit', 'post-merge', 'pre-push'] as const
export type Stage = (typeof stages)[number]
export type Config = {
  version: number
  providers: Record<Provider, { limit?: number; mode?: 'inherit' | 'auto' | 'accept-edits' }>
  defaults: {
    platform: Provider
    fallback: Provider | null
    capacityRetries: number
    timeoutMinutes: number | null
  }
  roles: Record<string, Route>
  guards: {
    maxFiles?: number
    maxCriteria?: number
    subagentContextTokens?: number | null
    requireModel: boolean
  }
  documents: { handoff: string; handoffDir?: string; guide: string; noteBudgetKiB: number }
  preferences: {
    autoReview: boolean
    coordinator: string
    nativeModel: string
    handoffReminder: boolean
    base: string
    checkUpstream: boolean
    strictEvidence: boolean
    crossReview: string[]
    independentReview: string[]
    rethinkAfter: number | null
    stallMinutes: number | null
    confirmTools: string[]
    excludeDelivery: string[]
  }
  checks: Partial<Record<Stage, string[][]>>
}
export function config(root: string | Repo): Config {
  const r = typeof root === 'string' ? repo(root) : root
  return resolveConfig(r, readLocal(r))
}
export function resolveConfig(r: Repo, overrides: Record<string, unknown>) {
  const c = readProject(r)
  for (const name of providerNames(r.state)) c.providers[name] ??= {}
  // Only the local user can change tool execution modes.
  c.providers.agy.mode = 'inherit'
  const dir = file(r.root, meta + '/roles')
  if (fs.existsSync(dir))
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isFile() && /^[a-z][a-z0-9_-]*\.md$/i.test(entry.name)) {
        const name = entry.name.slice(0, -3)
        if (!Object.hasOwn(c.roles, name)) c.roles[name] = {}
      }
    }
  let defaultId: string | undefined
  const current = (id: string) =>
    id === 'auto' ? (defaultId ??= firstDetected(r.state, r.host) ?? 'auto') : id
  const sharedPrimary = current(c.defaults.platform)
  const original = Object.fromEntries(
    Object.entries(c.roles).map(([name, role]) => [name, role.platform ?? sharedPrimary]),
  )
  for (const [key, value] of Object.entries(overrides)) {
    if (key === 'integrations.context' || key === 'integrations.learning') continue // Ignore old local options.
    if (
      !/^(?:guards\.(?:maxFiles|maxCriteria|subagentContextTokens)|providers\.agy\.mode|defaults\.(?:platform|fallback|timeoutMinutes|capacityRetries)|preferences\.(?:stallMinutes|rethinkAfter)|providers\.[a-z][a-z0-9_-]*\.limit|roles\.[a-zA-Z][a-zA-Z0-9_-]*\.(?:platform|fallback|model|effort))$/.test(
        key,
      )
    )
      throw Error('无效的本机设置 ' + key)
    const parts = key.split('.')
    let parent: any = c
    for (const k of parts.slice(0, -1)) {
      if (!Object.hasOwn(parent, k)) throw Error('角色或配置项不存在 ' + k)
      parent = parent[k]
    }
    if (parts[0] === 'roles' && ['model', 'effort'].includes(parts[2]) && value && typeof value === 'object')
      continue
    parent[parts.at(-1)!] = value
  }
  if (!['inherit', 'auto', 'accept-edits'].includes(c.providers.agy.mode!))
    throw Error('agy 的本机写入模式可选 inherit、auto、accept-edits')
  c.defaults.platform = current(c.defaults.platform)
  for (const [name, role] of Object.entries(c.roles)) {
    // A role's model and effort belong to the CLI they were configured for.
    const id = role.platform ?? c.defaults.platform
    for (const key of ['model', 'effort'] as const) {
      const local = overrides['roles.' + name + '.' + key]
      if (id !== original[name] && typeof local !== 'string') delete role[key]
      if (
        local &&
        typeof local === 'object' &&
        'platform' in local &&
        local.platform === id &&
        'value' in local
      )
        role[key] = local.value as string
    }
  }
  return validateConfig(r.root, c)
}
export function validateConfig(root: string, c: Config) {
  c.preferences = { ...data(templateYaml()).preferences, ...c.preferences }
  const pref = c.preferences
  const num = (v: number, min = 1) => Number.isSafeInteger(v) && v >= min
  if (
    c.version !== 1 ||
    (c.defaults.timeoutMinutes !== null &&
      (!num(c.defaults.timeoutMinutes) || c.defaults.timeoutMinutes > 1440)) ||
    !num(c.defaults.capacityRetries, 0) ||
    c.defaults.capacityRetries > 10 ||
    !num(c.documents.noteBudgetKiB)
  )
    throw Error('配置版本或限制值无效')
  for (const name of Object.keys(c.providers)) if (!validName(name)) throw Error('无效平台 ' + name)
  for (const p of Object.values(c.providers))
    if (p.limit != null && !num(p.limit)) throw Error('可选并发上限必须是正整数')
  for (const n of [c.guards.maxCriteria, c.guards.maxFiles, c.guards.subagentContextTokens])
    if (n != null && !num(n)) throw Error('启用的任务规模和上下文阈值需要正整数')
  for (const role of [c.defaults, ...Object.values(c.roles)]) {
    for (const p of [role.platform, role !== c.defaults && role.fallback === '' ? undefined : role.fallback])
      if (
        p != null &&
        !builtin(p) &&
        p !== 'generic' &&
        !Object.hasOwn(c.providers, p) &&
        !(String(p) === 'auto' && role === c.defaults && p === c.defaults.platform)
      )
        throw Error('未知平台 ' + p)
    if (!role || typeof role !== 'object' || Array.isArray(role)) throw Error('角色配置无效')
    if ('readOnly' in role && typeof role.readOnly !== 'boolean') throw Error('readOnly 需要布尔值')
  }
  for (const p of [pref.rethinkAfter, pref.stallMinutes])
    if (p !== null && !num(p)) throw Error('提醒阈值应为正整数或 null')
  for (const p of [pref.confirmTools, pref.crossReview, pref.independentReview, pref.excludeDelivery])
    if (!Array.isArray(p) || !p.every((x) => typeof x === 'string' && x.trim()))
      throw Error('策略需要非空字符串列表')
  if (
    ![pref.coordinator, pref.nativeModel, pref.base].every((x) => typeof x === 'string') ||
    ![
      pref.autoReview,
      pref.handoffReminder,
      pref.checkUpstream,
      pref.strictEvidence,
      c.guards.requireModel,
    ].every((x) => typeof x === 'boolean')
  )
    throw Error('策略字段类型错误')
  if (pref.confirmTools.some((t) => !/^[a-zA-Z0-9_-]+$/.test(t))) throw Error('确认工具应为准确工具名')
  for (const name of pref.excludeDelivery) file(root, name)
  for (const p of [...pref.crossReview, ...pref.independentReview])
    if (!Object.hasOwn(c.roles, p) || ['review', 'final'].includes(p)) throw Error('无效的复查角色 ' + p)
  for (const name of Object.keys(c.roles))
    if (name === 'constructor' || !/^[a-z][a-z0-9_-]*$/i.test(name)) throw Error('无效角色名称')
  for (const item of Object.values(c.roles))
    for (const v of [item.model, item.effort])
      if (v != null && (typeof v !== 'string' || v.startsWith('-') || /[\n\r]/.test(v)))
        throw Error('模型或档位无效')
  if (!c.defaults.platform || !Object.keys(c.roles).length) throw Error('请先运行 init 选择主平台')
  if (c.documents.handoffDir !== undefined) file(root, c.documents.handoffDir)
  for (const name of c.documents.handoff === 'auto'
    ? [c.documents.guide]
    : [c.documents.handoff, c.documents.guide]) {
    file(root, name)
    if (!name.endsWith('.md')) throw Error('说明和交接文件须为 .md')
  }
  if (path.relative(file(root, c.documents.handoff), file(root, c.documents.guide)) === '')
    throw Error('说明和交接路径应独立')
  for (const [stage, list] of Object.entries(c.checks)) {
    if (
      !stages.includes(stage as Stage) ||
      !Array.isArray(list) ||
      list.some((a) => !Array.isArray(a) || !a.length || a.some((v) => typeof v !== 'string'))
    )
      throw Error('检查命令必须是参数数组')
  }
  return c
}
export function locked<T>(state: string, fn: () => T) {
  fs.mkdirSync(state, { recursive: true, mode: 0o700 })
  const lock = path.join(state, 'dispatch.lock')
  const end = Date.now() + 10000
  while (true) {
    try {
      fs.mkdirSync(lock)
      break
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      if (Date.now() >= end) throw Error('等待派发锁超时。请确认没有派发器运行后检查 ' + lock)
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50)
    }
  }
  try {
    return fn()
  } finally {
    fs.rmdirSync(lock)
  }
}

export function checkSize(task: string, c: Config) {
  if (!c.guards.maxCriteria && !c.guards.maxFiles) return
  const criteria = new Set(
    [...task.matchAll(/^\s*(?:[-*]\s*(?:\[[ xX]\]\s*)?)?(A\d+)(?!\d)/gim)].map((m) => m[1].toUpperCase()),
  )
  const files = new Set<string>()
  let scope = !/^##+\s+(范围|修改|要做|Scope|Files)/im.test(task)
  for (const line of task.split(/\r?\n/)) {
    if (/^##+\s/.test(line)) scope = /^##+\s+(范围|修改|要做|Scope|Files)/i.test(line)
    if (scope && /^\s*(?:[-*]|\d+[.)])\s+/.test(line))
      for (const m of line.matchAll(/\x60([^\x60\n]+)\x60/g)) files.add(m[1])
  }
  if (
    (criteria.size >= (c.guards.maxCriteria ?? Infinity) || files.size >= (c.guards.maxFiles ?? Infinity)) &&
    !/^(?:拆分|不可拆分|Split|Indivisible)[：:][ \t]*\S/im.test(task)
  )
    throw Error('任务过大，请拆分或单独写一行「不可拆分：具体理由」。')
}
