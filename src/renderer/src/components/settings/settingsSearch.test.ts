import { afterEach, describe, expect, it } from 'vitest'
import { setLocale, type PlainKey } from '@shared/i18n'
import type { SettingsSection } from '../../store/ui'
import { searchSettings, SETTING_NAMES } from './settingsSearch'

const all = (Object.keys(SETTING_NAMES) as SettingsSection[]).map((id) => ({ id, label: `settings.nav.${id}` as PlainKey }))
const ids = (q: string): string[] => searchSettings(q, all).map((h) => h.id)

afterEach(() => setLocale('vi'))

describe('tìm trong Cài đặt', () => {
  it('theo tên mục, có dấu hay không dấu; chữ trống thì không có gì', () => {
    setLocale('vi')
    expect(ids('giọng nói')).toContain('voice')
    expect(ids('giong noi')).toContain('voice')
    expect(ids('PHÍM')).toContain('hotkeys')
    expect(ids('  ')).toEqual([])
    expect(ids('zzzz')).toEqual([])
  })

  it('theo tên từng cài đặt: trả về tên để bấm thẳng tới', () => {
    setLocale('en')
    const hit = searchSettings('zoom', all).find((h) => h.id === 'general')
    expect(hit?.names.length).toBeGreaterThan(0)
    setLocale('vi')
    expect(searchSettings('xac nhan thoat', all).concat(searchSettings('thoát', all)).some((h) => h.id === 'general')).toBe(true)
  })

  it('từ khoá thường gõ dù không có trong tên', () => {
    for (const locale of ['vi', 'en'] as const) {
      setLocale(locale)
      expect(ids('mcp')).toContain('connectors')
      expect(ids('2fa')).toContain('passwords')
      expect(ids('theme')).toContain('appearance')
    }
  })
})
