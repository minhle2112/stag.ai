import { create } from 'zustand'
import { agentKind } from '@shared/types'
import { t } from '../i18n'
import { useAgents } from './agents'
import { useBrowser } from './browser'
import { useUi } from './ui'
import { useWorkspaces } from './workspaces'

/**
 * Khung bên phải (kiểu Claude Desktop): một dải tab chung cho Thay đổi, trang web, file, terminal, Máy tính. Mã tab:
 * `changes`, `computer`, `files:<n>` (mỗi tab một file), `web:<id tab browser>`, `term:<id agent terminal>`. Tab web và
 * terminal có thật ở main (store browser / agents), ở đây chỉ giữ thứ tự; ba loại kia chỉ có ở đây.
 */
export type PaneType = 'changes' | 'web' | 'files' | 'term' | 'computer'

export interface FileTab {
  /** File đang mở (đường dẫn '/' từ gốc workspace); null = chưa chọn file. */
  rel: string | null
  /** Dòng cần cuộn tới; `at` đổi mỗi lần yêu cầu để bấm lại cùng một dòng vẫn cuộn. */
  goto?: { line: number; at: number }
}

export interface DockWs {
  order: string[]
  /** Tab đang xem. `web` = tab đang hoạt động của browser (main quyết định tab nào). */
  active: string | null
  files: Record<string, FileTab>
}

const KEY = 'stag.dock'
const EMPTY: DockWs = { order: [], active: null, files: {} }

function read(): Record<string, DockWs> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Record<string, Partial<DockWs>> | null
    const out: Record<string, DockWs> = {}
    for (const [id, d] of Object.entries(v ?? {})) out[id] = { order: Array.isArray(d.order) ? d.order : [], active: d.active ?? null, files: d.files ?? {} }
    return out
  } catch {
    return {}
  }
}

export const paneType = (key: string): PaneType => key.split(':')[0] as PaneType

/** Thứ tự tab đang có thật: giữ thứ tự đã nhớ, tab web / terminal mới thêm vào cuối. */
export function dockKeys(d: DockWs | undefined, webIds: readonly string[], termIds: readonly string[]): string[] {
  const live = new Set([...webIds.map((x) => `web:${x}`), ...termIds.map((x) => `term:${x}`)])
  const kept = (d?.order ?? []).filter((k) => live.has(k) || !/^(web|term):/.test(k))
  return [...kept, ...[...live].filter((k) => !kept.includes(k))]
}

/**
 * Tab đang xem, dạng mã đầy đủ; tab đã nhớ không còn thì lấy tab cuối. null = màn hình trống. Không tự rơi vào terminal:
 * hiện tab terminal là mở shell, chỉ làm khi người dùng chọn đúng tab đó.
 */
export function activeKey(active: string | null, keys: readonly string[], webActive: string | null): string | null {
  if (active === 'web' || active?.startsWith('web:')) {
    const k = `web:${webActive}`
    if (keys.includes(k)) return k
  } else if (active && keys.includes(active)) return active
  return keys.filter((k) => !k.startsWith('term:')).at(-1) ?? null
}

interface DockStore {
  byWs: Record<string, DockWs>
  /** Cột thông tin phiên (nút danh sách trên thanh tiêu đề). */
  info: boolean
  setInfo: (info: boolean) => void
}

const INFO_KEY = 'stag.info'

export const useDock = create<DockStore>((set) => ({
  byWs: read(),
  info: localStorage.getItem(INFO_KEY) === '1',
  setInfo: (info) => {
    localStorage.setItem(INFO_KEY, info ? '1' : '0')
    set({ info })
  }
}))

function patch(wsId: string, fn: (d: DockWs) => Partial<DockWs>): void {
  const cur = useDock.getState().byWs[wsId] ?? EMPTY
  const byWs = { ...useDock.getState().byWs, [wsId]: { ...cur, ...fn(cur) } }
  useDock.setState({ byWs })
  try {
    localStorage.setItem(KEY, JSON.stringify(byWs))
  } catch {
    // Không lưu được thì lần sau mở lại từ đầu.
  }
}

const terminalsOf = (wsId: string): string[] => (useAgents.getState().byWs[wsId]?.agents ?? []).filter((a) => agentKind(a) === 'terminal').map((a) => a.id)

/** Mọi tab và tab đang xem của workspace, lúc này. */
export function dockNow(wsId: string): { keys: string[]; active: string | null } {
  const d = useDock.getState().byWs[wsId]
  const web = useBrowser.getState().byWs[wsId]
  const keys = dockKeys(d, web?.tabs.map((t) => t.id) ?? [], terminalsOf(wsId))
  return { keys, active: activeKey(d?.active ?? null, keys, web?.activeTabId ?? null) }
}

/** Terminal vừa được người dùng chọn: TerminalPane lấy con trỏ khi hiện ra. Không có yêu cầu thì không giành con trỏ. */
let focusWanted = { key: '', at: 0 }
export const wantsFocus = (agentId: string): boolean => focusWanted.key === `term:${agentId}` && Date.now() - focusWanted.at < 1000

