import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { parse as yaml } from 'yaml'
import { git, json, text } from './workspace.js'

export const cometBin = fileURLToPath(import.meta.resolve('@rpamis/comet/bin/comet.js'))
const pkg = path.resolve(cometBin, '../..')
export const cometVersion = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8'))
  .version as string

export function official(args: string[]) {
  const result = spawnSync(process.execPath, [cometBin, ...args], { windowsHide: true, stdio: 'inherit' })
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
}
function guideLanguage() {
  try {
    const root = git(process.cwd(), 'rev-parse', '--show-toplevel')
    const file = path.join(root, '.comet', 'config.yaml')
    if (fs.existsSync(file)) return yaml(text(file))?.native?.language ?? 'en'
  } catch {
    /* The bundled guides also work outside a project. */
  }
  return 'en'
}
export function references(language = guideLanguage()) {
  const dir = path.join(pkg, 'assets', language === 'zh-CN' ? 'skills-zh' : 'skills')
  const native = path.join(dir, 'comet-native')
  const result: Record<string, string> = {
    comet: path.join(dir, 'comet', 'SKILL.md'),
    native: path.join(native, 'SKILL.md'),
    platform: path.join(dir, 'comet', 'reference', 'platform-execution.md'),
  }
  for (const name of fs.readdirSync(path.join(native, 'reference')).sort()) {
    if (name.endsWith('.md')) result[name.slice(0, -3)] = path.join(native, 'reference', name)
  }
  return result
}
export function guide(args: string[]) {
  const [topic] = args,
    language = guideLanguage(),
    docs = references(language)
  if (!topic || topic === '--json')
    return console.log(json({ version: cometVersion, language, topics: docs }))
  if (!Object.hasOwn(docs, topic)) throw Error('可用的官方指引 ' + Object.keys(docs).join(', '))
  process.stdout.write(fs.readFileSync(docs[topic]))
}
