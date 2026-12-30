// Ctrl+F / Ctrl+H: khung nào nhận. Tab Files và Vault có thể cùng hiện, nên hỏi chỗ con trỏ, rồi chỗ vừa bấm chuột.
import { useEffect, useRef } from 'react'
import { hotkeyOf } from '../../store/hotkeys'
import { useUi } from '../../store/ui'

type Open = (replace: boolean) => boolean
const hosts = new Map<HTMLElement, () => Open>()
let lastDown: Node | null = null

function onDown(e: PointerEvent): void {
  lastDown = e.target as Node
}

function onKey(e: KeyboardEvent): void {
  const id = hotkeyOf(e)
  if ((id !== 'find' && id !== 'findReplace') || useUi.getState().modals > 0) return
  const at = document.activeElement
  const shown = [...hosts.keys()].filter((h) => h.checkVisibility({ visibilityProperty: true }))
  const mine = shown.find((h) => h.contains(at))
  // Đang gõ ở chỗ khác (ô chat, terminal…): phím là của chỗ đó.
  if (!mine && at?.closest('input, textarea, select, [contenteditable=true], .xterm')) return
  const host = mine ?? shown.find((h) => h.contains(lastDown)) ?? shown.at(-1)
  if (host && hosts.get(host)!()(id === 'findReplace')) e.preventDefault()
}

/** `open` trả về false khi ở đó không có gì để tìm. */
export function useFindKey(ref: React.RefObject<HTMLElement | null>, open: Open): void {
  const latest = useRef(open)
  latest.current = open
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (!hosts.size) {
      window.addEventListener('pointerdown', onDown, true)
      window.addEventListener('keydown', onKey)
    }
    hosts.set(el, () => latest.current)
    return () => {
      hosts.delete(el)
      if (hosts.size) return
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [ref])
}
