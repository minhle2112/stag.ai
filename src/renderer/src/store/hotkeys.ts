import { create } from 'zustand'
import { bindings, chordLabel, chordOf, type Bindings, type HotkeyId, type HotkeySettings, type KeyLike } from '@shared/hotkeys'
import { COMPUTER_STOP_HOTKEYS } from '@shared/computer'
import type { AppSettings } from '@shared/types'
import { VOICE_GLOBAL_HOTKEYS, VOICE_HOTKEYS } from '@shared/voice'
import { useSettings } from './settings'

interface HotkeyState {
  /** Trang cài đặt đang chờ bấm phím mới: mọi phím tắt khác nằm im. */
  recording: boolean
  /** Chữ in trên phím của bàn phím đang dùng (mã phím → ký tự). */
  layout?: ReadonlyMap<string, string>
}

export const useHotkeys = create<HotkeyState>(() => ({ recording: false }))

const keyboard = (globalThis.navigator as { keyboard?: { getLayoutMap(): Promise<ReadonlyMap<string, string>> } } | undefined)?.keyboard
void keyboard
  ?.getLayoutMap()
  .then((layout) => useHotkeys.setState({ layout }))
  .catch(() => {})

/** Phím đang dùng ở mục cài đặt khác (giọng nói, dừng computer use): lệnh trong app không lấy được. */
export interface SystemKey {
  id: 'voice' | 'voiceGlobal' | 'computerStop'
  chord: string
  section: 'voice' | 'computer'
}

export function systemKeys({ voice, computer }: Pick<AppSettings, 'voice' | 'computer'>): SystemKey[] {
  const chord = (label: string): string => label.replaceAll(' ', '')
  return [
    ...(voice.enabled ? [{ id: 'voice', chord: chord(VOICE_HOTKEYS[voice.hotkey]), section: 'voice' } as const] : []),
    ...(voice.enabled && voice.global ? [{ id: 'voiceGlobal', chord: chord(VOICE_GLOBAL_HOTKEYS[voice.globalHotkey].label), section: 'voice' } as const] : []),
    { id: 'computerStop', chord: chord(COMPUTER_STOP_HOTKEYS[computer.stopHotkey].label), section: 'computer' }
  ]
}

let last: { from: HotkeySettings; to: Bindings } | null = null

/** Phím đang có hiệu lực (tính lại khi cài đặt đổi). */
function current(from: HotkeySettings): Bindings {
  if (last?.from !== from) last = { from, to: bindings(from) }
  return last!.to
}

/** Lệnh của phím vừa bấm; null = không phải phím tắt, hoặc đang chọn phím mới. */
export function hotkeyOf(e: KeyLike): HotkeyId | null {
  if (useHotkeys.getState().recording) return null
  const chord = chordOf(e)
  const { app } = useSettings.getState().value
  const id = chord && current(app.hotkeys).ids.get(chord)
  // Phím nói chọn sau có thể trùng phím đã đặt ở đây: phím nói thắng.
  return id && !systemKeys(app).some((k) => k.chord === chord) ? id : null
}

/** Nhãn phím của các lệnh để hiện trong menu và chú thích; '' = lệnh chưa có phím. */
export function useKeyLabel(): (id: HotkeyId) => string {
  const custom = useSettings((s) => s.value.app.hotkeys)
  const layout = useHotkeys((s) => s.layout)
  return (id) => {
    const chord = current(custom).keys[id]
    return chord && chordLabel(chord, layout)
  }
}

/** Chú thích kèm phím tắt: "Tìm hoặc chạy lệnh · Ctrl+K" (chưa có phím thì chỉ có chữ). */
export function useKeyTip(): (text: string, id: HotkeyId) => string {
  const label = useKeyLabel()
  return (text, id) => [text, label(id)].filter(Boolean).join(' · ')
}
