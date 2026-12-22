import { useEffect, useState } from 'react'
import type { PlainKey } from '@shared/i18n'
import type { PaneType } from '../../store/dock'
import type { IconName } from '../icons'

/** Các loại tab của khung bên, theo thứ tự ở menu "+" và màn hình trống. */
export const PANE_TYPES: Array<{ type: PaneType; icon: IconName; label: PlainKey; keys: string }> = [
  { type: 'changes', icon: 'diff', label: 'dock.changes', keys: 'Ctrl+Shift+D' },
  { type: 'web', icon: 'globe', label: 'dock.browser', keys: 'Ctrl+Shift+B' },
  { type: 'files', icon: 'folder', label: 'dock.files', keys: 'Ctrl+Shift+F' },
  { type: 'term', icon: 'prompt', label: 'dock.terminal', keys: 'Ctrl+`' },
  { type: 'computer', icon: 'monitor', label: 'dock.computer', keys: '' }
]

/** Chữ in trên phím cạnh số 1 (bàn phím Đức: ^, Mỹ: `): phím tắt terminal bắt theo vị trí phím nên nhãn phải theo bàn phím. */
let backquote = '`'
const layout = (navigator as { keyboard?: { getLayoutMap(): Promise<ReadonlyMap<string, string>> } }).keyboard

export function useKeyLabel(): (keys: string) => string {
  const [, setReady] = useState(false)
  useEffect(() => {
    let alive = true
    void layout
      ?.getLayoutMap()
      .then((m) => {
        backquote = m.get('Backquote') || backquote
        if (alive) setReady(true)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])
  return (keys) => keys.replace('`', backquote)
}
