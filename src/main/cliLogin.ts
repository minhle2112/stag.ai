import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { ipcMain } from 'electron'
import { CLI_LOGIN_IDS, IDLE_LOGIN, type CliLoginState } from '@shared/cliLogin'
import { IPC } from '@shared/ipc'
import { t } from '@shared/i18n'
import type { CliAdapterId } from '@shared/types'
import { runCli } from './adapters'
import { killTree } from './chat/session'
import { spawnSpec } from './externalAdapters'

/** Bỏ dở trong trình duyệt: tự huỷ sau chừng này, không để tiến trình CLI (và cổng nó nghe) treo mãi. */
const LOGIN_TIMEOUT_MS = 10 * 60_000
const LOGOUT_TIMEOUT_MS = 30_000

type Json = Record<string, unknown>
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Claude và agy tự mở trình duyệt và in kèm địa chỉ; Codex đi qua app-server (JSON-RPC), app mở trình duyệt. */
const LOGIN_ARGS: Record<CliAdapterId, string[]> = { claude: ['auth', 'login'], codex: ['app-server'], antigravity: ['login'] }
const LOGOUT_ARGS: Record<CliAdapterId, string[]> = { claude: ['auth', 'logout'], codex: ['logout'], antigravity: ['logout'] }

/** Địa chỉ https đầu tiên CLI in ra. Phải có khoảng trắng / xuống dòng theo sau: chữ về từng mẩu, địa chỉ có thể mới được nửa. */
export function loginUrl(output: string): string | null {
  return /https:\/\/[^\s"'<>]+(?=\s)/.exec(output)?.[0] ?? null
}

/** Dòng lỗi để hiện cho người dùng: dòng cuối có chữ, bỏ "Error:" và dòng log kiểu glog của agy. */
export function loginError(output: string): string {
  const lines = output
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^[IWEF]\d{4} \d\d:\d\d/.test(l))
  return (lines.at(-1) ?? '').replace(/^error:\s*/i, '').slice(0, 240)
}

export interface CliLoginDeps {
  launch: (id: CliAdapterId) => Promise<{ exe: string; env: NodeJS.ProcessEnv }>
  /** Mở trình duyệt của người dùng. */
  open: (url: string) => unknown
  /** Hỏi lại tài khoản sau khi đăng nhập / đăng xuất. */
  reload: (id: CliAdapterId) => Promise<void>
  changed: (id: CliAdapterId, s: CliLoginState) => void
  run?: typeof runCli
  spawn?: typeof spawn
  timeoutMs?: number
}

interface Attempt {
  proc: ChildProcessWithoutNullStreams | null
  url: string | null
  over: boolean
  timer?: NodeJS.Timeout
}

export class CliLoginService {
  private states = new Map<CliAdapterId, CliLoginState>()
  private attempts = new Map<CliAdapterId, Attempt>()

  constructor(private deps: CliLoginDeps) {}

  get(id: CliAdapterId): CliLoginState {
    return this.states.get(id) ?? IDLE_LOGIN
  }

  async signIn(id: CliAdapterId): Promise<void> {
    if (this.get(id).phase !== 'idle') return
    const a: Attempt = { proc: null, url: null, over: false }
    this.attempts.set(id, a)
    this.set(id, { ...IDLE_LOGIN, phase: 'starting' })
    try {
      const { exe, env } = await this.deps.launch(id)
      if (a.over) return
      const spec = spawnSpec(exe, LOGIN_ARGS[id], env)
      const raw = typeof spec.args === 'string'
      a.proc = (this.deps.spawn ?? spawn)(spec.command, raw ? [spec.args as string] : (spec.args as string[]), {
        env,
        windowsHide: true,
        windowsVerbatimArguments: raw,
        stdio: ['pipe', 'pipe', 'pipe']
      }) as ChildProcessWithoutNullStreams
    } catch (e) {
      return this.end(id, a, (e as Error).message)
    }
    a.timer = setTimeout(() => void this.end(id, a, t('usage.login.timeout')), this.deps.timeoutMs ?? LOGIN_TIMEOUT_MS)
    a.timer.unref?.()
    a.proc.stdin.on('error', () => undefined)
    a.proc.stdout.setEncoding('utf8')
    a.proc.stderr.setEncoding('utf8')
    a.proc.on('error', (e) => void this.end(id, a, e.message))
    if (id === 'codex') this.driveCodex(id, a, a.proc)
    else this.driveCli(id, a, a.proc)
  }

  /** Mã người dùng chép từ trang đăng nhập. */
  submitCode(id: CliAdapterId, code: string): void {
    const s = this.get(id)
    const text = code.trim()
    if (s.phase !== 'waiting' || !s.takesCode || !text || /[\r\n]/.test(text)) return
    this.attempts.get(id)?.proc?.stdin.write(`${text}\n`)
  }

  /** Mở lại trang đăng nhập (trình duyệt không tự mở, hoặc lỡ đóng tab). */
  openPage(id: CliAdapterId): void {
    const url = this.attempts.get(id)?.url
    if (url) void this.deps.open(url)
  }

  cancel(id: CliAdapterId): void {
    const a = this.attempts.get(id)
    if (a) void this.end(id, a, '')
  }

