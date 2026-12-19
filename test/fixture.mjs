import fs from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'

export function tempProject(t, prefix, beforeCleanup) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), prefix)))
  t.after(async () => {
    try {
      await beforeCleanup?.()
    } finally {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 })
    }
  })
  return dir
}
