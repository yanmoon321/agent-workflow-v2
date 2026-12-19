import { workerId } from './actor.js'
import { thresholds } from './size.js'
import {
  data,
  readLocal,
  saveLocal,
  projectYaml,
  readProject,
  saveProject,
  localYaml,
  settingKey,
  platformId,
  hasYaml,
  projectJson,
} from './yaml-config.js'
import fs from 'node:fs'
import path from 'node:path'
import { type Repo, asset, locked, json, save, file, meta } from './workspace.js'
import { config, resolveConfig, roleReadOnly, roleDefaults, roleFallback, validateConfig } from './config.js'
import { type Config } from './schema.js'
import {
  builtin,
  capabilities as describe,
  detected,
  registered,
  validName,
  type Provider,
  validateAdapter,
} from './providers.js'

import { discover } from './models.js'
// Render the same effective choices that dispatch uses. Initialization never probes a model.
export function introduce(r: Repo, c: Config) {
  const available = detected(r.state)
  const label = (id: string) => (id === 'auto' ? '未检测到' : available.includes(id) ? id : id + '（不可用）')
  const example =
    available.find((id) => id !== (c.roles.review?.platform ?? c.defaults.platform)) ?? available[0]
  const cell = (value: string) => value.replace(/\r?\n/g, ' ').replaceAll('|', '\\|')
  const table = Object.entries(c.roles).map(([name, role]) => {
    const platform = role.platform ?? c.defaults.platform
    const backup = roleFallback(c.defaults, role).provider
    return (
      '| ' +
      [
        name,
        role.description || '按任务书',
        roleReadOnly(name, role) ? '是' : '否',
        label(platform),
        role.model || (platform === 'auto' ? '—' : '平台默认'),
        role.effort || (platform === 'auto' ? '—' : '平台默认'),
        backup ? label(backup) : '无',
      ]
        .map(cell)
        .join(' | ') +
      ' |'
    )
  })
  console.log(
    [
      '首次接入完成。请向用户展示以下分工，无需等待确认。',
      '本机可用平台 ' + (available.join('、') || '未检测到外部 CLI，仍可按宿主能力使用原生子代理') + '。',
      '',
      '| 角色 | 职责 | 只读 | 执行平台 | 模型 | 推理档位 | 备用平台 |',
      '| --- | --- | --- | --- | --- | --- | --- |',
      ...table,
      '',
      '主会话负责派发和复验，普通开发主动派给子代理，小改可直做。表格展示外部 CLI 分工。满足角色条件时也可使用宿主原生子代理，沿用所选方式的默认模型和档位。',
      '可以直接开始。想改分工时告诉主会话即可。' +
        (example && c.roles.review ? '例如“以后让 ' + example + ' 负责审查”。' : ''),
    ].join('\n'),
  )
}

