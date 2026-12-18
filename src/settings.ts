import { info } from './experience.js'
import fs from 'node:fs'
import path from 'node:path'
import {
  type Repo,
  type Provider,
  asset,
  config,
  resolveConfig,
  validateConfig,
  locked,
  json,
  parse,
  save,
  file,
  meta,
} from './core.js'
import { adapter, detected, validateAdapter } from './providers.js'

import { cometVersion, projectNative, setNative } from './comet.js'
const managed = [
  'language',
  'max_parallel_children',
  'max_verify_failures',
  'clarification_mode',
  'archive_confirmation',
] as const
async function nativeSettings(r: Repo, update?: { key: string; value?: string }) {
  const { path: file, exists, defaults, native } = projectNative(r.root)
  if (update) {
    const key = managed.find((k) => 'native.' + k === update.key)
    if (!key) throw Error('可修改 ' + managed.map((s) => 'native.' + s).join(', '))
    if (!exists && update.value === undefined) return
    const value =
      update.value === undefined
        ? defaults[key]
        : key.startsWith('max_')
          ? Number(update.value)
          : update.value
    return setNative(r.root, key, value)
  }
  return {
    version: cometVersion,
    file,
    configured: exists,
    native,
    editable: managed.map((k) => 'native.' + k),
  }
}
export async function settings(r: Repo, args: string[]) {
  const [op = 'show', key, value, ...rest] = args.filter((a) => a !== '--json')
  if (key?.startsWith('native.') && ['set', 'unset'].includes(op)) {
    if (process.env.AGENT_WORKFLOW_WORKER) throw Error('执行者不能修改配置')
    if (rest.length || (op === 'set') !== (value !== undefined))
      throw Error('config set native.配置项 值 或 config unset native.配置项')
    return nativeSettings(r, { key, value })
  }
  const shared = file(r.root, meta + '/config.json'),
    local = path.join(r.state, 'local.json')
  const load = () => (fs.existsSync(local) ? parse(local) : {})
  const pathFor = (role: string) => asset(r.root, 'roles/' + role + '.md')
  if (op !== 'show')
    locked(r.state, () => {
      if (process.env.AGENT_WORKFLOW_WORKER) throw Error('执行者不能修改配置')
      if (op === 'executor' && key && !value) {
        const spec = validateAdapter(parse(key))
        save(path.join(r.state, 'executor.json'), json(spec))
        return
      }
      if (
        op === 'role' &&
        /^[a-z][a-z0-9_-]*$/i.test(key) &&
        key !== 'constructor' &&
        value?.trim() &&
        rest.every((v) => v === '--readonly')
      ) {
        const team = parse(shared)
        team.roles[key] = {
          ...team.roles[key],
          description: value,
          ...(rest.length ? { readOnly: true } : {}),
        }
        validateConfig(r.root, team)
        save(shared, json(team))
        return
      }
      if (!key || rest.length || (op !== 'set' && op !== 'unset') || (op === 'set') !== (value !== undefined))
        throw Error(
          'config show [--json] | set <键> <值> | unset <键> | role <名称> <职责> [--readonly] | executor <本机 JSON>',
        )
      const next = load()
      if (op === 'unset') delete next[key]
      else {
        if (key === '__proto__') throw Error('无效设置')
        next[key] =
          /\.(?:limit|stallMinutes|rethinkAfter|maxFiles|maxCriteria|subagentContextTokens|timeoutMinutes|capacityRetries)$/.test(
            key,
          )
            ? Number(value)
            : value === 'null' && key.endsWith('.fallback')
              ? null
              : value
      }
      const c = resolveConfig(r, next)
      if (op === 'set') {
        const provider = (
          key.startsWith('roles.')
            ? (c.roles[key.split('.')[1]].primary ?? c.defaults.primary)
            : key.startsWith('providers.')
              ? key.split('.')[1]
              : c.defaults.primary
        ) as Provider
        const id = key.endsWith('.fallback') ? next[key] : provider
        if (id && /\.(?:primary|fallback|model|effort)$/.test(key) && !detected(r.state).includes(id))
          throw Error('本机没有可用的 ' + id)
        if (provider === 'generic' && /\.(model|effort)$/.test(key)) {
          const arg = key.endsWith('.model') ? 'modelArgs' : 'effortArgs'
          if (!adapter(r.state)[arg]?.some((x) => x.includes('{value}'))) throw Error('执行器未声明 ' + arg)
        }
      }
      save(local, json(next))
    })
  const c = config(r.root),
    overrides = load(),
    available = detected(r.state)
  const source = (k: string) => ({ file: Object.hasOwn(overrides, k) ? local : shared, key: k })
  const comet = await nativeSettings(r)
  const roles = Object.entries(c.roles).map(([name, role]) => {
    const p = role.primary ?? c.defaults.primary,
      provider = c.providers[p],
      prefix = 'roles.' + name + '.'
    const src = (k: 'model' | 'effort') => source((role[k] ? prefix : 'providers.' + p + '.') + k)
    return {
      name,
      description: role.description ?? '',
      instructions: fs.existsSync(pathFor(name)) ? pathFor(name) : null,
      readOnly: !!role.readOnly || ['review', 'final'].includes(name),
      provider: p,
      available: available.includes(p),
      fallback: role.fallback === undefined ? c.defaults.fallback : role.fallback,
      model: role.model || provider.model || null,
      effort: role.effort || provider.effort || null,
      source: {
        provider: source(role.primary ? prefix + 'primary' : 'defaults.primary'),
        fallback: source(role.fallback === undefined ? 'defaults.fallback' : prefix + 'fallback'),
        model: src('model'),
        effort: src('effort'),
      },
    }
  })
  const capabilities = available.map((provider) => {
    const spec = provider === 'generic' ? adapter(r.state) : null
    return {
      provider,
      readOnly: !spec || !!spec.readOnlyArgs,
      model: !spec || !!spec.modelArgs?.some((x) => x.includes('{value}')),
      effort: !spec || !!spec.effortArgs?.some((x) => x.includes('{value}')),
      modelAccess: 'unverified',
    }
  })
  if (args.includes('--json'))
    console.log(
      json({
        shared,
        local,
        available,
        overrides,
        roles,
        capabilities,
        guards: c.guards,
        comet,
        integrations: c.integrations,
        effectiveIntegrations: info(r, c),
        defaults: c.defaults,
        preferences: c.preferences,
        providers: c.providers,
      }),
    )
  else {
    console.table(
      roles.map(({ name, description, readOnly, provider, available, fallback, model, effort, source }) => ({
        角色: name,
        用途: description,
        只读: readOnly,
        执行器: provider,
        已检测: available,
        备用: fallback ?? '无',
        模型: model ?? '继承',
        档位: effort ?? '继承',
        模型来源: source.model.file === local ? '本机' : '项目',
      })),
    )
    console.log(
      'Comet',
      comet?.file,
      comet?.configured ? '项目配置' : '首次启用时生效',
      comet?.native,
      '可选检查',
      c.guards,
    )
    console.log(
      '联动',
      info(r, c),
      'agy 写入模式',
      c.providers.agy.mode,
      '\n团队',
      shared,
      '\n本机',
      local,
      '\n检测到可执行文件不代表模型已获授权，实际访问以运行结果为准。',
    )
  }
}