/** Chọn một tab (chưa có thì thêm vào cuối) và mở khung bên. `quiet`: không phải người dùng bấm nên không lấy con trỏ. */
export function openPane(wsId: string, key: string, quiet = false): void {
  focusWanted = { key: quiet ? '' : key, at: Date.now() }
  const { keys } = dockNow(wsId)
  patch(wsId, () => ({ order: keys.includes(key) || key === 'web' ? keys : [...keys, key], active: key }))
  if (key.startsWith('web:')) void window.stag.browser.activate(wsId, key.slice(4))
  useUi.getState().setDockOpen(true)
}

const newFilesKey = (keys: readonly string[]): string => {
  let n = 1
  while (keys.includes(`files:${n}`)) n++
  return `files:${n}`
}

/** Tab Files trống mới. */
export function openFiles(wsId: string): void {
  const key = newFilesKey(dockNow(wsId).keys)
  patch(wsId, (d) => ({ files: { ...d.files, [key]: { rel: null } } }))
  openPane(wsId, key)
}

/** Đổi file đang mở của một tab Files (bấm trong cây file của tab đó). */
export function setFile(wsId: string, key: string, rel: string | null, line?: number): void {
  patch(wsId, (d) => ({ files: { ...d.files, [key]: { rel, ...(line ? { goto: { line, at: Date.now() } } : {}) } } }))
}

/** Mở một file từ nơi khác (hội thoại, Ctrl+K, Thay đổi): tab đang mở file đó, không có thì tab Files trống, không nữa thì tab mới. */
export function openFile(wsId: string, rel: string, line?: number): void {
  const { keys } = dockNow(wsId)
  const files = useDock.getState().byWs[wsId]?.files ?? {}
  const mine = keys.filter((k) => paneType(k) === 'files')
  const key = mine.find((k) => files[k]?.rel?.toLowerCase() === rel.toLowerCase()) ?? mine.find((k) => !files[k]?.rel) ?? newFilesKey(keys)
  setFile(wsId, key, rel, line)
  openPane(wsId, key)
}

/** Tab web: `fresh` hoặc chưa có trang nào thì mở trang trống mới. */
export async function openWeb(wsId: string, fresh = false): Promise<void> {
  // Có trang rồi mới chuyển tab: chuyển trước thì khung hiện tạm một tab khác.
  if (!useBrowser.getState().byWs[wsId]) await useBrowser.getState().load(wsId)
  if (fresh || !useBrowser.getState().byWs[wsId]?.tabs.length) await window.stag.browser.newTab(wsId)
  openPane(wsId, 'web')
}

/** Terminal mới ở thư mục của chỗ đang xem (gốc workspace hoặc project). */
export async function openTerminal(wsId: string): Promise<void> {
  const id = await useAgents.getState().createTerminal(wsId)
  openPane(wsId, `term:${id}`)
}

/** Mở một loại tab: menu "+" (`fresh`: luôn thêm tab mới với web / file / terminal) và phím tắt (dùng lại tab đang có). */
export async function openType(wsId: string, type: PaneType, fresh = false): Promise<void> {
  if (type === 'changes' || type === 'computer') return openPane(wsId, type)
  if (type === 'web') return openWeb(wsId, fresh)
  const { keys } = dockNow(wsId)
  const last = keys.filter((k) => paneType(k) === type).at(-1)
  if (!fresh && last) return openPane(wsId, last)
  if (type === 'files') return openFiles(wsId)
  return openTerminal(wsId)
}

/** Phím tắt: đang xem đúng loại đó thì đóng khung bên, không thì mở. */
export function toggleType(type: PaneType): void {
  const wsId = useWorkspaces.getState().activeId
  if (!wsId) return
  const cur = useUi.getState().dockOpen() ? dockNow(wsId).active : null
  if (cur && paneType(cur) === type) useUi.getState().setDockOpen(false)
  else void openType(wsId, type)
}

/** Đóng một tab: web đóng trang, terminal tắt và bỏ hẳn (shell đang chạy thì hỏi trước). Đang xem tab đó thì chuyển sang tab cạnh nó. */
export async function closePane(wsId: string, key: string): Promise<void> {
  const { keys, active } = dockNow(wsId)
  const i = keys.indexOf(key)
  if (i < 0) return
  const id = key.slice(5)
  const w = key.startsWith('term:') ? useAgents.getState().byWs[wsId] : undefined
  if (w?.running[id] && !window.confirm(t('agents.menu.deleteTerminalAsk', { name: w.agents.find((a) => a.id === id)?.name ?? '' }))) return
  const rest = keys.filter((k) => k !== key)
  if (active === key) {
    const next = rest[Math.min(i, rest.length - 1)] ?? null
    if (next?.startsWith('web:')) void window.stag.browser.activate(wsId, next.slice(4))
    patch(wsId, () => ({ active: next }))
  }
  patch(wsId, (d) => {
    const files = { ...d.files }
    delete files[key]
    return { order: rest, files }
  })
  if (key.startsWith('web:')) await window.stag.browser.closeTab(wsId, key.slice(4))
  else if (w)
    try {
      await useAgents.getState().remove(wsId, id)
    } catch (e) {
      window.alert(String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    }
}
