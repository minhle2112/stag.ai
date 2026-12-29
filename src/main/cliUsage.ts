import { spawn } from 'node:child_process'
import { ipcMain } from 'electron'
import { IPC } from '@shared/ipc'
import { t } from '@shared/i18n'
import { CLI_USAGE_IDS, codexPlan, emptyCliUsage, parseAgyUsage, parseCodexUsage, type CliUsageId, type CliUsageRead, type CliUsageState } from '@shared/cliUsage'
import { runCli } from './adapters'
import { agyLogin } from './antigravity'
import { spawnSpec } from './externalAdapters'

/** Mỗi lần hỏi mở một tiến trình CLI (1–3 giây) nên thưa hơn usage Claude. */
const POLL_MS = 5 * 60_000
/** Hỏi lỗi khi chưa có số nào: thử lại sớm thay vì chờ hết chu kỳ. */
const RETRY_MS = [20_000, 60_000]
const POKE_DELAY_MS = 15_000
const MIN_GAP_MS = 60_000
const TIMEOUT_MS = 30_000

type Json = Record<string, unknown>
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Hỏi tài khoản + hạn mức qua một `codex app-server` chạy tạm. Không mở thread, không gọi model. */
export function readCodexUsage(exe: string, env: NodeJS.ProcessEnv, timeout = TIMEOUT_MS): Promise<CliUsageRead> {
  const spec = spawnSpec(exe, ['app-server'], env)
  const raw = typeof spec.args === 'string'
  return new Promise((resolve, reject) => {
    const proc = spawn(spec.command, raw ? [spec.args as string] : (spec.args as string[]), {
      env,
      windowsHide: true,
      windowsVerbatimArguments: raw,
      stdio: ['pipe', 'pipe', 'ignore']
    })
    let buf = ''
    let done = false
    let account: Json = {}
    const end = (r: CliUsageRead | Error): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      // Đóng stdin là app-server tự thoát (kể cả khi chạy qua cmd.exe).
      proc.stdin.end()
      proc.kill()
      if (r instanceof Error) reject(r)
      else resolve(r)
    }
    const timer = setTimeout(() => end(new Error(t('usage.cli.timeout'))), timeout)
    const send = (o: Json): void => void proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n')
    const onReply = (m: Json): void => {
      if (m.id !== 1 && m.id !== 2 && m.id !== 3) return
      if (m.error || !isObj(m.result)) {
        const msg = isObj(m.error) && typeof m.error.message === 'string' ? m.error.message : ''
        if (/authentication required/i.test(msg)) return end({ status: 'signedOut' })
        return end(new Error(msg.slice(0, 200) || t('usage.error.unknown')))
      }
      if (m.id === 1) {
        send({ method: 'initialized' })
        send({ id: 2, method: 'account/read', params: {} })
      } else if (m.id === 2) {
        // Không có tài khoản: chưa đăng nhập, hoặc đang dùng nhà cung cấp khác (không cần đăng nhập OpenAI).
        if (!isObj(m.result.account)) return end({ status: m.result.requiresOpenaiAuth === false ? 'hidden' : 'signedOut' })
        account = m.result.account
        // Đăng nhập bằng API key: trả theo lượt dùng, không có hạn mức theo gói.
        if (account.type !== 'chatgpt') return end({ status: 'hidden' })
        send({ id: 3, method: 'account/rateLimits/read' })
      } else {
        const groups = parseCodexUsage(m.result)
        if (!groups) return end(new Error(t('usage.cli.unreadable')))
        end({ status: 'ok', groups, email: typeof account.email === 'string' ? account.email : '', plan: codexPlan(account.planType) })
      }
    }
    proc.stdin.on('error', () => undefined)
    proc.on('error', (e) => end(e))
    proc.on('exit', (code) => end(new Error(t('usage.cli.exit', { code: String(code) }))))
    proc.stdout.setEncoding('utf8')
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
        if (isObj(m) && !done) onReply(m)
      }
    })
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'stag', title: 'stag.ai', version: '1' } } })
  })
}

