import { create } from 'zustand'
import { agentKind } from '@shared/types'
import { sideId, type ChatSendRequest } from '@shared/chat'
import { t } from '../i18n'
import { useAgents } from './agents'
import { useBrowser } from './browser'
import { useChat } from './chat'
import { useChatUi } from './chatUi'
import { useUi } from './ui'
import { useWorkspaces } from './workspaces'
import { askMain, PANE } from '../paneWindow'
import { focusTerminal, leaveTerminal } from '../terminals'
import { CARRY_KEY, pack, unpack } from './carry'

/**
 * Khung bên (kiểu Claude Desktop): dải tab chung cho Thay đổi, trang web, file, terminal, Máy tính. Tab tách ra cửa sổ riêng
 * được: mỗi cửa sổ là một khung nữa. Mọi cửa sổ dùng chung bảng này qua localStorage. Mã tab:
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
  /** Nửa đầu nằm ở ngăn 1 thay vì ngăn 0 (xem slotOf). */
  flip?: boolean
  /** Cây file của riêng tab này: tab mở trống thì cây hiện sẵn và giữ nguyên sau khi chọn file. Vắng = theo lựa chọn chung. */
  tree?: boolean
  /** Tab xem tạm (chữ nghiêng): file bấm tiếp trong cây thay vào đúng tab này. */
  preview?: boolean
}
export type Side = 0 | 1

export const SPLIT_RATIO = { min: 0.2, max: 0.8 }
export const sideOf = (t: FileTab | undefined): Side => (t?.split && t.side ? 1 : 0)
export const halfOf = (t: FileTab | undefined, side: Side): FileHalf | undefined => (side ? t?.split : t)
/**
 * Ngăn chứa một nửa. Đổi chỗ, đóng hay ghép thêm nửa kia thì nửa còn lại đổi bên nhưng không đổi ngăn: nội dung của nó không phải
 * dựng lại (chữ gõ dở, chỗ đang đọc, video đang phát còn nguyên).
 */
export const slotOf = (t: FileTab | undefined, side: Side): Side => ((t?.flip ? 1 - side : side) as Side)

/** Khung nằm trong cửa sổ chính; khung khác là cửa sổ riêng. */
export const SIDE = 'side'
/** Khung của cửa sổ này. */
const HERE = PANE?.id ?? SIDE

export interface DockPanel {
  id: string
  order: string[]
  /** Tab đang xem. `web` = tab đang hoạt động của browser (main quyết định tab nào). */
  active: string | null
}

export interface DockWs {
  /** Khung `side` nhận các tab do main tự mở (trang web, terminal của agent). */
  panels: DockPanel[]
  files: Record<string, FileTab>
}

/** Một khung như đang hiện: chỉ các tab có thật. */
export interface PanelView {
  id: string
  keys: string[]
  active: string | null
}

const KEY = 'stag.dock'
const EMPTY: DockWs = { panels: [], files: {} }

/**
 * Bản đã lưu của lần chạy trước: mọi tab về lại khung bên. Tab web và side chat không sống qua lần chạy (nhánh hội thoại mất khi
 * app tắt). Đọc được cả bản chỉ có một khung (`order` + `active`).
 */
export function readDock(raw: string | null): Record<string, DockWs> {
  try {
    const v = JSON.parse(raw ?? 'null') as Record<string, Partial<DockWs> & Partial<DockPanel>> | null
    const out: Record<string, DockWs> = {}
    for (const [id, d] of Object.entries(v ?? {})) {
      const lives = (k: unknown): k is string => typeof k === 'string' && !/^(side|web):/.test(k)
      const old: Partial<DockPanel>[] = Array.isArray(d.panels) ? d.panels : [d]
      const active = old[0]?.active ?? null
      const order = [...new Set(old.flatMap((p) => (Array.isArray(p?.order) ? p.order : [])))].filter(lives)
      out[id] = { panels: [{ id: SIDE, order, active: lives(active) ? active : null }], files: d.files ?? {} }
    }
    return out
  } catch {
    return {}
  }
}

/** Trang tải lại giữa lần chạy, và cửa sổ riêng, thì lấy nguyên bảng đang dùng. */
function boot(): Record<string, DockWs> {
  const raw = localStorage.getItem(KEY)
  const run = globalThis.sessionStorage
  if (!run || !(PANE || run.getItem(KEY))) {
    run?.setItem(KEY, '1')
    return readDock(raw)
  }
  return parseDock(raw)
}

function parseDock(raw: string | null): Record<string, DockWs> {
  try {
    return (JSON.parse(raw ?? 'null') as Record<string, DockWs> | null) ?? {}
  } catch {
    return {}
  }
}

export const paneType = (key: string): PaneType => key.split(':')[0] as PaneType

