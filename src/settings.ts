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
import {
  builtin,
  capabilities as describe,
  detected,
  registered,
  validName,
  validateAdapter,
} from './providers.js'

import { discover } from './models.js'
export async function settings(r: Repo, args: string[]) {
  const [op = 'show', key, value, ...rest] = args.filter((a) => a !== '--json')
  if (op === 'show' && ((key && key !== '--models') || rest.length))
    throw Error('config show [--json] [--models [ID]]')
  const shared = file(r.root, meta + '/config.json'),
    local = path.join(r.state, 'local.json')
  const load = () => (fs.existsSync(local) ? parse(local) : {})
  const pathFor = (role: string) => asset(r.root, 'roles/' + role + '.md')
  if (op !== 'show')
    locked(r.state, () => {
      if (process.env.AGENT_WORKFLOW_WORKER) throw Error('执行者不能修改配置')
      if (op === 'executor' && key && !rest.length) {
        const id = value ? key : 'generic'
        if (!validName(id) || builtin(id)) throw Error('自定义名称无效或与内置通道冲突 ' + id)
        const spec = validateAdapter(parse(value ?? key))
        if (id === 'generic') save(path.join(r.state, 'executor.json'), json(spec))
        else save(path.join(r.state, 'executors.json'), json({ ...registered(r.state), [id]: spec }))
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
          'config show [--json] | set <键> <值> | unset <键> | role <名称> <职责> [--readonly] | executor [名称] <本机 JSON>',
        )
      const next = load()
      const previous = key.endsWith('.primary') ? resolveConfig(r, next) : undefined
      if (op === 'unset') delete next[key]
      else {
        if (key === '__proto__' || key.startsWith('integrations.')) throw Error('无效设置')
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
      if (previous) {
        for (const [name, route] of Object.entries(c.roles)) {
          if (
            (route.primary ?? c.defaults.primary) ===
            (previous.roles[name].primary ?? previous.defaults.primary)
          )
            continue
          // Migrate old, unscoped values without losing the user's preference.
          for (const field of ['model', 'effort']) {
            const k = 'roles.' + name + '.' + field
            if (typeof next[k] === 'string')
              next[k] = {
                provider: previous.roles[name].primary ?? previous.defaults.primary,
                value: next[k],
              }
          }
        }
      }
      if (op === 'set') {
        const provider = (
          key.startsWith('roles.')
            ? (c.roles[key.split('.')[1]].primary ?? c.defaults.primary)
            : key.startsWith('providers.')
              ? key.split('.')[1]
              : c.defaults.primary
        ) as Provider
        const id = key.endsWith('.fallback') ? next[key] : provider
        if (
          id &&
          !(key === 'defaults.primary' && value === 'auto') &&
          /\.(?:primary|fallback|model|effort)$/.test(key) &&
          !detected(r.state).includes(id)
        )
          throw Error('本机没有可用的 ' + id)
        if (/\.(model|effort)$/.test(key)) {
          const arg = key.endsWith('.model') ? 'modelArgs' : 'effortArgs'
          if (!describe(provider, r.state)[arg === 'modelArgs' ? 'model' : 'effort'])
            throw Error('执行器未声明 ' + arg)
          if (key.startsWith('roles.')) next[key] = { provider, value }
        }
      }
      save(local, json(next))
    })
  const c = config(r.root),
    overrides = load(),
    available = detected(r.state)
  const queryModels = op === 'show' && key === '--models'
  if (queryModels && value && !available.includes(value)) throw Error('本机没有可用的 ' + value)
  const discovery = queryModels
    ? Object.fromEntries(
        await Promise.all(
          (value ? [value] : available).map(async (id) => [id, await discover(r, id)] as const),
        ),
      )
    : undefined
  // Keep the config show interface flat, exposing only active role overrides.
  for (const k of Object.keys(overrides)) {
    const item = overrides[k]
    if (k.startsWith('roles.') && item && typeof item === 'object') {
      const route = c.roles[k.split('.')[1]]
      if ((route.primary ?? c.defaults.primary) === item.provider) overrides[k] = item.value
      else delete overrides[k]
    }
  }
  const source = (k: string) => ({ file: Object.hasOwn(overrides, k) ? local : shared, key: k })
  const roles = Object.entries(c.roles).map(([name, role]) => {
    const p = role.primary ?? c.defaults.primary,
      provider = c.providers[p] ?? { model: '', effort: '' },
      prefix = 'roles.' + name + '.'
    const src = (k: 'model' | 'effort') => source((role[k] ? prefix : 'providers.' + p + '.') + k)
    const model = role.model || provider.model || null
    const effort = role.effort || provider.effort || null
    const details = discovery?.[p]
    return {
      name,
      description: role.description ?? '',
      instructions: fs.existsSync(pathFor(name)) ? pathFor(name) : null,
      readOnly: !!role.readOnly || ['review', 'final'].includes(name),
      provider: p,
      available: available.includes(p),
      fallback: role.fallback === undefined ? c.defaults.fallback : role.fallback,
      model,
      effort,
      effective: details && {
        model: model ?? details.model,
        effort: effort ?? (model && model !== details.model ? null : details.effort),
        modelSource: model ? src('model').file : details.source,
        effortSource: effort ? src('effort').file : details.source,
      },
      source: {
        provider: source(role.primary ? prefix + 'primary' : 'defaults.primary'),
        fallback: source(role.fallback === undefined ? 'defaults.fallback' : prefix + 'fallback'),
        model: src('model'),
        effort: src('effort'),
      },
    }
  })
  const capabilities = available.map((p) => describe(p, r.state))
  if (args.includes('--json'))
    console.log(
      json({
        shared,
        local,
        available,
        overrides,
        roles,
        capabilities,
        discovery,
        guards: c.guards,
        defaults: c.defaults,
        preferences: c.preferences,
        providers: c.providers,
      }),
    )
  else {
    console.table(
      roles.map(
        ({
          name,
          description,
          readOnly,
          provider,
          available,
          fallback,
          model,
          effort,
          effective,
          source,
        }) => ({
          角色: name,
          用途: description,
          只读: readOnly,
          执行器: provider,
          已检测: available,
          备用: fallback ?? '无',
          模型: effective?.model ?? model ?? '继承',
          档位: effective?.effort ?? effort ?? '继承',
          模型来源: model ? (source.model.file === local ? '本机' : '项目') : '执行器',
        }),
      ),
    )
    for (const [id, d] of Object.entries(discovery ?? {}))
      console.log(id, d.source, d.model ?? '继承', d.effort ?? '', d.models.map((m) => m.id).join(', '))
    console.log(
      '可选检查',
      c.guards,
    )
    console.log(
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
