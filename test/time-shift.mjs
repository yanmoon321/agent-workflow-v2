// Imported only by the simulated cross-session test. Real timers still run at real speed.
const SystemDate = globalThis.Date
const offset = Number(process.env.AW_TEST_DAY ?? '0') * 86400000
if (offset) {
  globalThis.Date = class extends SystemDate {
    constructor(...a) {
      super(...(a.length ? a : [SystemDate.now() + offset]))
    }
    static now() {
      return SystemDate.now() + offset
    }
  }
}
