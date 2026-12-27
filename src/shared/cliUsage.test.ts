import { describe, expect, it } from 'vitest'
import { cliUsageWarning, codexPlan, parseAgyUsage, parseCodexUsage } from './cliUsage'
import { SESSION_MS, WEEK_MS } from './claudeUsage'

const now = Date.parse('2026-12-28T00:00:00Z')

describe('parseCodexUsage', () => {
  const main = { limitId: 'codex', limitName: null, primary: { usedPercent: 43, windowDurationMins: 300, resetsAt: 1798416523 }, secondary: { usedPercent: 22, windowDurationMins: 10080, resetsAt: 1798985156 } }

  it('reads the main limit once, with reset times in ms', () => {
    const g = parseCodexUsage({ rateLimits: main, rateLimitsByLimitId: { codex: main } })
    expect(g).toHaveLength(1)
    expect(g![0].windows.map((w) => [w.percent, w.ms, w.resetsAt])).toEqual([
      [43, SESSION_MS, 1798416523000],
      [22, WEEK_MS, 1798985156000]
    ])
  })

  it('adds model-specific limits and sorts windows short to long', () => {
    const extra = { limitId: 'codex_mini', limitName: 'Mini', primary: { usedPercent: 5, windowDurationMins: 10080 }, secondary: { usedPercent: 9, windowDurationMins: 300 } }
    const g = parseCodexUsage({ rateLimits: main, rateLimitsByLimitId: { codex: main, codex_mini: extra } })!
    expect(g[1]).toMatchObject({ name: 'Mini' })
    expect(g[1].windows.map((w) => w.percent)).toEqual([9, 5])
  })

  it('keeps the single long window of a free plan, and refuses junk', () => {
    expect(parseCodexUsage({ rateLimits: { primary: { usedPercent: 10, windowDurationMins: 43200 }, secondary: null } })![0].windows).toMatchObject([{ percent: 10, ms: 43200 * 60_000 }])
    for (const x of [null, {}, { rateLimits: {} }, { rateLimits: { primary: { usedPercent: '4' } } }]) expect(parseCodexUsage(x)).toBeNull()
  })

  it('labels the plan', () => {
    expect([codexPlan('team'), codexPlan('unknown'), codexPlan(null), codexPlan('self_serve_business')]).toEqual(['Team', '', '', 'Self Serve Business'])
  })
})

describe('parseAgyUsage', () => {
  const wrap = (groups: unknown[]): unknown => ({ status: 'SUCCESS', command: { name: 'usage', data: { groups } } })

  it('turns what is left into what is used, Gemini first, 5 hours before the week', () => {
    const g = parseAgyUsage(
      wrap([
        { name: 'Claude and GPT models', buckets: [{ window: 'weekly', remaining_fraction: 1 }, { window: '5h', remaining_fraction: 1 }] },
        { name: 'Gemini Models', buckets: [{ window: 'weekly', remaining_fraction: 0.504, reset_time: '2026-12-28T14:05:07Z' }, { window: '5h', remaining_fraction: 0.3798 }] }
      ])
    )!
    expect(g.map((x) => x.name)).toEqual(['Gemini Models', 'Claude and GPT models'])
    expect(g[0].windows).toMatchObject([
      { percent: 62, ms: SESSION_MS, resetsAt: null },
      { percent: 50, ms: WEEK_MS, resetsAt: Date.parse('2026-12-28T14:05:07Z') }
    ])
  })

  it('skips buckets without a number instead of calling them empty', () => {
    expect(parseAgyUsage(wrap([{ name: 'Gemini Models', buckets: [{ window: '5h' }, { window: 'weekly', remaining_fraction: 0 }] }]))![0].windows).toMatchObject([{ percent: 100, ms: WEEK_MS }])
    for (const x of [null, {}, wrap([]), wrap([{ name: 'x', buckets: [{ window: 'odd', remaining_fraction: 1 }] }])]) expect(parseAgyUsage(x)).toBeNull()
  })
})

describe('cliUsageWarning', () => {
  const g = (percent: number, resetIn: number, name = 'Gemini Models') => [{ id: 'g', name, windows: [{ percent, resetsAt: now + resetIn, locked: false, ms: SESSION_MS }] }]
  it('is red at the limit, amber when ahead of pace, quiet otherwise', () => {
    expect(cliUsageWarning(g(100, 3600_000), now)).toMatchObject({ tone: 'danger', text: expect.stringContaining('Gemini Models') })
    expect(cliUsageWarning(g(80, 4 * 3600_000), now)?.tone).toBe('amber')
    expect(cliUsageWarning(g(80, 600_000), now)).toBeNull()
    expect(cliUsageWarning(g(40, 4 * 3600_000), now)).toBeNull()
  })
})