  async signOut(id: CliAdapterId): Promise<void> {
    if (this.get(id).phase !== 'idle') return
    this.set(id, { ...IDLE_LOGIN, phase: 'signingOut' })
    let error = ''
    try {
      const { exe, env } = await this.deps.launch(id)
      const r = await (this.deps.run ?? runCli)(exe, LOGOUT_ARGS[id], env, LOGOUT_TIMEOUT_MS)
      if (!r.ok) error = loginError(r.err) || loginError(r.out) || t('usage.error.unknown')
      await this.deps.reload(id)
    } catch (e) {
      error = (e as Error).message
    }
    this.set(id, error ? { ...IDLE_LOGIN, error } : IDLE_LOGIN)
  }

  shutdown(): void {
    for (const id of [...this.attempts.keys()]) this.cancel(id)
  }

  private set(id: CliAdapterId, s: CliLoginState): void {
    this.states.set(id, s)
    this.deps.changed(id, s)
  }

  private page(id: CliAdapterId, a: Attempt, url: string): void {
    a.url = url
    this.set(id, { phase: 'waiting', hasPage: true, takesCode: id === 'claude' })
  }

  /** `error` null = đăng nhập xong; '' = người dùng huỷ. Mỗi lần đăng nhập chỉ kết thúc một lần. */
  private async end(id: CliAdapterId, a: Attempt, error: string | null): Promise<void> {
    if (a.over) return
    a.over = true
    clearTimeout(a.timer)
    if (a.proc) {
      a.proc.stdin.end()
      if (a.proc.exitCode === null) killTree(a.proc)
    }
    this.attempts.delete(id)
    if (error === null) {
      this.set(id, { ...IDLE_LOGIN, phase: 'finishing' })
      await this.deps.reload(id).catch(() => undefined)
    }
    this.set(id, error ? { ...IDLE_LOGIN, error } : IDLE_LOGIN)
  }

  private driveCli(id: CliAdapterId, a: Attempt, proc: ChildProcessWithoutNullStreams): void {
    let out = ''
    let err = ''
    const read = (): void => {
      if (a.over || a.url) return
      const url = loginUrl(out) ?? loginUrl(err)
      if (url) this.page(id, a, url)
    }
    proc.stdout.on('data', (d: string) => {
      out = (out + d).slice(-20_000)
      read()
    })
    proc.stderr.on('data', (d: string) => {
      err = (err + d).slice(-20_000)
      read()
    })
    // 'close' chứ không 'exit': chờ đọc hết stderr để có dòng lỗi.
    proc.on('close', (code) => void this.end(id, a, code === 0 ? null : loginError(err) || t('usage.cli.exit', { code: String(code) })))
  }

  private driveCodex(id: CliAdapterId, a: Attempt, proc: ChildProcessWithoutNullStreams): void {
    const send = (o: Json): void => void proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n')
    const fail = (msg: unknown): void => void this.end(id, a, (typeof msg === 'string' && msg.slice(0, 240)) || t('usage.error.unknown'))
    const onMessage = (m: Json): void => {
      if (m.id === 1 || m.id === 2) {
        if (m.error || !isObj(m.result)) return fail(isObj(m.error) ? m.error.message : '')
        if (m.id === 1) {
          send({ method: 'initialized' })
          send({ id: 2, method: 'account/login/start', params: { type: 'chatgpt' } })
          return
        }
        const url = typeof m.result.authUrl === 'string' ? m.result.authUrl : ''
        if (!url.startsWith('https://')) return fail('')
        this.page(id, a, url)
        void this.deps.open(url)
      } else if (m.method === 'account/login/completed' && isObj(m.params)) {
        if (m.params.success === true) void this.end(id, a, null)
        else fail(m.params.error)
      }
    }
    let buf = ''
    proc.stdout.on('data', (d: string) => {
      buf += d
      let i: number
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i)
        buf = buf.slice(i + 1)
        let m: unknown
        try {
          m = JSON.parse(line)
        } catch {
          continue
        }
        if (isObj(m) && !a.over) onMessage(m)
      }
    })
    proc.stderr.resume()
    proc.on('close', (code) => void this.end(id, a, t('usage.cli.exit', { code: String(code) })))
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'stag', title: 'stag.ai', version: '1' } } })
  }
}

export function registerCliLoginIpc(svc: CliLoginService, runningAgents: (id: CliAdapterId) => number): void {
  const of = (id: unknown): CliAdapterId => {
    if (!CLI_LOGIN_IDS.includes(id as CliAdapterId)) throw new Error('Unknown CLI')
    return id as CliAdapterId
  }
  ipcMain.handle(IPC.cliLoginGet, (_e, id: unknown) => svc.get(of(id)))
  ipcMain.handle(IPC.cliLoginRunning, (_e, id: unknown) => runningAgents(of(id)))
  ipcMain.handle(IPC.cliLoginSignIn, (_e, id: unknown) => svc.signIn(of(id)))
  ipcMain.handle(IPC.cliLoginCode, (_e, id: unknown, code: unknown) => svc.submitCode(of(id), String(code ?? '').slice(0, 4000)))
  ipcMain.handle(IPC.cliLoginOpen, (_e, id: unknown) => svc.openPage(of(id)))
  ipcMain.handle(IPC.cliLoginCancel, (_e, id: unknown) => svc.cancel(of(id)))
  ipcMain.handle(IPC.cliLoginSignOut, (_e, id: unknown) => svc.signOut(of(id)))
}
