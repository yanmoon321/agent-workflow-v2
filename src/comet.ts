import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { parseDocument, parse as yaml } from 'yaml'
import { type Repo, git, json, text, file, save } from './core.js'

export const cometBin = fileURLToPath(import.meta.resolve('@rpamis/comet/bin/comet.js'))
const pkg = path.resolve(cometBin, '../..')
export const cometVersion = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8'))
  .version as string

export function cometJSON(root: string, argv: string[], noContext = false, privateHome?: string) {
  const args = argv.includes('--json') ? argv : [...argv, '--json']
  const child = spawnSync(process.execPath, [cometBin, ...args], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
    env: {
      ...process.env,
      ...(noContext ? { COMET_TASK: '' } : {}),
      ...(privateHome
        ? {
            COMET_DATA_DIR: process.env.COMET_DATA_DIR ?? path.join(os.homedir(), '.comet'),
            GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL ?? path.join(os.homedir(), '.gitconfig'),
            HOME: privateHome,
            USERPROFILE: privateHome,
            APPDATA: privateHome,
            LOCALAPPDATA: privateHome,
            XDG_CONFIG_HOME: privateHome,
            XDG_CACHE_HOME: privateHome,
            COMET_DAEMON: 'off',
          }
        : {}),
    },
  })
  if (child.error) throw child.error
  let response
  try {
    response = JSON.parse(child.stdout)
  } catch {
    throw Error(child.stderr || child.stdout || 'Comet 未返回 JSON')
  }
  if (child.status !== 0 || response.exitCode)
    throw Error(
      [response.error?.code, response.error?.message ?? response.error ?? child.stderr]
        .filter(Boolean)
        .join(' ') || child.stdout,
    )
  return response
}
export function invokeNative(r: Repo, args: string[], noContext = false, noLearning = false) {
  const argv = args.includes('--project-root') ? args : [...args, '--project-root', r.root]
  // Native next has no per-call learning switch in 0.5.9. Keep the same
  // official workspace and discard only the isolated command's user profile.
  const tmp =
    noLearning && args[0] === 'next' ? fs.mkdtempSync(path.join(os.tmpdir(), 'aw-local-')) : undefined
  try {
    return cometJSON(r.root, ['native', ...argv], noContext || !!tmp, tmp).data
  } finally {
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 })
  }
}
// Load the complete defaults emitted by comet native init at build time.
const source = () => fs.readFileSync(new URL('./comet-defaults.yaml', import.meta.url), 'utf8')
export const projectTemplate = source
export const configPath = (root: string) => file(root, '.comet/config.yaml')
export function projectNative(root: string) {
  const path = configPath(root),
    exists = fs.existsSync(path)
  const defaults = yaml(source()).native
  const actual = exists ? yaml(text(path))?.native : {}
  return {
    path,
    exists,
    defaults,
    native: { ...defaults, ...actual },
  }
}
export function setNative(root: string, key: string, value: string | number) {
  const cfg = configPath(root)
  const doc = parseDocument(fs.existsSync(cfg) ? text(cfg) : projectTemplate())
  if (doc.errors.length) throw doc.errors[0]
  if (!doc.has('native')) throw Error('项目尚未启用 Native')
  doc.setIn(['native', key], value)
  const body = doc.toString()
  // Comet validates a candidate before the user's config is replaced.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-config-'))
  try {
    save(configPath(tmp), body)
    cometJSON(tmp, ['workflow', 'resolve', tmp], true)
    save(cfg, body)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 })
  }
}
function guideLanguage() {
  let root: string
  try {
    root = git(process.cwd(), 'rev-parse', '--show-toplevel')
  } catch {
    return yaml(source()).native.language
  }
  return projectNative(root).native.language
}
export function references(language = guideLanguage()) {
  const dir = path.join(pkg, 'assets', language === 'zh-CN' ? 'skills-zh' : 'skills')
  const native = path.join(dir, 'comet-native')
  const result: Record<string, string> = {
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
  if (!topic || topic === '--json') return console.log(json({ version: cometVersion, language, topics: docs }))
  if (!Object.hasOwn(docs, topic)) throw Error('可用的官方指引 ' + Object.keys(docs).join(', '))
  process.stdout.write(fs.readFileSync(docs[topic]))
}