/** `agy usage --output-format json`: lệnh có sẵn của Antigravity CLI, không mở hội thoại. */
export async function readAgyUsage(exe: string, env: NodeJS.ProcessEnv, run: typeof runCli = runCli): Promise<CliUsageRead> {
  // `agy usage` không cho biết tài khoản; `agy login --status` in "Signed in as <email> (…)". Bản cũ không có thì bỏ trống.
  const [r, who] = await Promise.all([run(exe, ['usage', '--output-format', 'json'], env, TIMEOUT_MS), run(exe, ['login', '--status'], env, TIMEOUT_MS)])
  let raw: unknown = null
  try {
    raw = JSON.parse(r.out)
  } catch {
    // không phải JSON: xem như lỗi bên dưới
  }
  const groups = parseAgyUsage(raw)
  if (groups) return { status: 'ok', groups, email: /signed in as (\S+@\S+)/i.exec(who.out)?.[1] ?? '', plan: '' }
  if (agyLogin(`${r.out}\n${r.err}`, false).state === 'out') return { status: 'signedOut' }
  const first = r.err.split(/\r?\n/).map((l) => l.trim()).find(Boolean)
  throw new Error(!r.ok && first ? first.slice(0, 200) : t('usage.cli.unreadable'))
}

export interface CliUsageDeps {
  /** Bật trong Cài đặt → Chung, và adapter đang bật. */
  enabled: () => boolean
  read: () => Promise<CliUsageRead>
  changed: (s: CliUsageState) => void
  now?: () => number
}

/** Hạn mức một CLI: hỏi lúc mở app, hỏi đều, và sau khi agent loại đó hết lượt. Dạng giống ClaudeUsageService. */
export class CliUsageService {
  private state = emptyCliUsage('loading')
  private timer: NodeJS.Timeout | null = null
  private soon: NodeJS.Timeout | null = null
  private inflight: Promise<void> | null = null
  private lastAttempt = 0
  private fails = 0
  private now: () => number

  constructor(private deps: CliUsageDeps) {
    this.now = deps.now ?? Date.now
  }

  get(): CliUsageState {
    return this.state
  }

  sync(): void {
    if (!this.deps.enabled()) {
      this.shutdown()
      if (this.state.status !== 'off') this.set(emptyCliUsage('off'))
      return
    }
    if (this.timer) return
    if (this.state.status === 'off') this.set(emptyCliUsage('loading'))
    this.timer = setInterval(() => void this.refresh(), POLL_MS)
    this.timer.unref?.()
    void this.refresh(true)
  }

  /** Một agent loại này vừa hết lượt: hỏi lại sau ít giây. */
  poke(): void {
    this.later(POKE_DELAY_MS, false)
  }

  refresh(force = false): Promise<void> {
    if (!this.deps.enabled()) return Promise.resolve()
    if (this.inflight) return this.inflight
    if (!force && this.now() - this.lastAttempt < MIN_GAP_MS) return Promise.resolve()
    this.lastAttempt = this.now()
    this.inflight = this.run().finally(() => (this.inflight = null))
    return this.inflight
  }

  /** Vừa đăng nhập / đăng xuất: lần đang hỏi (nếu có) dùng tài khoản cũ, chờ nó xong rồi hỏi lại. */
  async reload(): Promise<void> {
    await this.inflight
    await this.refresh(true)
  }

  shutdown(): void {
    if (this.timer) clearInterval(this.timer)
    if (this.soon) clearTimeout(this.soon)
    this.timer = this.soon = null
  }

  private later(ms: number, force: boolean): void {
    if (!this.timer || this.soon) return
    this.soon = setTimeout(() => {
      this.soon = null
      void this.refresh(force)
    }, ms)
    this.soon.unref?.()
  }

  private set(s: CliUsageState): void {
    this.state = s
    this.deps.changed(s)
  }

  private async run(): Promise<void> {
    try {
      const r = await this.deps.read()
      if (!this.deps.enabled()) return
      this.fails = 0
      this.set(r.status === 'ok' ? { ...r, fetchedAt: this.now() } : emptyCliUsage(r.status))
    } catch (e) {
      if (!this.deps.enabled()) return
      const error = e instanceof Error ? e.message : t('usage.error.unknown')
      // Giữ số lần trước (nếu có), chỉ báo lỗi.
      this.set({ ...this.state, status: this.state.groups.length ? 'ok' : 'error', error })
      if (!this.state.groups.length && this.fails < RETRY_MS.length) this.later(RETRY_MS[this.fails++], true)
    }
  }
}

export function registerCliUsageIpc(svcs: Record<CliUsageId, CliUsageService>): void {
  const of = (id: unknown): CliUsageService => {
    if (!CLI_USAGE_IDS.includes(id as CliUsageId)) throw new Error('Unknown usage source')
    return svcs[id as CliUsageId]
  }
  ipcMain.handle(IPC.cliUsageGet, (_e, id: unknown) => of(id).get())
  ipcMain.handle(IPC.cliUsageRefresh, async (_e, id: unknown) => {
    await of(id).refresh(true)
    return of(id).get()
  })
}