/**
 * Khung bên (luôn có, đứng đầu) và các cửa sổ riêng. Mỗi khung giữ thứ tự đã nhớ; trang web mở từ một trang khác vào cùng khung với
 * nó, tab web / terminal mới khác vào cuối khung bên.
 */
export function panelsOf(d: DockWs | undefined, webTabs: readonly { id: string; opener?: string }[], termIds: readonly string[], agentIds: readonly string[] | undefined, webActive: string | null): PanelView[] {
  const live = new Set([...webTabs.map((x) => `web:${x.id}`), ...termIds.map((x) => `term:${x}`)])
  // Side chat của agent đã xoá thì bỏ.
  const gone = (k: string): boolean => k.startsWith('side:') && !!agentIds && !agentIds.includes(k.slice(5))
  const saved = d?.panels ?? []
  const all = [saved.find((p) => p.id === SIDE) ?? { id: SIDE, order: [], active: null }, ...saved.filter((p) => p.id !== SIDE)].map((p) => ({
    ...p,
    keys: p.order.filter((k) => live.has(k) || !(/^(web|term):/.test(k) || gone(k)))
  }))
  const known = new Set(all.flatMap((p) => p.keys))
  for (const k of live) {
    if (known.has(k)) continue
    const from = webTabs.find((x) => `web:${x.id}` === k)?.opener
    ;(all.find((p) => from && p.order.includes(`web:${from}`)) ?? all[0]).keys.push(k)
  }
  return all.map(({ id, keys, active }) => ({ id, keys, active: activeKey(active, keys, webActive) }))
}

/**
 * Tab đang xem của một khung, dạng mã đầy đủ; tab đã nhớ không còn thì lấy tab cuối. null = màn hình trống. Không tự rơi vào
 * terminal: hiện tab terminal là mở shell, chỉ làm khi người dùng chọn đúng tab đó.
 */
export function activeKey(active: string | null, keys: readonly string[], webActive: string | null): string | null {
  // Đang xem web: theo trang main vừa chuyển tới, nếu trang đó nằm trong khung này.
  if (active === 'web' || active?.startsWith('web:')) {
    const k = `web:${webActive}`
    if (keys.includes(k)) return k
  }
  if (active && keys.includes(active)) return active
  return keys.filter((k) => !k.startsWith('term:')).at(-1) ?? null
}

/** Phần của vùng nội dung khung bên chiếm (0…1). */
export const SIZE_DEFAULT = 0.42
const SIZES_KEY = 'stag.dockSizes'
const isSize = (v: unknown): v is number => typeof v === 'number' && v > 0 && v < 1

/** Độ rộng riêng của từng workspace. */
export function readSizes(raw: string | null): Record<string, number> {
  try {
    return Object.fromEntries(Object.entries((JSON.parse(raw ?? 'null') ?? {}) as Record<string, unknown>).filter((e): e is [string, number] => isSize(e[1])))
  } catch {
    return {}
  }
}

/** Workspace chưa kéo lần nào: lấy cỡ dùng chung của các bản trước. */
function sharedSize(): number {
  const v = Number(localStorage.getItem('stag.browserWidth'))
  return isSize(v) ? v : SIZE_DEFAULT
}
const SIZE_START = sharedSize()

export const sizeOf = (s: Pick<DockStore, 'sizes'>, wsId: string | undefined): number => (wsId !== undefined ? s.sizes[wsId] : undefined) ?? SIZE_START

interface DockStore {
  byWs: Record<string, DockWs>
  /** Cột thông tin phiên (nút danh sách trên thanh tiêu đề). */
  info: boolean
  setInfo: (info: boolean) => void
  /** Thông tin phiên đang nổi đè lên lưới (khung bên đang mở nên không có chỗ cho cột); không lưu. */
  infoRaised: boolean
  setInfoRaised: (on: boolean) => void
  /** Độ rộng khung bên theo workspace (đọc bằng `sizeOf`). */
  sizes: Record<string, number>
  /** `save` = ghi lại cho lần mở sau (chỉ khi thả chuột, không ghi mỗi khung hình). */
  setSize: (wsId: string, ratio: number, save?: boolean) => void
  /** Khung bên đang phóng to; không lưu. */
  expanded: boolean
  setExpanded: (on: boolean) => void
  /** Nửa vừa đóng, để mở lại khi lỡ tay; không lưu. */
  closed: ClosedHalf | null
}

export interface ClosedHalf {
  wsId: string
  key: string
  side: Side
  half: FileHalf & { rel: string }
  ratio?: number
  at: number
}

const INFO_KEY = 'stag.info'

