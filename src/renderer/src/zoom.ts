import { useEffect, useRef, type RefObject } from 'react'
import { create } from 'zustand'
import { DEFAULT_GENERAL, TERMINAL_FONT_MAX, TERMINAL_FONT_MIN } from '@shared/types'
import { ZOOM_STEPS } from '@shared/zoom'
import { useSettings } from './store/settings'

// Ctrl + cuộn (và Ctrl + 0) phóng to / thu nhỏ thứ đang nằm dưới con trỏ. Mỗi vùng phóng được là một phần tử: gắn
// `data-zoom="chat" | "text" | "page"` cho ba loại dùng chung mức, hoặc useZoomZone cho vùng tự lo (ảnh, PDF).
// Trang web trong Browser là view gốc nằm ngoài HTML: main lo (browser.ts).

export interface ZoomZone {
  /** `by`: số nấc bánh xe, dương = phóng to (touchpad gửi phần lẻ). Trả % để hiện, null = không đổi được. */
  zoom: (by: number, at: { x: number; y: number }) => number | null
  reset: () => number
}

const zones = new WeakMap<Element, ZoomZone>()

/** Phần tử tự lo việc phóng to. `zone` được đọc lại mỗi lần vẽ. */
export function useZoomZone(ref: RefObject<Element | null>, zone: ZoomZone): void {
  const latest = useRef(zone)
  latest.current = zone
  useEffect(() => {
    const el = ref.current
    if (!el) return
    zones.set(el, { zoom: (by, at) => latest.current.zoom(by, at), reset: () => latest.current.reset() })
    return () => void zones.delete(el)
  })
}

/** Gom phần lẻ của touchpad: đủ nửa nấc mới tính một bước. */
export function stepper(): (by: number) => -1 | 0 | 1 {
  let acc = 0
  return (by) => {
    if (Math.sign(by) !== Math.sign(acc)) acc = 0
    acc += by
    if (Math.abs(acc) < 0.5) return 0
    acc = 0
    return by > 0 ? 1 : -1
  }
}

/** Nấc kế tiếp trong ZOOM_STEPS (đang ở giữa hai nấc thì tới nấc gần nhất theo hướng đó). */
export function nextStep(now: number, dir: 1 | -1): number {
  return (dir > 0 ? ZOOM_STEPS.find((s) => s > now) : ZOOM_STEPS.findLast((s) => s < now)) ?? now
}

// ---------- cỡ chữ của file / trang tài liệu ở khung bên (%) ----------

const KEY = 'stag.paneTextZoom'
const saved = Number(localStorage.getItem(KEY))

/** `text`: file chữ, code, Markdown, Thay đổi (nhớ cho lần sau) · `page`: Word, Excel, PowerPoint, HTML (tới khi tắt app). */
export const usePaneZoom = create<{ text: number; page: number }>(() => ({ text: ZOOM_STEPS.includes(saved) ? saved : 100, page: 100 }))

function paneZone(kind: 'text' | 'page'): ZoomZone {
  const step = stepper()
  const set = (v: number): number => {
    usePaneZoom.setState({ [kind]: v })
    if (kind === 'text') localStorage.setItem(KEY, String(v))
    return v
  }
  return {
    zoom: (by) => {
      const dir = step(by)
      return dir ? set(nextStep(usePaneZoom.getState()[kind], dir)) : null
    },
    reset: () => set(100)
  }
}

// ---------- cỡ chữ của phiên chat và terminal (cài đặt chung) ----------

let saveTimer: ReturnType<typeof setTimeout> | null = null
const BASE = DEFAULT_GENERAL.terminalFontSize

