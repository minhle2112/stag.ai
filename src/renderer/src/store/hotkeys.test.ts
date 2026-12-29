import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { patchApp } from '@shared/settings'
import { DEFAULT_SETTINGS, type AppSettingsPatch } from '@shared/types'
import { hotkeyOf, systemKeys, useHotkeys } from './hotkeys'
import { useSettings } from './settings'

vi.mock('./settings', async () => {
  const { create } = await import('zustand')
  return { useSettings: create(() => ({ value: {} })) }
})

const press = (key: string, code: string, shiftKey = false): ReturnType<typeof hotkeyOf> => hotkeyOf({ key, code, ctrlKey: true, altKey: false, shiftKey, metaKey: false })
const set = (patch: AppSettingsPatch): void => useSettings.setState((s) => ({ value: { ...s.value, app: patchApp(s.value.app, patch) } }))

beforeEach(() => useSettings.setState({ value: structuredClone(DEFAULT_SETTINGS) }))
afterEach(() => useHotkeys.setState({ recording: false }))

it('đổi cài đặt thì phím mới có hiệu lực ngay', () => {
  expect(press('k', 'KeyK')).toBe('palette')
  set({ hotkeys: { palette: 'Ctrl+J' } })
  expect([press('k', 'KeyK'), press('j', 'KeyJ')]).toEqual([null, 'palette'])
  set({ hotkeys: { palette: null } })
  expect([press('k', 'KeyK'), press('j', 'KeyJ')]).toEqual(['palette', null])
})

it('đang chọn phím mới thì không phím tắt nào chạy', () => {
  useHotkeys.setState({ recording: true })
  expect(press('k', 'KeyK')).toBeNull()
})

it('phím nói đang bật thắng phím đặt trùng', () => {
  set({ hotkeys: { palette: 'Ctrl+Shift+Space' }, voice: { enabled: true, hotkey: 'ctrl+space' } })
  expect(press(' ', 'Space', true)).toBe('palette')
  set({ voice: { hotkey: 'ctrl+shift+space' } })
  expect(press(' ', 'Space', true)).toBeNull()
  expect(systemKeys(useSettings.getState().value.app).map((k) => k.id)).toEqual(['voice', 'computerStop'])
})
