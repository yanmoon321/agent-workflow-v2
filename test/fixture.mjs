import fs from 'node:fs'
import { after } from 'node:test'
import path from 'node:path'
import { tmpdir } from 'node:os'

// Every test file owns an isolated, out-of-tree data root, including CLI children.
const original = process.env.AGENT_WORKFLOW_DATA_DIR
// Windows runners can expose TEMP through an 8.3 alias. Use the same long paths as Git.
const state = fs.realpathSync.native(fs.mkdtempSync(path.join(tmpdir(), 'aw-data-')))
process.env.AGENT_WORKFLOW_DATA_DIR = state
after(() => {
  if (original === undefined) delete process.env.AGENT_WORKFLOW_DATA_DIR
  else process.env.AGENT_WORKFLOW_DATA_DIR = original
  fs.rmSync(state, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 })
})

export function tempProject(t, prefix, beforeCleanup) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(tmpdir(), prefix)))
  t.after(async () => {
    try {
      await beforeCleanup?.()
    } finally {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 })
    }
  })
  return dir
}
