import type { HotkeyId } from '@shared/hotkeys'
import type { PlainKey } from '@shared/i18n'
import type { PaneType } from '../../store/dock'
import type { IconName } from '../icons'

/** Các loại tab của khung bên, theo thứ tự ở menu "+" và màn hình trống. */
export const PANE_TYPES: Array<{ type: PaneType; icon: IconName; label: PlainKey; hotkey?: HotkeyId }> = [
  { type: 'changes', icon: 'diff', label: 'dock.changes', hotkey: 'changes' },
  { type: 'web', icon: 'globe', label: 'dock.browser', hotkey: 'web' },
  { type: 'files', icon: 'folder', label: 'dock.files', hotkey: 'files' },
  { type: 'term', icon: 'prompt', label: 'dock.terminal', hotkey: 'terminal' },
  { type: 'computer', icon: 'monitor', label: 'dock.computer' }
]
