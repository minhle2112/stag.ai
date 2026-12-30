import { create } from 'zustand'
import { agentKind } from '@shared/types'
import { sideId, type ChatSendRequest } from '@shared/chat'
import { t } from '../i18n'
import { useAgents } from './agents'
import { useBrowser } from './browser'
import { useChat } from './chat'
import { useUi } from './ui'
import { useWorkspaces } from './workspaces'

/**
 * Khung bên phải (kiểu Claude Desktop): một dải tab chung cho Thay đổi, trang web, file, terminal, Máy tính. Mã tab:
 * `changes`, `computer`, `files:<n>` (mỗi tab một file), `side:<id agent>` (side chat, /btw), `web:<id tab browser>`,
 * `term:<id agent terminal>`. Tab web và
 * terminal có thật ở main (store browser / agents), ở đây chỉ giữ thứ tự; ba loại kia chỉ có ở đây.
 */
export type PaneType = 'changes' | 'web' | 'files' | 'term' | 'computer' | 'side'

/** Một nửa của tab Files. */
export interface FileHalf {
  /** File đang mở (đường dẫn '/' từ gốc workspace); null = chưa chọn file. */
  rel: string | null
  /** Dòng cần cuộn tới; `at` đổi mỗi lần yêu cầu để bấm lại cùng một dòng vẫn cuộn. */
  goto?: { line: number; at: number }
}

/** Tab Files: một file, hoặc chia đôi thành hai nửa (`split` = nửa phải / dưới). */
export interface FileTab extends FileHalf {
  split?: FileHalf
  /** Nửa đang chọn: file bấm trong cây mở vào đây. */
  side?: Side
  /** Phần của nửa đầu (0…1), mặc định chia đều. */
  ratio?: number
}
export type Side = 0 | 1

export const SPLIT_RATIO = { min: 0.2, max: 0.8 }
export const sideOf = (t: FileTab | undefined): Side => (t?.split && t.side ? 1 : 0)
export const halfOf = (t: FileTab | undefined, side: Side): FileHalf | undefined => (side ? t?.split : t)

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
    for (const [id, d] of Object.entries(v ?? {})) {
      // Side chat không sống qua lần chạy: nhánh hội thoại của nó mất khi app tắt.
      const side = (k: unknown): boolean => typeof k === 'string' && k.startsWith('side:')
      out[id] = { order: Array.isArray(d.order) ? d.order.filter((k) => !side(k)) : [], active: side(d.active) ? null : (d.active ?? null), files: d.files ?? {} }
    }
    return out
  } catch {
    return {}
  }
}

export const paneType = (key: string): PaneType => key.split(':')[0] as PaneType