export const useDock = create<DockStore>((set, get) => ({
  byWs: boot(),
  info: localStorage.getItem(INFO_KEY) === '1',
  setInfo: (info) => {
    localStorage.setItem(INFO_KEY, info ? '1' : '0')
    set({ info })
  },
  infoRaised: false,
  setInfoRaised: (infoRaised) => set({ infoRaised }),
  sizes: readSizes(localStorage.getItem(SIZES_KEY)),
  setSize: (wsId, size, save = false) => {
    const sizes = { ...get().sizes, [wsId]: size }
    set({ sizes })
    if (!save) return
    try {
      localStorage.setItem(SIZES_KEY, JSON.stringify(sizes))
    } catch {
      // Không lưu được thì lần sau về mặc định, không sao.
    }
  },
  expanded: false,
  setExpanded: (expanded) => set({ expanded }),
  closed: null
}))

function patch(wsId: string, fn: (d: DockWs) => Partial<DockWs>): void {
  const cur = useDock.getState().byWs[wsId] ?? EMPTY
  const next = { ...cur, ...fn(cur) }
  // Cửa sổ riêng hết tab thì bỏ (nó tự đóng, xem PaneWindow.tsx).
  const byWs = { ...useDock.getState().byWs, [wsId]: { ...next, panels: next.panels.filter((p) => p.id === SIDE || p.order.length) } }
  useDock.setState({ byWs })
  try {
    localStorage.setItem(KEY, JSON.stringify(byWs))
  } catch {
    // Không lưu được thì lần sau mở lại từ đầu.
  }
}

/** Giữ nguyên đối tượng của phần không đổi, để chỗ dùng nó không vẽ lại. */
function merge(old: Record<string, DockWs>, next: Record<string, DockWs>): Record<string, DockWs> {
  const same = <T>(a: T | undefined, b: T): T => (a !== undefined && JSON.stringify(a) === JSON.stringify(b) ? a : b)
  return Object.fromEntries(Object.entries(next).map(([id, d]) => [id, same(old[id], { ...d, files: Object.fromEntries(Object.entries(d.files).map(([k, t]) => [k, same(old[id]?.files[k], t)])) })]))
}

// Terminal đang ở cửa sổ khác: chữ của nó ở cửa sổ này ngừng cập nhật.
useDock.subscribe((s, prev) => {
  for (const [wsId, d] of Object.entries(s.byWs)) {
    if (d === prev.byWs[wsId]) continue
    for (const p of d.panels) if (p.id !== HERE) for (const k of p.order) if (k.startsWith('term:')) leaveTerminal(k.slice(5))
  }
})

// Cửa sổ khác của app vừa đổi.
globalThis.window?.addEventListener?.('storage', (e) => {
  if (e.key === CARRY_KEY) unpack(e.newValue)
  if (e.key === KEY && e.newValue) useDock.setState((s) => ({ byWs: merge(s.byWs, parseDock(e.newValue)) }))
})

const terminalsOf = (wsId: string): string[] => (useAgents.getState().byWs[wsId]?.agents ?? []).filter((a) => agentKind(a) === 'terminal').map((a) => a.id)

function viewsOf(wsId: string, d: DockWs | undefined): PanelView[] {
  const web = useBrowser.getState().byWs[wsId]
  return panelsOf(d, web?.tabs ?? [], terminalsOf(wsId), useAgents.getState().byWs[wsId]?.agents.map((a) => a.id), web?.activeTabId ?? null)
}

/** Các khung của workspace, lúc này. */
export const panelsNow = (wsId: string): PanelView[] => viewsOf(wsId, useDock.getState().byWs[wsId])

/** Khung của cửa sổ này. */
const here = (views: readonly PanelView[]): PanelView => views.find((v) => v.id === HERE) ?? { id: HERE, keys: [], active: null }

/** Mọi tab và tab đang xem ở khung của cửa sổ này, lúc này. */
export function dockNow(wsId: string): { keys: string[]; active: string | null } {
  const { keys, active } = here(panelsNow(wsId))
  return { keys, active }
}

/**
 * Ghi lại thứ tự thật của các khung (gồm tab main vừa mở) rồi sửa. Tab cửa sổ này chưa biết (cửa sổ khác vừa mở nó) giữ ở cuối, không
 * được bỏ.
 */
const editPanels = (wsId: string, fn: (ps: DockPanel[]) => DockPanel[]): DockPanel[] => {
  const old = useDock.getState().byWs[wsId]?.panels ?? []
  return fn(
    panelsNow(wsId).map((v) => {
      const was = old.find((p) => p.id === v.id)
      return { id: v.id, order: [...v.keys, ...(was?.order ?? []).filter((k) => !v.keys.includes(k))], active: was?.active ?? v.active }
    })
  )
}