export async function settings(r: Repo, args: string[]) {
  const [op = 'show', rawKey, rawValue, ...rest] = args.filter((a) => a !== '--json')
  const key = rawKey && settingKey(rawKey)
  const value =
    rawValue && ((op === 'set' && /\.(platform|fallback)$/.test(key)) || key === '--models')
      ? platformId(rawValue)
      : rawValue
  if (op === 'show' && ((key && key !== '--models') || rest.length))
    throw Error('config show [--json] [--models [ID]]')
  const shared = hasYaml(r) ? projectYaml(r.root) : projectJson(r.root),
    local = localYaml(r)
  const load = () => readLocal(r)
  const pathFor = (role: string) => asset(r.root, 'roles/' + role + '.md')
  if (op !== 'show')
    locked(r.state, () => {
      if (workerId()) throw Error('执行者不能修改配置')
      if ((op === 'platform' || op === 'executor') && key && !rest.length) {
        const id = value ? key : 'generic'
        if (!validName(id) || builtin(id)) throw Error('自定义名称无效或与内置平台冲突 ' + id)
        const spec = validateAdapter(data(value ?? key) as Parameters<typeof validateAdapter>[0])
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
        const team = readProject(r)
        team.roles[key] = {
          ...(team.roles[key] ?? roleDefaults),
          description: value,
          ...(rest.length ? { readOnly: true } : {}),
        }
        validateConfig(r.root, team)
        saveProject(r.root, team)
        return
      }
      if (!key || rest.length || (op !== 'set' && op !== 'unset') || (op === 'set') !== (value !== undefined))
        throw Error(
          'config show [--json] | set <键> <值> | unset <键> | role <名称> <职责> [--readonly] | platform [名称] <本机 JSON>',
        )
      if (/^providers\.[^.]+\.(model|effort)$/.test(key))
        throw Error('模型配置已统一到 roles.<角色>.model 和 roles.<角色>.effort')
      const next = load()
      const previous = key.endsWith('.platform') ? resolveConfig(r, next) : undefined
      if (op === 'unset') delete next[key]
      else if (
        [
          'defaults.timeoutMinutes',
          'guards.maxFiles',
          'guards.maxCriteria',
          'guards.subagentContextTokens',
        ].includes(key) &&
        value === 'null'
      )
        next[key] = null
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
            (route.platform ?? c.defaults.platform) ===
            (previous.roles[name].platform ?? previous.defaults.platform)
          )
            continue
          // Migrate old, unscoped values without losing the user's preference.
          for (const field of ['model', 'effort']) {
            const k = 'roles.' + name + '.' + field
            if (typeof next[k] === 'string')
              next[k] = {
                platform: previous.roles[name].platform ?? previous.defaults.platform,
                value: next[k],
              }
          }
        }
      }
      if (op === 'set') {
        const provider = (
          key.startsWith('roles.')
            ? (c.roles[key.split('.')[1]].platform ?? c.defaults.platform)
            : key.startsWith('providers.')
              ? key.split('.')[1]
              : c.defaults.platform
        ) as Provider
        const id = key.endsWith('.fallback') ? next[key] : provider
        if (
          id &&
          !(key === 'defaults.platform' && value === 'auto') &&
          /\.(?:platform|fallback|model|effort)$/.test(key) &&
          !detected(r.state).includes(id)
        )
          throw Error('本机没有可用的 ' + id)
        if (/\.(model|effort)$/.test(key)) {
          const arg = key.endsWith('.model') ? 'modelArgs' : 'effortArgs'
          if (!describe(provider, r.state)[arg === 'modelArgs' ? 'model' : 'effort'])
            throw Error('执行平台未声明 ' + arg)
          if (key.startsWith('roles.')) next[key] = { platform: provider, value }
        }
      }
      saveLocal(r, next)
    })
  const c = config(r),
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
      if ((route.platform ?? c.defaults.platform) === item.platform) overrides[k] = item.value
      else delete overrides[k]
    }
  }
  const source = (k: string) => ({ file: Object.hasOwn(overrides, k) ? local : shared, key: k })
  const roles = Object.entries(c.roles).map(([name, role]) => {
    const p = role.platform ?? c.defaults.platform,
      fallback = roleFallback(c.defaults, role),
      prefix = 'roles.' + name + '.'
    const src = (k: 'model' | 'effort') => source(prefix + k)
    const model = role.model || null
    const effort = role.effort || null
    const details = discovery?.[p]
    return {
      name,
      description: role.description ?? '',
      instructions: fs.existsSync(pathFor(name)) ? pathFor(name) : null,
      readOnly: roleReadOnly(name, role),
      platform: p,
      provider: p,
      available: available.includes(p),
      fallback: fallback.provider,
      model,
      effort,
      effective: details && {
        model: model ?? details.model,
        effort: effort ?? (model && model !== details.model ? null : details.effort),
        modelSource: model ? src('model').file : details.source,
        effortSource: effort ? src('effort').file : details.source,
      },
      source: {
        platform: source(role.platform ? prefix + 'platform' : 'defaults.platform'),
        provider: source(role.platform ? prefix + 'platform' : 'defaults.platform'),
        fallback: source(fallback.inherited ? 'defaults.fallback' : prefix + 'fallback'),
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
        host: r.host ?? null,
        available,
        overrides,
        roles,
        capabilities,
        discovery,
        guards: { ...thresholds, ...c.guards },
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
          只读: readOnly ? '是' : '否',
          执行平台: provider,
          已检测: available,
          备用平台: fallback ?? '无',
          模型: effective?.model ?? model ?? '平台默认',
          推理档位: effective?.effort ?? effort ?? '平台默认',
          模型来源: model ? (source.model.file === local ? '本机' : '项目') : '执行平台',
        }),
      ),
    )
    for (const [id, d] of Object.entries(discovery ?? {}))
      console.log(id, d.source, d.model ?? '平台默认', d.effort ?? '', d.models.map((m) => m.id).join(', '))
    console.log('派发检查', { ...thresholds, ...c.guards })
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
