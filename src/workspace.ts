import type { Host } from './host-context.js'
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'

export const cli = fileURLToPath(new URL('./cli.js', import.meta.url))
export const templates = fileURLToPath(new URL('../templates/', import.meta.url))
export const meta = '.agent-workflow'
export const runtimeDir = meta + '/runtime'
// Shared reviewable documents, machine data, and local runtime have different lifetimes.
const workflow = 'workflow'
export const records = {
  root: workflow,
  history: workflow + '/history',
  notes: workflow + '/notes',
  catalog: meta + '/modules.json',
  retired: meta + '/archive/modules',
  legacyIndex: 'docs/AI-NOTES.md',
  legacyLog: 'docs/worklog',
  legacyNotes: 'docs/ai-notes',
} as const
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
  return JSON.parse(text(f))
}
export function asset(root: string, name: string) {
  const local = file(root, meta + '/' + name)
  return fs.existsSync(local) ? local : file(templates, name.replace(/^templates\//, ''))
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