/** Thứ tự tab đang có thật: giữ thứ tự đã nhớ, tab web / terminal mới thêm vào cuối. */
export function dockKeys(d: DockWs | undefined, webIds: readonly string[], termIds: readonly string[], agentIds?: readonly string[]): string[] {
  const live = new Set([...webIds.map((x) => `web:${x}`), ...termIds.map((x) => `term:${x}`)])
  // Side chat của agent đã xoá thì bỏ.
  const gone = (k: string): boolean => k.startsWith('side:') && !!agentIds && !agentIds.includes(k.slice(5))
  const kept = (d?.order ?? []).filter((k) => live.has(k) || !(/^(web|term):/.test(k) || gone(k)))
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
  const keys = dockKeys(d, web?.tabs.map((t) => t.id) ?? [], terminalsOf(wsId), useAgents.getState().byWs[wsId]?.agents.map((a) => a.id))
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

const patchTab = (wsId: string, key: string, fn: (t: FileTab) => FileTab): void => patch(wsId, (d) => ({ files: { ...d.files, [key]: fn(d.files[key] ?? { rel: null }) } }))

/** Đổi file đang mở của một tab Files (bấm trong cây file của tab đó); đang chia đôi thì đổi ở nửa `side`, mặc định nửa đang chọn. */
export function setFile(wsId: string, key: string, rel: string | null, line?: number, side?: Side): void {
  patchTab(wsId, key, (t) => {
    const half: FileHalf = { rel, ...(line ? { goto: { line, at: Date.now() } } : {}) }
    const at = side ?? sideOf(t)
    if (!t.split) return half
    const { goto: _old, ...rest } = t
    return at ? { ...t, split: half, side: 1 } : { ...rest, ...half, side: 0 }
  })
}

/** Chia đôi: nửa mới trống và được chọn, chờ bấm một file trong cây. */
export function splitFiles(wsId: string, key: string): void {
  patchTab(wsId, key, (t) => (t.split ? t : { ...t, split: { rel: null }, side: 1 }))
}

/** Đóng một nửa, nửa còn lại chiếm cả tab. */
export function closeHalf(wsId: string, key: string, side: Side): void {
  patchTab(wsId, key, (t) => (t.split ? (side ? { rel: t.rel, ...(t.goto ? { goto: t.goto } : {}) } : t.split) : t))
}

/** Mở lại nửa vừa đóng, đúng bên cũ; nửa còn lại giữ file đang xem. */
export function reopenHalf(wsId: string, key: string, side: Side, half: FileHalf, ratio?: number): void {
  patchTab(wsId, key, (t) => {
    if (t.split) return t
    const other: FileHalf = { rel: t.rel, ...(t.goto ? { goto: t.goto } : {}) }
    return { ...(side ? other : half), split: side ? half : other, side, ...(ratio ? { ratio } : {}) }
  })
}

export function selectHalf(wsId: string, key: string, side: Side): void {
  const t = useDock.getState().byWs[wsId]?.files[key]
  if (t?.split && sideOf(t) !== side) patchTab(wsId, key, (x) => ({ ...x, side }))
}

export function setSplitRatio(wsId: string, key: string, ratio: number): void {
  patchTab(wsId, key, (t) => ({ ...t, ratio: Math.max(SPLIT_RATIO.min, Math.min(SPLIT_RATIO.max, ratio)) }))
}

/** Mở một file từ nơi khác (hội thoại, Ctrl+K, Thay đổi): tab (hoặc nửa tab) đang mở file đó, không có thì chỗ Files trống, không nữa thì tab mới. */
export function openFile(wsId: string, rel: string, line?: number): void {
  const { keys } = dockNow(wsId)
  const files = useDock.getState().byWs[wsId]?.files ?? {}
  const mine = keys.filter((k) => paneType(k) === 'files')
  const find = (ok: (r: string | null | undefined) => boolean): { key: string; side: Side } | undefined => {
    for (const key of mine) for (const side of [0, 1] as const) if ((!side || files[key]?.split) && ok(halfOf(files[key], side)?.rel)) return { key, side }
    return undefined
  }
  const { key, side } = find((r) => r?.toLowerCase() === rel.toLowerCase()) ?? find((r) => !r) ?? { key: newFilesKey(keys), side: 0 as Side }
  setFile(wsId, key, rel, line, side)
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

/** Side chat (/btw) của một agent, kèm câu hỏi đầu nếu có. Nhánh hội thoại chỉ tách lúc hỏi câu đầu tiên. */
export function openSide(wsId: string, agentId: string, ask?: Pick<ChatSendRequest, 'text' | 'images' | 'docs'>): void {
  const id = sideId(agentId)
  useChat.getState().ensure(id)
  useChat.getState().clearError(id)
  openPane(wsId, id)
  if (ask) void useChat.getState().send(id, ask.text, ask.images, ask.docs)
}

/** Mở một loại tab: menu "+" (`fresh`: luôn thêm tab mới với web / file / terminal) và phím tắt (dùng lại tab đang có). */
export async function openType(wsId: string, type: PaneType, fresh = false): Promise<void> {
  if (type === 'changes' || type === 'computer') return openPane(wsId, type)
  if (type === 'side') return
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

/** Kéo tab tới vị trí `to` trong dải (tính sau khi đã nhấc nó ra). */
export function movePane(wsId: string, key: string, to: number): void {
  const { keys } = dockNow(wsId)
  if (!keys.includes(key)) return
  const order = keys.filter((k) => k !== key)
  order.splice(Math.max(0, Math.min(order.length, to)), 0, key)
  patch(wsId, () => ({ order }))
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
  if (key.startsWith('side:')) await window.stag.chat.sideClose(id)
  else if (key.startsWith('web:')) await window.stag.browser.closeTab(wsId, key.slice(4))
  else if (w)
    try {
      await useAgents.getState().remove(wsId, id)
    } catch (e) {
      window.alert(String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    }
}
