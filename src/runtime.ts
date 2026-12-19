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

// Include pre-existing untracked files, staged blobs and the worktree's actual bytes.
export function snapshot(r: Repo, omit: string[] = [], include?: string[]) {
  const digest = createHash('sha256')
  // Ignore our changing job records only for this comparison. Keep the user's Git rules intact.
  const paths = [
    '--',
    ...(include ? include.map((p) => ':(top,literal)' + p) : ['.']),
    ...[runtimeDir, ...omit].map((p) => ':(top,exclude,literal)' + p),
  ]
  const raw = git(r.root, 'diff', '--cached', '--raw', '--no-abbrev', '-z', ...paths)
  digest.update(raw).update('\0')
  const names = git(
    r.root,
    'ls-files',
    '--modified',
    '--deleted',
    '--others',
    '--exclude-standard',
    '-z',
    ...paths,
  )
  const buf = Buffer.allocUnsafe(128 * 1024)
  for (const n of new Set(names.split('\0').filter(Boolean))) {
    const p = path.join(r.root, n),
      st = fs.lstatSync(p, { throwIfNoEntry: false })
    digest.update(JSON.stringify([n, st?.mode, st?.size]))
    if (st?.isSymbolicLink()) digest.update(fs.readlinkSync(p))
    else if (st?.isFile()) {
      const fd = fs.openSync(p, 'r')
      try {
        let read
        while ((read = fs.readSync(fd, buf)) > 0) digest.update(buf.subarray(0, read))
      } finally {
        fs.closeSync(fd)
      }
    }
  }
  return digest.digest('hex')
}
// Write ownership is not a dependency graph. Never reuse evidence after changes to
// shared inputs, even when a later delivery declares those files as its own.
export function deliverySnapshot(r: Repo, owns: string[]) {
  return snapshot(
    r,
    [],
    [
      ...owns,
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
    ],
  )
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
