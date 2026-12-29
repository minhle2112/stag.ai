import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CliUsageRead, CliUsageState } from '@shared/cliUsage'

vi.mock('electron', () => ({ ipcMain: { handle: () => {} }, app: { getPath: () => '' } }))
const { CliUsageService, readAgyUsage } = await import('./cliUsage')

const OK: CliUsageRead = { status: 'ok', plan: 'Team', email: 'me@example.com', groups: [{ id: 'codex', name: '', windows: [{ percent: 43, resetsAt: null, locked: false, ms: 5 * 3600_000 }] }] }

function make(read: () => Promise<CliUsageRead>) {
  const states: CliUsageState[] = []
  const o = { enabled: true }
  const svc = new CliUsageService({ enabled: () => o.enabled, read, changed: (s) => states.push(s) })
  return { svc, states, o }
}

describe('CliUsageService', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('asks on start, then again after a poke, at most once a minute', async () => {
    const read = vi.fn(async () => OK)
    const { svc } = make(read)
    svc.sync()
    await vi.advanceTimersByTimeAsync(0)
    expect(svc.get()).toMatchObject({ status: 'ok', plan: 'Team', email: 'me@example.com' })
    svc.poke()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(read).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(45_000)
    svc.poke()
    svc.poke()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(read).toHaveBeenCalledTimes(2)
    svc.shutdown()
    await vi.advanceTimersByTimeAsync(3600_000)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('retries soon when the first ask fails, and keeps the last numbers when a later one does', async () => {
    let fail = true
    const read = vi.fn(async () => {
      if (fail) throw new Error('boom')
      return OK
    })
    const { svc } = make(read)
    svc.sync()
    await vi.advanceTimersByTimeAsync(0)
    expect(svc.get()).toMatchObject({ status: 'error', error: 'boom' })
    fail = false
    await vi.advanceTimersByTimeAsync(20_000)
    expect(svc.get().status).toBe('ok')
    expect(svc.get().error).toBeUndefined()
    fail = true
    await svc.refresh(true)
    expect(svc.get()).toMatchObject({ status: 'ok', error: 'boom' })
    expect(svc.get().groups).toHaveLength(1)
    svc.shutdown()
  })

  it('reload waits for the running ask, then asks again with the new account', async () => {
    let done: (r: CliUsageRead) => void = () => {}
    const read = vi.fn<() => Promise<CliUsageRead>>().mockImplementationOnce(() => new Promise((r) => (done = r))).mockResolvedValue({ status: 'signedOut' })
    const { svc } = make(read)
    svc.sync()
    const again = svc.reload()
    done(OK)
    await again
    expect(read).toHaveBeenCalledTimes(2)
    expect(svc.get().status).toBe('signedOut')
    svc.shutdown()
  })

  it('turns off with the setting and back on', async () => {
    const read = vi.fn(async (): Promise<CliUsageRead> => ({ status: 'hidden' }))
    const { svc, o } = make(read)
    svc.sync()
    await vi.advanceTimersByTimeAsync(0)
    expect(svc.get().status).toBe('hidden')
    o.enabled = false
    svc.sync()
    expect(svc.get().status).toBe('off')
    await svc.refresh(true)
    expect(read).toHaveBeenCalledTimes(1)
    o.enabled = true
    svc.sync()
    await vi.advanceTimersByTimeAsync(0)
    expect(read).toHaveBeenCalledTimes(2)
    svc.shutdown()
  })
})

describe('readAgyUsage', () => {
  const run = (ok: boolean, out: string, err = '') => async () => ({ ok, out, err })
  it('takes the account from agy login --status', async () => {
    const usage = JSON.stringify({ command: { data: { groups: [{ name: 'Gemini', buckets: [{ window: '5h', remaining_fraction: 0.5 }] }] } } })
    const both = (who: string) => async (_e: string, args: string[]) => ({ ok: true, out: args[0] === 'usage' ? usage : who, err: '' })
    expect(await readAgyUsage('agy', {}, both('Signed in as me@example.com (Google OAuth).'))).toMatchObject({ status: 'ok', email: 'me@example.com' })
    expect(await readAgyUsage('agy', {}, both('unknown command'))).toMatchObject({ status: 'ok', email: '' })
  })

  it('tells signed out apart from other failures', async () => {
    expect(await readAgyUsage('agy', {}, run(false, '', 'Error: Please sign in to continue'))).toEqual({ status: 'signedOut' })
    await expect(readAgyUsage('agy', {}, run(false, '', 'network unreachable\nmore'))).rejects.toThrow('network unreachable')
    await expect(readAgyUsage('agy', {}, run(true, '{"command":{"data":{"groups":[]}}}'))).rejects.toThrow()
  })
})
