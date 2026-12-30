/** Trang này là cửa sổ riêng của một khung tab (main/index.ts, openPaneWindow); null = cửa sổ chính. */
export interface PaneRef {
  wsId: string
  id: string
}

export function parsePane(hash: string | undefined): PaneRef | null {
  const [, wsId, id] = /^#pane=([^|]+)\|(.+)$/.exec(decodeURIComponent(hash ?? '')) ?? []
  return wsId && id ? { wsId, id } : null
}

export const PANE = parsePane(globalThis.location?.hash)

// ---------- cửa sổ riêng nhờ cửa sổ chính làm (Cài đặt, ô chat của agent chỉ có ở đó) ----------

export type MainAsk =
  | { type: 'settings'; section?: string; focus?: unknown }
  | { type: 'agent'; wsId: string; agentId: string }
  /** Mở khung bên của workspace, con trỏ vào tab `key` nếu là terminal. */
  | { type: 'dock'; wsId: string; key: string | null }
  | { type: 'deliver'; wsId: string; agentId: string; args: unknown[] }

interface Wire {
  id: string
  ask?: MainAsk
  answer?: unknown
}

/** Gửi tin vào một ô đang nghỉ phải chờ phiên lên. */
const WAIT_MS = 60_000
const bus = !globalThis.location ? null : new BroadcastChannel('stag.panes')
const waiting = new Map<string, (v: unknown) => void>()
let handler: ((ask: MainAsk) => unknown) | null = null

if (bus)
  bus.onmessage = async (e: MessageEvent<Wire>) => {
    const { id, ask, answer } = e.data
    if (!ask) {
      waiting.get(id)?.(answer)
      waiting.delete(id)
    } else if (handler) bus.postMessage({ id, answer: await Promise.resolve(handler(ask)).catch(() => undefined) } satisfies Wire)
  }

/** Nhờ cửa sổ chính; undefined = nó không trả lời hoặc làm không được. */
export function askMain(ask: MainAsk): Promise<unknown> {
  const id = crypto.randomUUID()
  if (ask.type !== 'deliver') window.stag.pane.focus('', null)
  return new Promise((done) => {
    waiting.set(id, done)
    setTimeout(() => waiting.delete(id) && done(undefined), WAIT_MS)
    bus?.postMessage({ id, ask } satisfies Wire)
  })
}

export const onMainAsk = (fn: (ask: MainAsk) => unknown): void => void (handler = fn)