function setChatFont(size: number): number {
  const value = useSettings.getState().value
  const terminalFontSize = Math.max(TERMINAL_FONT_MIN, Math.min(TERMINAL_FONT_MAX, size))
  if (terminalFontSize !== value.app.general.terminalFontSize) {
    // Đổi trên màn hình ngay; ghi cài đặt một lần khi đã thôi cuộn.
    useSettings.setState({ value: { ...value, app: { ...value.app, general: { ...value.app.general, terminalFontSize } } } })
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      saveTimer = null
      void useSettings.getState().save({ general: { terminalFontSize: useSettings.getState().value.app.general.terminalFontSize } })
    }, 400)
  }
  return Math.round((terminalFontSize / BASE) * 100)
}

const chatStep = stepper()
const shared: Record<string, ZoomZone> = {
  chat: {
    zoom: (by) => {
      const dir = chatStep(by)
      return dir ? setChatFont(useSettings.getState().value.app.general.terminalFontSize + dir) : null
    },
    reset: () => setChatFont(BASE)
  },
  text: paneZone('text'),
  page: paneZone('page')
}

// ---------- con số hiện lúc phóng ----------

export const useZoomHud = create<{ percent: number | null; x: number; y: number }>(() => ({ percent: null, x: 0, y: 0 }))
let hudTimer: ReturnType<typeof setTimeout> | null = null

function show(el: Element, percent: number): void {
  const r = el.getBoundingClientRect()
  useZoomHud.setState({ percent, x: r.left + r.width / 2, y: Math.max(r.top, 44) + 14 })
  if (hudTimer) clearTimeout(hudTimer)
  hudTimer = setTimeout(() => useZoomHud.setState({ percent: null }), 900)
}

function zoneAt(from: Element | null): [Element, ZoomZone] | null {
  for (let el = from; el; el = el.parentElement ?? ((el.getRootNode() as ShadowRoot).host || null)) {
    const zone = zones.get(el) ?? shared[(el as HTMLElement).dataset?.zoom ?? '']
    if (zone) return [el, zone]
  }
  return null
}

/** Nghe cả cửa sổ, ở pha bắt: đi trước xterm và mọi khung cuộn. Trả hàm gỡ. */
export function startZoom(): () => void {
  /** Phần tử dưới con trỏ. */
  let over: Element | null = null
  let at = { x: 0, y: 0 }
  const run = (by: number): boolean => {
    const hit = zoneAt(over)
    if (!hit) return false
    const percent = hit[1].zoom(by, at)
    if (percent !== null) show(hit[0], percent)
    return true
  }
  const onOver = (e: MouseEvent): void => {
    over = (e.composedPath()[0] as Element) ?? null
    at = { x: e.clientX, y: e.clientY }
  }
  const onWheel = (e: WheelEvent): void => {
    if (!e.ctrlKey || !e.deltaY) return
    onOver(e)
    if (!run(Math.max(-1, Math.min(1, -e.deltaY / 100)))) return
    e.preventDefault()
    e.stopPropagation()
  }
  const onKey = (e: KeyboardEvent): void => {
    if (!e.ctrlKey || e.shiftKey || e.altKey || e.metaKey || (e.code !== 'Digit0' && e.code !== 'Numpad0')) return
    // Phần tử cũ đã bị thay (đổi tab, mở file khác) mà chuột chưa nhúc nhích: hỏi lại trình duyệt.
    const hit = zoneAt(over?.isConnected ? over : ([...document.querySelectorAll(':hover')].at(-1) ?? null))
    if (!hit) return
    e.preventDefault()
    e.stopPropagation()
    show(hit[0], hit[1].reset())
  }
  window.addEventListener('mouseover', onOver, true)
  window.addEventListener('wheel', onWheel, { capture: true, passive: false })
  window.addEventListener('keydown', onKey, true)
  // Cuộn trên iframe (xem trước HTML): Chromium báo ra main, main báo lại đây.
  const off = window.stag.win.onZoomWheel((dir, p) => {
    over = document.elementFromPoint(p.x, p.y)
    at = p
    run(dir)
  })
  return () => {
    window.removeEventListener('mouseover', onOver, true)
    window.removeEventListener('wheel', onWheel, true)
    window.removeEventListener('keydown', onKey, true)
    off()
  }
}