/** Chuyển tab sang khung `to` (chưa có thì tạo) và chọn nó ở đó. Khung cũ giữ tab đang xem; đang xem chính tab đó thì sang tab cạnh. */
function transfer(wsId: string, key: string, to: string): void {
  const src = panelsNow(wsId).find((v) => v.keys.includes(key))
  if (src?.id === to) return
  const rest = src?.keys.filter((k) => k !== key) ?? []
  const next = rest[Math.min(src?.keys.indexOf(key) ?? 0, rest.length - 1)] ?? null
  patch(wsId, () => ({
    panels: editPanels(wsId, (ps) => [
      ...ps.map((p) => {
        const order = p.order.filter((k) => k !== key)
        if (p.id === to) return { ...p, order: [...order, key], active: key }
        return p.id === src?.id ? { ...p, order, active: src.active === key ? next : src.active } : { ...p, order }
      }),
      ...(ps.some((p) => p.id === to) ? [] : [{ id: to, order: [key], active: key }])
    ])
  }))
  if (key.startsWith('web:')) void window.stag.browser.activate(wsId, key.slice(4))
}

/** Terminal vừa được người dùng chọn: TerminalPane lấy con trỏ khi hiện ra. Không có yêu cầu thì không giành con trỏ. */
let focusWanted = { key: '', at: 0 }
export const wantsFocus = (agentId: string): boolean => focusWanted.key === `term:${agentId}` && Date.now() - focusWanted.at < 1000
/** Đưa con trỏ vào tab `key` nếu nó là terminal: đang hiện thì ngay bây giờ, chưa hiện thì lúc nó hiện ra. */
export function wantFocus(key: string | null): void {
  focusWanted = { key: key ?? '', at: Date.now() }
  if (key?.startsWith('term:')) focusTerminal(key.slice(5))
}

/**
 * Chọn một tab, chưa có thì thêm vào cuối khung của cửa sổ này. Tab đang ở cửa sổ khác thì chọn nó ở đó và đưa cửa sổ ấy lên trước.
 * `quiet`: không phải người dùng bấm, nên không lấy con trỏ và không đổi cửa sổ.
 */
export function openPane(wsId: string, key: string, quiet = false): void {
  focusWanted = { key: quiet ? '' : key, at: Date.now() }
  const real = key === 'web' ? `web:${useBrowser.getState().byWs[wsId]?.activeTabId}` : key
  const at = panelsNow(wsId).find((v) => v.keys.includes(real))?.id ?? HERE
  patch(wsId, () => ({ panels: editPanels(wsId, (ps) => ps.map((p) => (p.id !== at ? p : { ...p, order: p.order.includes(key) || key === 'web' ? p.order : [...p.order, key], active: key }))) }))
  if (key.startsWith('web:')) void window.stag.browser.activate(wsId, key.slice(4))
  if (at === HERE) return PANE ? undefined : useUi.getState().setDockOpen(true)
  if (quiet) return
  if (at === SIDE) void askMain({ type: 'dock', wsId, key: real })
  else window.stag.pane.focus(wsId, at)
}

const newFilesKey = (keys: readonly string[]): string => {
  let n = 1
  while (keys.includes(`files:${n}`)) n++
  return `files:${n}`
}

const allKeys = (wsId: string): string[] => panelsNow(wsId).flatMap((v) => v.keys)

/** Tab Files trống mới. */
export function openFiles(wsId: string): void {
  const key = newFilesKey(allKeys(wsId))
  patch(wsId, (d) => ({ files: { ...d.files, [key]: { rel: null } } }))
  openPane(wsId, key)
}

const patchTab = (wsId: string, key: string, fn: (t: FileTab) => FileTab): void => patch(wsId, (d) => ({ files: { ...d.files, [key]: fn(d.files[key] ?? { rel: null }) } }))

/** Đổi file đang mở của một tab Files (bấm trong cây file của tab đó); đang chia đôi thì đổi ở nửa `side`, mặc định nửa đang chọn. */
export function setFile(wsId: string, key: string, rel: string | null, line?: number, side?: Side): void {
  patchTab(wsId, key, (t) => {
    const half: FileHalf = { rel, ...(line ? { goto: { line, at: Date.now() } } : {}) }
    const at = side ?? sideOf(t)
    if (!t.split) return { ...half, ...(t.tree ? { tree: true } : {}), ...(t.preview && rel ? { preview: true } : {}), ...(t.flip ? { flip: true } : {}) }
    const { goto: _old, ...rest } = t
    return at ? { ...t, split: half, side: 1 } : { ...rest, ...half, side: 0 }
  })
}

/**
 * Bấm một file trong cây của tab `key`: file đang mở ở tab khác thì sang tab đó. Tab trống hoặc xem tạm thì mở ngay tại chỗ; tab
 * đã giữ thì mở vào tab xem tạm của cùng khung, chưa có thì thêm một tab ngay cạnh.
 */
