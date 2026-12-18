// Offline model substitute. Produces evidence only after reading files.
import fs from 'node:fs'
const input = fs.readFileSync(0, 'utf8')
const line = input.split(/\r?\n/).find((l) => l.startsWith('AW_INPUT='))
const review = process.argv.includes('--readonly')
if (!line) {
  if (!review) fs.writeFileSync('light.txt', 'LIGHT\n')
  console.log(
    'A1 passed',
    process.argv.slice(2).join(' '),
    input.includes('上一轮报告') ? 'previous' : 'first',
  )
} else {
  const t = JSON.parse(line.slice(9))
  if (review !== (t.role === 'verify')) throw Error('wrong executor mode')
  const files = (
    t.child
      ? [t.child]
      : t.scope === 'parent'
        ? ['left', 'right']
        : [t.summary.startsWith('deliver ') ? t.summary.slice(8) : 'demo']
  ).map((f) => f + '.txt')
  if (!review && t.scope !== 'parent') {
    const bad = t.summary.includes('REWORK') && !fs.existsSync(files[0])
    fs.writeFileSync(files[0], bad ? 'REWORK\n' : 'READY\n')
  }
  const lines = files.map((f) => fs.readFileSync(f, 'utf8'))
  const model = process.argv[process.argv.indexOf('--model') + 1]
  let calculation, received, problem
  if (t.originalRequest?.includes('手机端说明')) {
    if (!review && input.includes('ADD_MOBILE')) fs.writeFileSync('mobile.txt', 'HELP\n')
    if (review && (!fs.existsSync('mobile.txt') || fs.readFileSync('mobile.txt', 'utf8') !== 'HELP\n'))
      problem = 'ADD_MOBILE requested mobile help is missing'
  }
  if (t.summary.includes('glacier sync')) {
    received = ['WILLOWCHECK', 'FROSTMARK'].map((tag) => input.includes(tag))
    if (!received.every(Boolean)) throw Error('missing context ' + JSON.stringify(received))
  }
  if (model?.startsWith('sim-')) {
    const expected = t.child ? (review ? 'sim-audit' : 'sim-' + t.child) : review ? 'sim-final' : 'sim-merge'
    if (model !== expected) throw Error('unexpected routing ' + model + ' instead of ' + expected)
    if (t.child && !review)
      fs.writeFileSync(
        t.child + '.json',
        JSON.stringify(
          t.child === 'left'
            ? { amount: 12, unit: 'USD' }
            : {
                tax: t.summary.includes('tax revision') && !input.includes('TAX_AS_FRACTION') ? 25 : 0.25,
                unit: 'USD',
              },
        ),
      )
    const load = (name) => JSON.parse(fs.readFileSync(name + '.json', 'utf8'))
    if (t.child) {
      const data = load(t.child)
      if (data.unit !== 'USD' || (t.child === 'left' ? data.amount !== 12 : !Number.isFinite(data.tax)))
        throw Error('child contract mismatch')
      if (review && t.child === 'right' && data.tax !== 0.25)
        problem = 'TAX_AS_FRACTION expected 0.25, received ' + data.tax
    } else {
      const l = load('left'),
        r = load('right')
      calculation = l.amount * (1 + r.tax)
      if (l.unit !== r.unit || calculation !== 15) throw Error('integration contract mismatch')
    }
  }
  const ok = !problem && lines.every((s) => s === 'READY\n')
  const summary = JSON.stringify({
    files,
    lines,
    model,
    calculation,
    received,
    problem,
    mode: review ? 'review' : 'build',
  })
  const checks = [
    {
      name: 'read contents',
      result: ok ? 'passed' : 'failed',
      note: summary,
      acceptanceIds: t.acceptance.map((a) => a.id),
    },
  ]
  const acceptance = t.acceptance.map(({ id }) => ({ id, result: ok ? 'passed' : 'failed', reason: summary }))
  if (!review && t.summary.includes('MALFORMED') && !input.includes('repeat-properly'))
    console.log('missing evidence')
  else if (process.env.AW_TEMPLATE === '1') {
    const tag = 'AW_RESULT_TEMPLATE='
    const v = JSON.parse(
      input
        .split(/\r?\n/)
        .find((l) => l.startsWith(tag))
        .slice(tag.length),
    )
    const o = v.output
    const verdict = ok ? 'pass' : 'fail'
    if (!review) {
      o.checks = checks
      o.summary = summary
      if (o.knownLimits) o.knownLimits = []
    } else if (o.response) {
      o.checks = checks
      Object.assign(o.response.result, { verdict, summary, acceptance, risks: [] })
      if (t.originalRequest && !t.child)
        o.response.result.requestReview = {
          result: ok ? 'aligned' : 'conflict',
          reason: 'read ' + files.join(',') + ' for ' + t.originalRequest,
        }
    } else {
      o.verdict = verdict
      o.evidence = { checks, summary, acceptance }
    }
    console.log(JSON.stringify(v))
  } else
    console.log(
      JSON.stringify({
        summary,
        checks,
        acceptance,
        ...(review && t.originalRequest && !t.child
          ? {
              requestReview: {
                result: ok ? 'aligned' : 'conflict',
                reason: 'read ' + files.join(',') + ' for ' + t.originalRequest,
              },
            }
          : {}),
        risks: [],
        verdict: ok ? 'pass' : 'fail',
      }),
    )
}
