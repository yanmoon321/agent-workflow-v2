import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { cli } from '../dist/workspace.js'
import { cometBin, cometVersion } from '../dist/comet.js'
for (const lang of ['en', 'zh-CN']) test('按项目语言原样读取官方技能及所有参考文档 ' + lang, (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-guide-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }))
  const cwd = path.join(root, 'subdir')
  fs.mkdirSync(cwd)
  if (lang === 'zh-CN') {
    execFileSync('git', ['init', '-q'], { cwd: root, windowsHide: true })
    fs.mkdirSync(path.join(root, '.comet'))
    fs.writeFileSync(path.join(root, '.comet/config.yaml'), 'native:\n  language: zh-CN\n')
  }
  const run = (...args) => execFileSync(process.execPath, [cli, 'guide', ...args], { cwd, windowsHide: true })
  const { topics, version, language } = JSON.parse(run('--json'))
  assert.equal(language, lang)
  assert.equal(version, cometVersion)
  const base = path.resolve(path.dirname(cometBin), '../assets', lang === 'zh-CN' ? 'skills-zh' : 'skills')
  for (const topic of [
    'comet',
    'native',
    'clarification',
    'artifacts',
    'edit-review',
    'commands',
    'recovery',
    'workspace',
    'platform',
  ])
    assert.ok(topics[topic], topic)
  for (const key in topics) {
    const expected = path.join(
      base,
      key === 'platform'
        ? 'comet/reference/platform-execution.md'
        : key === 'comet' ? 'comet/SKILL.md' : key === 'native'
          ? 'comet-native/SKILL.md'
          : 'comet-native/reference/' + key + '.md',
    )
    assert.equal(topics[key], expected)
    assert.deepEqual(run(key), fs.readFileSync(expected))
  }
})