export function pickFile(wsId: string, key: string, rel: string, line?: number): void {
  const files = useDock.getState().byWs[wsId]?.files ?? {}
  const from = files[key]
  // Đang chia đôi: file vào nửa đang chọn, tab đó là của người dùng xếp.
  if (from?.split || from?.rel?.toLowerCase() === rel.toLowerCase()) return setFile(wsId, key, rel, line)
  const view = panelsNow(wsId).find((v) => v.keys.includes(key))
  const mine = (view?.keys ?? []).filter((k) => paneType(k) === 'files' && k !== key)
  // Cả ở cửa sổ khác: một file không mở để sửa ở hai nơi.
  const same = [...mine, ...allKeys(wsId)].find((k) => paneType(k) === 'files' && !files[k]?.split && files[k]?.rel?.toLowerCase() === rel.toLowerCase())
  if (same) {
    if (line) setFile(wsId, same, rel, line)
    return openPane(wsId, same)
  }
  const at = !from?.rel || from.preview ? key : mine.find((k) => files[k]?.preview)
  if (at) {
    patchTab(wsId, at, (t) => ({ ...t, preview: true }))
    setFile(wsId, at, rel, line)
    if (at !== key) openPane(wsId, at)
    return
  }
  const fresh = newFilesKey(allKeys(wsId))
  patch(wsId, (d) => ({ files: { ...d.files, [fresh]: { rel, preview: true, ...(from?.tree ? { tree: true } : {}), ...(line ? { goto: { line, at: Date.now() } } : {}) } } }))
  openPane(wsId, fresh)
  movePane(wsId, fresh, (view?.keys.indexOf(key) ?? -1) + 1)
}

/** Giữ tab đang xem tạm (nhấp đúp, "Giữ lại", hoặc bắt đầu sửa file). */
export function keepTab(wsId: string, key: string): void {
  if (useDock.getState().byWs[wsId]?.files[key]?.preview) patchTab(wsId, key, ({ preview: _old, ...t }) => t)
}

/** Cây file của riêng một tab (undefined = theo lựa chọn chung). */
export function setFileTree(wsId: string, key: string, tree: boolean | undefined): void {
  patchTab(wsId, key, ({ tree: _old, ...t }) => (tree === undefined ? t : { ...t, tree }))
}

/** Chia đôi: nửa mới trống và được chọn, chờ bấm một file trong cây. */
export function splitFiles(wsId: string, key: string): void {
  patchTab(wsId, key, (t) => (t.split ? t : { ...t, preview: undefined, split: { rel: null }, side: 1 }))
}

const bare = (h: FileHalf): FileHalf => ({ rel: h.rel, ...(h.goto ? { goto: h.goto } : {}) })

/** Tab chỉ còn nửa `side`, vẫn ở ngăn cũ. */
const only = (t: FileTab, side: Side): FileTab => ({ ...bare(halfOf(t, side)!), ...(slotOf(t, side) ? { flip: true } : {}) })

/** Thêm nửa `half` vào bên `side` và chọn nửa `pick`; nửa đang có sang bên kia, vẫn ở ngăn cũ. */
const withHalf = (t: FileTab, side: Side, half: FileHalf, pick: Side, ratio?: number): FileTab => {
  const [mine, slot] = [bare(t), slotOf(t, 0)]
  const flip = side ? slot === 1 : slot === 0
  return { ...(side ? mine : bare(half)), split: side ? bare(half) : mine, side: pick, ...(ratio ? { ratio } : {}), ...(flip ? { flip: true } : {}) }
}

/** Đóng một nửa, nửa còn lại chiếm cả tab. */
export function closeHalf(wsId: string, key: string, side: Side): void {
  const t = useDock.getState().byWs[wsId]?.files[key]
  if (!t?.split) return
  const half = halfOf(t, side)
  useDock.setState({ closed: half?.rel ? { wsId, key, side, half: { ...bare(half), rel: half.rel }, ratio: t.ratio, at: Date.now() } : null })
  patchTab(wsId, key, (x) => only(x, side ? 0 : 1))
}

/** Mở lại nửa vừa đóng, đúng bên cũ; nửa còn lại giữ file đang xem. */
export function reopenHalf(): void {
  const c = useDock.getState().closed
  useDock.setState({ closed: null })
  if (c) patchTab(c.wsId, c.key, (t) => (t.split ? t : withHalf(t, c.side, c.half, c.side, c.ratio)))
}

/** Đổi chỗ hai nửa; mỗi file giữ độ rộng của nó. */
export function swapHalves(wsId: string, key: string): void {
  patchTab(wsId, key, (t) => {
    if (!t.split) return t
    const { goto: _old, flip, ...rest } = t
    return { ...rest, ...bare(t.split), split: bare(t), side: sideOf(t) ? 0 : 1, ...(t.ratio ? { ratio: 1 - t.ratio } : {}), ...(flip ? {} : { flip: true }) }
  })
}

