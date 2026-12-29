import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CliLoginState } from '@shared/cliLogin'
import type { CliAdapterId } from '@shared/types'

vi.mock('electron', () => ({ ipcMain: { handle: () => {} }, app: { getPath: () => '' } }))
const { CliLoginService, loginError, loginUrl } = await import('./cliLogin')

class FakeProc extends EventEmitter {
  stdin = new PassThrough()
  stdout = new PassThrough()
  stderr = new PassThrough()
  exitCode: number | null = null
  kill = vi.fn(() => true)
  typed = ''
  constructor() {
    super()
    this.stdin.on('data', (d) => (this.typed += String(d)))
  }
  close(code: number): void {
    this.exitCode = code
    this.emit('close', code)
  }
}

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 5))

function make(opts: { run?: { ok: boolean; out: string; err: string }; timeoutMs?: number; launch?: () => Promise<never> } = {}) {
  const procs: FakeProc[] = []
  const states: CliLoginState[] = []
  const args: string[][] = []
  const open = vi.fn()
  const reload = vi.fn(async () => {})
  const run = vi.fn(async () => opts.run ?? { ok: true, out: '', err: '' })
  const svc = new CliLoginService({
    launch: opts.launch ?? (async () => ({ exe: 'C:/x/cli.exe', env: {} })),
    open,
    reload,
    changed: (_id: CliAdapterId, s) => states.push(s),
    run,
    spawn: ((_c: string, a: string[]) => {
      args.push(a)
      const p = new FakeProc()
      procs.push(p)
      return p
    }) as never,
    timeoutMs: opts.timeoutMs
  })
  return { svc, procs, states, args, open, reload, run }
}

afterEach(() => vi.restoreAllMocks())

describe('loginUrl / loginError', () => {
  it('waits for the whole address', () => {
    expect(loginUrl('visit:\nhttps://claude.ai/oauth/auth')).toBeNull()
    expect(loginUrl('visit:\nhttps://claude.ai/oauth/authorize?a=1\nPaste')).toBe('https://claude.ai/oauth/authorize?a=1')
    expect(loginUrl('visit http://evil.test/x \n')).toBeNull()
  })
  it('keeps the readable line', () => {
    expect(loginError('E1229 16:07:29.169567       1 unified_oauth.go:278] failed\nError: token exchange failed\n')).toBe('token exchange failed')
  })
})

describe('CliLoginService', () => {
  it('Claude: shows the page, passes the pasted code on, reloads the account when done', async () => {
    const m = make()
    await m.svc.signIn('claude')
    expect(m.args[0]).toEqual(['auth', 'login'])
    m.procs[0].stdout.write('Opening browser…\nvisit:\nhttps://claude.ai/oauth/authorize?a=1\nPaste code here > ')
    await tick()
    expect(m.svc.get('claude')).toEqual({ phase: 'waiting', hasPage: true, takesCode: true })
    // CLI đã tự mở trình duyệt: app không mở thêm một tab.
    expect(m.open).not.toHaveBeenCalled()
    m.svc.openPage('claude')
    expect(m.open).toHaveBeenCalledWith('https://claude.ai/oauth/authorize?a=1')
    m.svc.submitCode('claude', '  abc#def \n')
    m.svc.submitCode('claude', 'two\nlines')
    await tick()
    expect(m.procs[0].typed).toBe('abc#def\n')
    m.procs[0].close(0)
    await tick()
    expect(m.reload).toHaveBeenCalledTimes(1)
    expect(m.states.map((s) => s.phase)).toEqual(['starting', 'waiting', 'finishing', 'idle'])
    expect(m.svc.get('claude').error).toBeUndefined()
  })

  it('reports the CLI error, and a new attempt clears it', async () => {
    const m = make()
    await m.svc.signIn('antigravity')
    m.procs[0].stderr.write('Error: token exchange failed\n')
    await tick()
    m.procs[0].close(1)
    await tick()
    expect(m.svc.get('antigravity')).toMatchObject({ phase: 'idle', error: 'token exchange failed' })
    expect(m.reload).not.toHaveBeenCalled()
    await m.svc.signIn('antigravity')
    expect(m.svc.get('antigravity').error).toBeUndefined()
  })

  it('cancel stops the CLI without an error, and its late exit changes nothing', async () => {
    const m = make()
    await m.svc.signIn('claude')
    m.svc.cancel('claude')
    expect(m.procs[0].kill).toHaveBeenCalled()
    await tick()
    const n = m.states.length
    m.procs[0].close(0)
    await tick()
    expect(m.states).toHaveLength(n)
    expect(m.svc.get('claude')).toMatchObject({ phase: 'idle' })
    expect(m.reload).not.toHaveBeenCalled()
  })

  it('gives up after the time limit; a double click starts one CLI', async () => {
    const m = make({ timeoutMs: 20 })
    await Promise.all([m.svc.signIn('claude'), m.svc.signIn('claude')])
    expect(m.procs).toHaveLength(1)
    await new Promise((r) => setTimeout(r, 40))
    expect(m.procs[0].kill).toHaveBeenCalled()
    expect(m.svc.get('claude').error).toBeTruthy()
  })

  it('shows why the CLI could not start', async () => {
    const m = make({ launch: async () => Promise.reject(new Error('no claude')) })
    await m.svc.signIn('claude')
    expect(m.svc.get('claude')).toMatchObject({ phase: 'idle', error: 'no claude' })
  })

  it('Codex: opens the page from the app-server and waits for the completed notice', async () => {
    const m = make()
    await m.svc.signIn('codex')
    const p = m.procs[0]
    const reply = (o: unknown): boolean => p.stdout.write(JSON.stringify(o) + '\n')
    reply({ id: 1, result: {} })
    await tick()
    expect(p.typed).toContain('"account/login/start"')
    reply({ id: 2, result: { type: 'chatgpt', loginId: 'x', authUrl: 'https://auth.openai.com/oauth/authorize?a=1' } })
    await tick()
    expect(m.open).toHaveBeenCalledTimes(1)
    expect(m.svc.get('codex')).toEqual({ phase: 'waiting', hasPage: true, takesCode: false })
    reply({ method: 'account/login/completed', params: { loginId: 'x', success: true, error: null } })
    await tick()
    expect(m.reload).toHaveBeenCalledTimes(1)
    expect(m.svc.get('codex')).toMatchObject({ phase: 'idle' })
  })

  it('Codex: refused sign-in and non-https pages are errors', async () => {
    const m = make()
    await m.svc.signIn('codex')
    m.procs[0].stdout.write('{"id":2,"result":{"authUrl":"file:///C:/x.exe"}}\n')
    await tick()
    expect(m.open).not.toHaveBeenCalled()
    expect(m.svc.get('codex').error).toBeTruthy()
    await m.svc.signIn('codex')
    m.procs[1].stdout.write('{"method":"account/login/completed","params":{"success":false,"error":"denied"}}\n')
    await tick()
    expect(m.svc.get('codex').error).toBe('denied')
  })

  it('signs out with the CLI own command and reloads; a failure is shown', async () => {
    const m = make()
    await m.svc.signOut('claude')
    expect(m.run).toHaveBeenCalledWith('C:/x/cli.exe', ['auth', 'logout'], {}, expect.any(Number))
    expect(m.reload).toHaveBeenCalledTimes(1)
    expect(m.states.map((s) => s.phase)).toEqual(['signingOut', 'idle'])
    const bad = make({ run: { ok: false, out: '', err: 'Error: locked\n' } })
    await bad.svc.signOut('codex')
    expect(bad.svc.get('codex')).toMatchObject({ phase: 'idle', error: 'locked' })
  })
})
