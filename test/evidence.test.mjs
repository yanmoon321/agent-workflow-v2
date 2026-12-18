import test from 'node:test'
import assert from 'node:assert/strict'
import { evidence } from '../dist/evidence.js'

const verify = (checks) =>
  evidence(
    JSON.stringify({
      verdict: 'pass',
      summary: 'inspected',
      checks,
      acceptance: [{ id: 'A1', result: 'passed', reason: 'bytes match' }],
    }),
    { role: 'verify', acceptance: [{ id: 'A1' }] },
    { output: { response: { result: {} } } },
  ).output
const actual = { name: 'bytes', result: 'passed', note: '7 bytes', acceptanceIds: ['A1'] }
const unrelated = { name: 'git diff', result: 'not-run', note: 'outside scope', acceptanceIds: [] }
test('未执行的范围外补充检查保留在限制说明中，不影响已有证据的验收项', () => {
  const result = verify([actual, unrelated])
  assert.deepEqual(result.checks, [actual])
  assert.match(result.response.result.risks.join(' '), /git diff/)
})
test('不得忽略必需证据缺失、未声明范围或失败的检查', () => {
  assert.throws(() => verify([unrelated]))
  assert.throws(() => verify([actual, { ...unrelated, acceptanceIds: ['A1'] }]))
  assert.throws(() => verify([actual, { ...unrelated, acceptanceIds: undefined }]))
  assert.throws(() => verify([actual, { ...unrelated, result: 'failed' }]))
})
test('有原始请求时逐项通过仍需核对原话和依据', () => {
  const verifyOriginal = (requestReview) =>
    evidence(
      JSON.stringify({
        verdict: 'pass',
        summary: 'inspected',
        checks: [actual],
        requestReview,
        acceptance: [{ id: 'A1', result: 'passed', reason: 'bytes match' }],
      }),
      { role: 'verify', originalRequest: 'include mobile', acceptance: [{ id: 'A1' }] },
      { output: { response: { result: {} } } },
    )
  assert.throws(() => verifyOriginal(), /requestReview/)
  assert.throws(() => verifyOriginal({ result: 'aligned', reason: '' }), /requestReview/)
  assert.throws(() => verifyOriginal({ result: 'conflict', reason: 'no mobile' }), /原始需求不一致/)
  const result = { result: 'aligned', reason: 'mobile included' }
  assert.deepEqual(verifyOriginal(result).output.response.result.requestReview, result)
})