/** Các tab một file khác ở cửa sổ này, theo thứ tự trên hàng tab (trừ file đang nằm sẵn trong tab `key`). */
export function openTabs(wsId: string, key: string): Array<{ key: string; rel: string }> {
  const files = useDock.getState().byWs[wsId]?.files ?? {}
  const mine = [files[key]?.rel, files[key]?.split?.rel].map((x) => x?.toLowerCase())
  return dockNow(wsId).keys.flatMap((k) => {
    const rel = k === key || paneType(k) !== 'files' || files[k]?.split ? null : files[k]?.rel
    return rel && !mine.includes(rel.toLowerCase()) ? [{ key: k, rel }] : []
  })
}

/** Dời tab file `other` vào nửa `side` của tab chia đôi `key`, thay chỗ thứ đang ở đó. */
export function moveToHalf(wsId: string, key: string, side: Side, other: string): void {
  const files = useDock.getState().byWs[wsId]?.files ?? {}
  const half = files[other]
  if (key === other || !files[key]?.split || !half || half.split) return
  patch(wsId, (d) => {
    const { [other]: _gone, ...rest } = d.files
    const { goto: _old, ...t } = d.files[key]
    return {
      files: { ...rest, [key]: side ? { ...d.files[key], split: bare(half), side: 1 } : { ...t, ...bare(half), side: 0 } },
      panels: editPanels(wsId, (ps) => ps.map((p) => ({ ...p, order: p.order.filter((k) => k !== other) })))
    }
  })
}

/**
 * Tách hai nửa thành hai tab cạnh nhau. Nửa đang chọn giữ tab này, nửa kia sang tab mới (trả về mã). Nửa trống, hoặc hai nửa cùng
 * một file, thì chỉ còn một tab.
 */
export function separateFiles(wsId: string, key: string): string | null {
  const t = useDock.getState().byWs[wsId]?.files[key]
  if (!t?.split) return null
  const stay = !halfOf(t, sideOf(t))?.rel ? (sideOf(t) ? 0 : 1) : sideOf(t)
  const other = halfOf(t, stay ? 0 : 1)!
  if (!other.rel || other.rel.toLowerCase() === halfOf(t, stay)?.rel?.toLowerCase()) {
    patchTab(wsId, key, (x) => only(x, stay))
    return null
  }
  const fresh = newFilesKey(allKeys(wsId))
  patch(wsId, (d) => ({
    files: { ...d.files, [key]: only(t, stay), [fresh]: bare(other) },
    panels: editPanels(wsId, (ps) => ps.map((p) => ({ ...p, order: p.order.flatMap((k) => (k !== key ? [k] : stay ? [fresh, key] : [key, fresh])) })))
  }))
  return fresh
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
  const keys = allKeys(wsId)
  const files = useDock.getState().byWs[wsId]?.files ?? {}
  const mine = keys.filter((k) => paneType(k) === 'files')
  const here = panelsNow(wsId).find((v) => v.id === HERE)?.keys ?? []
  const find = (ok: (r: string | null | undefined, key: string) => boolean): { key: string; side: Side } | undefined => {
    for (const key of mine) for (const side of [0, 1] as const) if ((!side || files[key]?.split) && ok(halfOf(files[key], side)?.rel, key)) return { key, side }
    return undefined
  }
  const { key, side } = find((r) => r?.toLowerCase() === rel.toLowerCase()) ?? find((r, k) => !r && here.includes(k)) ?? { key: newFilesKey(keys), side: 0 as Side }
  setFile(wsId, key, rel, line, side)
  // Mở từ nơi khác là mở hẳn, không phải xem tạm.
  keepTab(wsId, key)
  openPane(wsId, key)
}

/** Tab web: `fresh` hoặc chưa có trang nào thì mở trang trống mới. */
export async function openWeb(wsId: string, fresh = false): Promise<void> {
  // Có trang rồi mới chuyển tab: chuyển trước thì khung hiện tạm một tab khác.
  if (!useBrowser.getState().byWs[wsId]) await useBrowser.getState().load(wsId)
  if (fresh || !useBrowser.getState().byWs[wsId]?.tabs.length) {
    await window.stag.browser.newTab(wsId)
    // Trang mới mặc định thuộc khung bên: mở từ cửa sổ riêng thì đưa về đây.
    transfer(wsId, `web:${useBrowser.getState().byWs[wsId]?.activeTabId}`, HERE)
  }
  openPane(wsId, 'web')
}

/** Terminal mới ở thư mục của chỗ đang xem (gốc workspace hoặc project). */
export async function openTerminal(wsId: string): Promise<void> {
  const key = `term:${await useAgents.getState().createTerminal(wsId)}`
  transfer(wsId, key, HERE)
  openPane(wsId, key)
}

