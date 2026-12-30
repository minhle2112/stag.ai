import type { BrowserWindow, WebContents } from 'electron'

/**
 * Các cửa sổ của app: cửa sổ chính, và mỗi tab khung bên đã tách ra một cửa sổ riêng. Không gồm ô nổi giọng nói, thanh máy tính:
 * `BrowserWindow.getAllWindows()` trả cả chúng nên không dùng để tìm cửa sổ chính.
 */
let main: BrowserWindow | null = null
const panes = new Map<string, BrowserWindow>()
/** Cửa sổ vừa được chọn đứng đầu: gần đúng thứ tự trên dưới của chúng trên màn hình (Electron không cho biết thứ tự thật). */
let recent: BrowserWindow[] = []

function track(win: BrowserWindow): void {
  const top = (): void => void (recent = [win, ...recent.filter((w) => w !== win)])
  top()
  win.on('focus', top)
  win.on('closed', () => (recent = recent.filter((w) => w !== win)))
}

const alive = (w: BrowserWindow | null | undefined): w is BrowserWindow => !!w && !w.isDestroyed()

export const mainWindow = (): BrowserWindow | undefined => (alive(main) ? main : undefined)

export function setMainWindow(win: BrowserWindow): void {
  main = win
  track(win)
  win.on('closed', () => {
    if (main === win) main = null
  })
}

/** Khoá của một cửa sổ khung bên. */
export const paneKey = (wsId: string, id: string): string => `${wsId}|${id}`

export function addPaneWindow(key: string, win: BrowserWindow): void {
  panes.set(key, win)
  track(win)
  win.on('closed', () => panes.get(key) === win && panes.delete(key))
}

export const paneWindow = (key: string): BrowserWindow | undefined => (alive(panes.get(key)) ? panes.get(key) : undefined)
export const paneWindows = (wsId?: string): BrowserWindow[] => [...panes].filter(([k, w]) => alive(w) && (!wsId || k.startsWith(`${wsId}|`))).map(([, w]) => w)

/** Các cửa sổ đang thấy được, cái nằm trên trước; `key` null = cửa sổ chính. */
export function appWindows(): Array<{ key: string | null; win: BrowserWindow }> {
  const keys = new Map([...panes].map(([key, win]) => [win, key]))
  return recent.filter((w) => alive(w) && w.isVisible() && !w.isMinimized()).map((win) => ({ key: keys.get(win) ?? null, win }))
}

/** Gửi tới cửa sổ đã yêu cầu (`owner`) và mọi cửa sổ khác của app: tab có thể đang nằm ở bất kỳ cửa sổ nào. */
export function toApp(owner: WebContents, channel: string, ...args: unknown[]): void {
  if (!owner.isDestroyed()) owner.send(channel, ...args)
  toOthers(owner, channel, ...args)
}

/** Báo các cửa sổ còn lại việc cửa sổ `owner` vừa làm (tạo / đổi tên / xoá terminal…). */
export function toOthers(owner: WebContents, channel: string, ...args: unknown[]): void {
  for (const w of [mainWindow(), ...paneWindows()]) if (w && w.webContents !== owner && !w.webContents.isDestroyed()) w.webContents.send(channel, ...args)
}

/** Còn cửa sổ nào của app không (cửa sổ khung bên đóng thì terminal mở từ nó vẫn chạy). */
export const anyWindow = (): boolean => !!mainWindow() || paneWindows().length > 0
