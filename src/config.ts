import fs from 'node:fs'
import path from 'node:path'
import type { Host } from './host-context.js'
import { readProject, readLocal, data, templateYaml, localTree } from './yaml-config.js'
import { builtin, firstDetected, providerNames, validName } from './providers.js'
import { file, meta, repo, type Repo } from './workspace.js'
import { checkEffective, type Config, type Route } from './schema.js'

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
export function config(root: string | Repo, nativeHost?: Host): Config {
  const r = typeof root === 'string' ? repo(root) : root
  return resolveConfig(r, readLocal(r), nativeHost)
}
export function resolveConfig(r: Repo, overrides: Record<string, unknown>, nativeHost?: Host) {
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
    id === 'auto' ? (defaultId ??= nativeHost ?? firstDetected(r.state, r.host) ?? 'auto') : id
  const sharedPrimary = current(c.defaults.platform)
  const original = Object.fromEntries(
    Object.entries(c.roles).map(([name, role]) => [name, role.platform ?? sharedPrimary]),
  )
  localTree(overrides)
  for (const [key, value] of Object.entries(overrides)) {
    if (key === 'integrations.context' || key === 'integrations.learning') continue // Ignore old local options.
    const parts = key.split('.')
    let parent = c as Record<string, unknown>
    for (const k of parts.slice(0, -1)) {
      if (!Object.hasOwn(parent, k)) throw Error('角色或配置项不存在 ' + k)
      parent = parent[k] as Record<string, unknown>
    }
    if (parts[0] === 'roles' && ['model', 'effort'].includes(parts[2]) && value && typeof value === 'object')
      continue
    parent[parts.at(-1)!] = value
  }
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
  checkEffective(c)
  for (const name of Object.keys(c.providers)) if (!validName(name)) throw Error('无效平台 ' + name)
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
  }
  for (const items of [pref.confirmTools, pref.crossReview, pref.independentReview, pref.excludeDelivery])
    if (items.some((item) => !item.trim())) throw Error('策略需要非空字符串列表')
  if (pref.confirmTools.some((t) => !/^[a-zA-Z0-9_-]+$/.test(t))) throw Error('确认工具应为准确工具名')
  for (const name of pref.excludeDelivery) file(root, name)
  for (const p of [...pref.crossReview, ...pref.independentReview])
    if (!Object.hasOwn(c.roles, p) || ['review', 'final'].includes(p)) throw Error('无效的复查角色 ' + p)
  for (const name of Object.keys(c.roles))
    if (name === 'constructor' || !/^[a-z][a-z0-9_-]*$/i.test(name)) throw Error('无效角色名称')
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
  return c
}