/** Side chat (/btw) của một agent, kèm câu hỏi đầu nếu có. Nhánh hội thoại chỉ tách lúc hỏi câu đầu tiên. */
export function openSide(wsId: string, agentId: string, ask?: Pick<ChatSendRequest, 'text' | 'images' | 'docs'>): void {
  const id = sideId(agentId)
  useChat.getState().ensure(id)
  useChat.getState().clearError(id)
  openPane(wsId, id)
  if (ask) void useChat.getState().send(id, ask.text, ask.images, ask.docs)
}

/** Trích chừng này ký tự đầu của câu trả lời: đủ để agent biết đang hỏi về câu nào. */
const ASK_CHARS = 1000

/** Hỏi về một câu trả lời trong side chat: mở side chat với đoạn đầu câu đó trích sẵn (bấm câu khác thì thay đoạn cũ). */
export function askSide(wsId: string, agentId: string, answer: string): void {
  const id = sideId(agentId)
  const text = answer.trim()
  const ui = useChatUi.getState()
  ui.clearQuotes(id)
  ui.addQuote(id, text.length > ASK_CHARS ? `${text.slice(0, ASK_CHARS).trimEnd()}…` : text)
  openSide(wsId, agentId)
}

/** Mở một loại tab: menu "+" (`fresh`: luôn thêm tab mới với web / file / terminal) và phím tắt (dùng lại tab đang có). */
export async function openType(wsId: string, type: PaneType, fresh = false): Promise<void> {
  if (type === 'changes' || type === 'computer') return openPane(wsId, type)
  if (type === 'side') return
  if (type === 'web') return openWeb(wsId, fresh)
  const last = dockNow(wsId).keys.filter((k) => paneType(k) === type).at(-1)
  if (!fresh && last) return openPane(wsId, last)
  if (type === 'files') return openFiles(wsId)
  return openTerminal(wsId)
}

/** Phím tắt: đang xem đúng loại đó thì đóng khung bên, không thì mở. Cửa sổ riêng không có khung để đóng. */
export function toggleType(type: PaneType): void {
  const wsId = useWorkspaces.getState().activeId
  if (!wsId) return
  const cur = !PANE && useUi.getState().dockOpen() ? dockNow(wsId).active : null
  if (cur && paneType(cur) === type) useUi.getState().setDockOpen(false)
  else void openType(wsId, type)
}

/** Kéo tab tới vị trí `to` trong dải của khung chứa nó (tính sau khi đã nhấc nó ra). */
export function movePane(wsId: string, key: string, to: number): void {
  const at = panelsNow(wsId).find((v) => v.keys.includes(key))
  if (!at) return
  const order = at.keys.filter((k) => k !== key)
  order.splice(Math.max(0, Math.min(order.length, to)), 0, key)
  patch(wsId, () => ({ panels: editPanels(wsId, (ps) => ps.map((p) => (p.id === at.id ? { ...p, order: [...order, ...p.order.filter((k) => !at.keys.includes(k))] } : p))) }))
}

/** Phím tắt: phóng to / thu nhỏ khung bên. Khung trống hoặc đang đóng thì thôi. */
export function toggleExpand(): void {
  const wsId = useWorkspaces.getState().activeId
  if (PANE || !wsId || !useUi.getState().dockOpen()) return
  const { expanded, setExpanded } = useDock.getState()
  if (expanded || dockNow(wsId).keys.length) setExpanded(!expanded)
}

/** Tách tab khỏi khung bên ra cửa sổ riêng. `rect` = chỗ khung bên đang đứng. */
export function popOut(wsId: string, key: string, rect: DOMRect, at?: { x: number; y: number }): void {
  const id = `w${Date.now().toString(36)}`
  pack(wsId, [key])
  transfer(wsId, key, id)
  if (!PANE && !dockNow(wsId).keys.length) useUi.getState().setDockOpen(false)
  void window.stag.pane.open({ wsId, id, rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }, at }).catch(() => popIn(wsId, id))
}

/** Thả tab `key` ở ngoài hàng tab: main biết con trỏ đang ở trên cửa sổ nào. */
export async function dropTab(wsId: string, key: string, rect: DOMRect): Promise<void> {
  const { to, at } = await window.stag.pane.drop()
  if (!to) return
  if (to === 'new') {
    // Tab duy nhất của cửa sổ riêng: dời chính cửa sổ đó, khỏi mở cái mới rồi đóng cái cũ.
    if (PANE && dockNow(wsId).keys.length === 1) return window.stag.pane.moveTo(at)
    return popOut(wsId, key, rect, at)
  }
  if (to.panel === SIDE) return goBack(key)
  pack(wsId, [key])
  transfer(wsId, key, to.panel)
  if (!PANE && !dockNow(wsId).keys.length) useUi.getState().setDockOpen(false)
  window.stag.pane.focus(wsId, to.panel)
}

