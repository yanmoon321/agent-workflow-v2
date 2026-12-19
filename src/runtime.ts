import { execFileSync, spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { createHash } from 'node:crypto'
import { git, runtimeDir, type Repo } from './workspace.js'

export function stamp(pid: number) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return ''
  try {
    const win = process.platform === 'win32'
    return execFileSync(
      win ? 'powershell.exe' : 'ps',
      win
        ? [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            '[Diagnostics.Process]::GetProcessById(' + pid + ').StartTime.ToUniversalTime().Ticks',
          ]
        : ['-p', String(pid), '-o', 'lstart='],
      { encoding: 'utf8', windowsHide: true, timeout: 4000, stdio: ['ignore', 'pipe', 'ignore'] },
    ).trim()
  } catch {
    return ''
  }
}
export function live(pid: number, started?: string) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== 'ESRCH'
  }
  if (!started) return true
  const now = stamp(pid)
  return !now || started === now
}
export function stopTree(pid: number) {
  if (process.platform === 'win32')
    spawnSync('taskkill.exe', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, timeout: 6000 })
  else
    try {
      process.kill(-pid, 'SIGTERM')
    } catch {
      /* already exited */
    }
}

// Git decides what is dirty. Project the same observation into independent views.
// Keep the original full digest format so pending work can survive a CLI upgrade.
const sharedInputs = [
  '.agent-workflow/config.yaml',
  '.agent-workflow/config.json',
  'AGENTS.md',
  'CLAUDE.md',
  '.comet/config.yaml',
  'package.json',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'tsconfig.json',
  'go.mod',
  'go.sum',
  'Cargo.toml',
  'Cargo.lock',
  'pyproject.toml',
  'uv.lock',
  '.gitattributes',
  '.gitignore',
]
function deliveryInputs(owns: string[]) {
  const inputs = new Set([...owns, ...sharedInputs])
  for (const target of owns) {
    let parent = path.posix.dirname(target)
    while (parent !== '.' && parent !== '/') {
      for (const name of sharedInputs) inputs.add(parent + '/' + name)
      parent = path.posix.dirname(parent)
    }
  }
  return [...inputs]
}

function staged(r: Repo, omit: string[] = [], include?: string[]) {
  const paths = [
    '--',
    ...(include ? include.map((p) => ':(top,literal)' + p) : ['.']),
    ...[runtimeDir, ...omit].map((p) => ':(top,exclude,literal)' + p),
  ]
  return git(r.root, 'diff', '--cached', '--raw', '--no-abbrev', '-z', ...paths)
}
function member(paths: string[]) {
  const scope = new Set(paths)
  return (name: string) => {
    let part = name
    while (part) {
      if (scope.has(part)) return true
      const at = part.lastIndexOf('/')
      if (at < 0) break
      part = part.slice(0, at)
    }
    return false
  }
}
export function capture(r: Repo, owns?: string[], phase: 'before' | 'after' | 'review' = 'after') {
  const raw = staged(r)
  const digest = (index: string) => createHash('sha256').update(index).update('\0')
  const full = digest(raw)
  // Staged renames crossing scopes must be evaluated by Git with the corresponding pathspec.
  const exclude = owns?.length && phase !== 'review' ? member(owns) : undefined
  const outside = exclude ? digest(raw ? staged(r, owns) : '') : undefined
  const paths = owns?.length && phase !== 'before' ? deliveryInputs(owns) : undefined
  const include = paths && member(paths)
  // Git emits the complete literal paths (including both sides of renames) with -z.
  // Avoid expanding every possible ancestor config into the Windows command line.
  const stagedInputs = raw && paths ? paths.filter((p) => raw.includes(p)) : []
  const delivery = paths ? digest(stagedInputs.length ? staged(r, [], stagedInputs) : '') : undefined
  const names = git(
    r.root,
    'ls-files',
    '--modified',
    '--deleted',
    '--others',
    '--exclude-standard',
    '-z',
    '--',
    '.',
    ':(top,exclude,literal)' + runtimeDir,
  )
  const buf = Buffer.allocUnsafe(128 * 1024)
  for (const n of new Set(names.split('\0').filter(Boolean))) {
    const p = path.join(r.root, n),
      st = fs.lstatSync(p, { throwIfNoEntry: false })
    const sinks = [full]
    if (outside && !exclude!(n)) sinks.push(outside)
    if (delivery && include!(n)) sinks.push(delivery)
    const feed = (value: string | Buffer) => {
      for (const sink of sinks) sink.update(value)
    }
    feed(JSON.stringify([n, st?.mode, st?.size]))
    if (st?.isSymbolicLink()) feed(fs.readlinkSync(p))
    else if (st?.isFile()) {
      const fd = fs.openSync(p, 'r')
      try {
        let read
        while ((read = fs.readSync(fd, buf)) > 0) feed(buf.subarray(0, read))
      } finally {
        fs.closeSync(fd)
      }
    }
  }
  return { full: full.digest('hex'), outside: outside?.digest('hex'), delivery: delivery?.digest('hex') }
}

export function snapshot(r: Repo) {
  return capture(r).full
}
export function classify(stderr: string) {
  const line =
    stderr
      .trim()
      .split(/\r?\n/)
      .at(-1)
      ?.replace(/\x1b\[[\d;]*m/g, '')
      .trim() ?? ''
  if (
    /^(?:AGY_ERROR:|ERROR[: ]+|stream (?:error|disconnected)|unexpected status|429\b|RESOURCE_EXHAUSTED|(?:you.ve hit your |you (?:have )?exceeded your |individual )?(?:usage limit|rate limit|quota)|insufficient_quota)/i.test(
      line,
    ) &&
    /\b429\b|RESOURCE_EXHAUSTED|rate[ _-]limit|usage[ _-]limit|(?:quota[ _-](?:exceeded|reached|exhausted))|insufficient_quota|exceeded your.*quota/i.test(
      line,
    )
  )
    return 'quota'
  if (
    /^(?:error[: ]+)?(?:(?:the |selected |requested )?model\b.*\bat capacity|capacity|server busy|overloaded|temporarily unavailable)(?:[ .,:!]|$)/i.test(
      line,
    )
  )
    return 'capacity'
  return 'error'
}
