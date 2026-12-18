import * as fs from 'node:fs'
import * as path from 'node:path'
import { detected } from './providers.js'
import {
  file,
  meta,
  parse,
  templates,
  validateConfig,
  type Config,
  type Repo,
  type Provider,
} from './core.js'

export async function setup(r: Repo, args: string[]) {
  const existing = file(r.root, meta + '/config.json')
  const index = args.indexOf('--config')
  const input = index < 0 ? null : args.splice(index, 2)[1]
  const i = args.indexOf('--preset')
  const choice = i < 0 ? 'minimal' : args.splice(i, 2)[1]
  if (!['minimal', 'multi-role'].includes(choice)) throw Error('请选择 minimal 或 multi-role')
  console.log('本机可用通道', detected(r.state).join(', ') || '未检测到，主会话仍可直接处理任务')
  if (fs.existsSync(existing)) {
    if (input || i >= 0) throw Error('已有配置，请直接编辑 .agent-workflow/config.json，避免覆盖')
    return
  }
  const c: Config = parse(path.join(templates, 'config.json'))
  if (choice === 'multi-role') {
    c.roles.architect = { description: '设计边界与技术方案', readOnly: true }
    c.roles['spec-review'] = { description: '复核需求、计划和验收条件', readOnly: true }
  }
  const p = c.preferences
  if (index >= 0) {
    if (!input) throw Error('请单独指定 --config <配置文件>')
    const preset = parse(input)
    for (const key of Object.keys(preset)) if (!Object.hasOwn(c, key)) throw Error('未知配置项 ' + key)
    for (const key of ['defaults', 'documents', 'guards', 'checks', 'preferences'] as const)
      Object.assign(c[key], preset[key])
    for (const [name, v] of Object.entries(preset.providers ?? {})) {
      if (name !== 'gpt' && name !== 'agy' && name !== 'generic') throw Error('未知通道')
      Object.assign(c.providers[name], v)
    }
    for (const [role, v] of Object.entries(preset.roles ?? {})) {
      if (!/^[a-z][a-z0-9_-]*$/i.test(role) || !v || typeof v !== 'object') throw Error('无效角色配置')
      c.roles[role] = { ...(Object.hasOwn(c.roles, role) ? c.roles[role] : {}), ...v }
    }
  }
  if (args.includes('--comet')) p.comet = true
  if (p.comet && !args.includes('--comet')) args.push('--comet')
  return validateConfig(r.root, c)
}