/** Người dùng đóng cửa sổ riêng: đóng hết tab trong đó, còn terminal đang chạy thì hỏi một lần. false = họ thôi. */
export async function closeWindow(wsId: string, id: string): Promise<boolean> {
  const keys = panelsNow(wsId).find((v) => v.id === id)?.keys ?? []
  const w = useAgents.getState().byWs[wsId]
  const names = keys.filter((k) => k.startsWith('term:') && w?.running[k.slice(5)]).map((k) => w?.agents.find((a) => a.id === k.slice(5))?.name ?? '')
  if (names.length && !window.confirm(t('dock.closeWindowAsk', { names: names.join(', ') }))) return false
  for (const k of keys) if (!(await removePane(wsId, k, true))) return false
  return true
}

/** Cửa sổ riêng này đưa tab `key` (không truyền = mọi tab) về khung bên của cửa sổ chính và chuyển sang đó. */
export function goBack(key?: string): void {
  if (!PANE) return
  const pick = key ?? dockNow(PANE.wsId).active
  popIn(PANE.wsId, PANE.id, true, key)
  void askMain({ type: 'dock', wsId: PANE.wsId, key: pick })
}

/** Trả tab của cửa sổ riêng `id` về khung bên (`key`: chỉ một tab). `show`: chọn nó ở đó. Gọi lại lần nữa không sao. */
export function popIn(wsId: string, id: string, show = false, key?: string): void {
  const from = useDock.getState().byWs[wsId]?.panels.find((p) => p.id === id)
  if (!from) return
  const view = panelsNow(wsId).find((v) => v.id === id)
  const moved = key ? [key] : from.order
  pack(wsId, moved)
  const pick = key ?? view?.active ?? null
  const next = view?.keys.filter((k) => k !== key) ?? []
  patch(wsId, () => ({
    panels: editPanels(wsId, (ps) =>
      ps.map((p) => {
        if (p.id === SIDE) return { ...p, order: [...p.order.filter((k) => !moved.includes(k)), ...moved], active: show || !p.active ? pick : p.active }
        if (p.id !== id) return p
        return { ...p, order: p.order.filter((k) => !moved.includes(k)), active: view?.active === key ? (next[Math.min(view?.keys.indexOf(key!) ?? 0, next.length - 1)] ?? null) : p.active }
      })
    )
  }))
  if (show && pick?.startsWith('web:')) void window.stag.browser.activate(wsId, pick.slice(4))
}

/** Đóng một tab: web đóng trang, terminal tắt và bỏ hẳn (shell đang chạy thì hỏi trước). Đang xem tab đó thì chuyển sang tab cạnh nó. Trả về false nếu người dùng không cho đóng. */
async function removePane(wsId: string, key: string, asked = false): Promise<boolean> {
  const at = panelsNow(wsId).find((v) => v.keys.includes(key))
  if (!at) return true
  const i = at.keys.indexOf(key)
  const id = key.slice(5)
  const w = key.startsWith('term:') ? useAgents.getState().byWs[wsId] : undefined
  if (!asked && w?.running[id] && !window.confirm(t('agents.menu.deleteTerminalAsk', { name: w.agents.find((a) => a.id === id)?.name ?? '' }))) return false
  if (at.active === key) {
    const rest = at.keys.filter((k) => k !== key)
    const next = rest[Math.min(i, rest.length - 1)] ?? null
    if (next?.startsWith('web:')) void window.stag.browser.activate(wsId, next.slice(4))
    patch(wsId, () => ({ panels: editPanels(wsId, (ps) => ps.map((p) => (p.id === at.id ? { ...p, active: next } : p))) }))
  }
  // Trang web, terminal có thật ở main: đóng xong mới bỏ khỏi thứ tự, không thì nó hiện lại ở khung bên như tab mới.
  if (key.startsWith('web:')) await window.stag.browser.closeTab(wsId, key.slice(4))
  else if (w)
    try {
      await useAgents.getState().remove(wsId, id)
    } catch (e) {
      window.alert(String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
      return false
    }
  patch(wsId, (d) => {
    const files = { ...d.files }
    delete files[key]
    return { panels: editPanels(wsId, (ps) => ps.map((p) => ({ ...p, order: p.order.filter((k) => k !== key) }))), files }
  })
  if (key.startsWith('side:')) await window.stag.chat.sideClose(id)
  return true
}

/** Đóng tab như người dùng thấy: tab chia đôi hiện thành hai thẻ, nên chỉ đóng nửa đang chọn. */
export async function closePane(wsId: string, key: string): Promise<boolean> {
  const t = useDock.getState().byWs[wsId]?.files[key]
  if (!t?.split) return removePane(wsId, key)
  closeHalf(wsId, key, sideOf(t))
  return true
}

/** Đóng nhiều tab lần lượt; người dùng từ chối một tab thì dừng ở đó. */
export async function closePanes(wsId: string, keys: readonly string[]): Promise<void> {
  for (const k of keys) if (!(await removePane(wsId, k))) return
}
