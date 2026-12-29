import { describe, expect, it } from 'vitest'
import { assignHotkey, bindings, chordLabel, chordOf, chordProblem, HOTKEY_IDS, HOTKEYS, isChord, normalizeHotkeys, type HotkeySettings, type KeyLike } from './hotkeys'

const ev = (key: string, code: string, mods = '', altGraph = false): KeyLike => ({
  key,
  code,
  ctrlKey: mods.includes('c'),
  altKey: mods.includes('a'),
  shiftKey: mods.includes('s'),
  metaKey: mods.includes('m'),
  getModifierState: () => altGraph
})
/** Áp phần cần lưu như settings.ts làm. */
const save = (custom: HotkeySettings, id: Parameters<typeof assignHotkey>[1], chord: string): HotkeySettings => normalizeHotkeys({ ...custom, ...assignHotkey(custom, id, chord) })

describe('đọc phím', () => {
  it('chữ theo ký tự, số và dấu theo vị trí phím', () => {
    expect(chordOf(ev('N', 'KeyN', 'cs'))).toBe('Ctrl+Shift+N')
    // QWERTZ: phím in chữ Z nằm ở chỗ Y. AZERTY: chữ A ở chỗ Q, dấu phẩy ở chỗ M, số 1 là "&".
    expect(chordOf(ev('z', 'KeyY', 'c'))).toBe('Ctrl+Z')
    expect(chordOf(ev('a', 'KeyQ', 'c'))).toBe('Ctrl+A')
    expect(chordOf(ev(',', 'KeyM', 'c'))).toBe('Ctrl+Comma')
    expect(chordOf(ev('&', 'Digit1', 'c'))).toBe('Ctrl+1')
    expect(chordOf(ev('Dead', 'Backquote', 'c'))).toBe('Ctrl+Backquote')
    expect(chordOf(ev('Tab', 'Tab', 'cs'))).toBe('Ctrl+Shift+Tab')
  })

  it('bộ gõ đang giữ phím thì lấy theo vị trí', () => {
    expect(chordOf(ev('Process', 'KeyK', 'c'))).toBe('Ctrl+K')
  })

  it('bỏ qua phím bổ trợ đứng một mình, phím Windows và AltGr', () => {
    expect(chordOf(ev('Control', 'ControlLeft', 'c'))).toBeNull()
    expect(chordOf(ev('k', 'KeyK', 'cm'))).toBeNull()
    expect(chordOf(ev('@', 'KeyQ', 'ca', true))).toBeNull()
  })
})

describe('phím dùng được', () => {
  it('mọi phím mặc định hợp lệ và không trùng nhau', () => {
    const all = HOTKEY_IDS.flatMap((id) => [HOTKEYS[id].key, HOTKEYS[id].also ?? []].flat())
    for (const c of all) expect([c, isChord(c), chordProblem(c)]).toEqual([c, true, null])
    expect(new Set(all).size).toBe(all.length)
  })

  it('chặn phím gõ chữ, phím sửa chữ và phím của Windows', () => {
    for (const c of ['K', 'Shift+K', 'Tab']) expect(chordProblem(c)).toBe('modifier')
    for (const c of ['Ctrl+C', 'Ctrl+V', 'Ctrl+Z', 'Ctrl+S', 'Ctrl+Enter', 'Ctrl+Shift+V', 'Alt+F4', 'Alt+Tab', 'Ctrl+ArrowLeft']) expect(chordProblem(c)).toBe('reserved')
    for (const c of ['F6', 'Ctrl+J', 'Alt+J', 'Ctrl+Shift+C']) expect(chordProblem(c)).toBeNull()
  })
})

describe('đổi phím', () => {
  it('phím mới có hiệu lực, phím cũ thôi', () => {
    const b = bindings(save({}, 'palette', 'Ctrl+J'))
    expect(b.keys.palette).toBe('Ctrl+J')
    expect(b.ids.get('Ctrl+J')).toBe('palette')
    expect(b.ids.has('Ctrl+K')).toBe(false)
  })

  it('lấy phím của lệnh khác thì lệnh đó mất phím, trả lại thì phải đặt lại', () => {
    const c = save({}, 'palette', 'Ctrl+B')
    expect(c).toEqual({ palette: 'Ctrl+B', sidebar: '' })
    expect(bindings(c).keys.sidebar).toBe('')
    expect(save(c, 'palette', 'Ctrl+K')).toEqual({ sidebar: '' })
  })

  it('đặt lại đúng phím mặc định thì không lưu gì; tắt thì lưu rỗng', () => {
    expect(save({ palette: 'Ctrl+J' }, 'palette', 'Ctrl+K')).toEqual({})
    expect(bindings(save({}, 'palette', '')).ids.has('Ctrl+K')).toBe(false)
  })

  it('phím thứ hai của đóng ô: chỉ khi còn mặc định, lệnh khác lấy được mà đóng ô vẫn còn phím chính', () => {
    expect(bindings({}).ids.get('Ctrl+Shift+W')).toBe('closeCell')
    expect(bindings({ closeCell: 'Ctrl+J' }).ids.has('Ctrl+Shift+W')).toBe(false)
    const c = save({}, 'layout', 'Ctrl+Shift+W')
    expect(c).toEqual({ layout: 'Ctrl+Shift+W' })
    expect(bindings(c).keys.closeCell).toBe('Ctrl+W')
    expect(bindings(c).ids.get('Ctrl+Shift+W')).toBe('layout')
  })

  it('file cài đặt hỏng: bỏ lệnh lạ, tổ hợp sai, phím cấm', () => {
    expect(normalizeHotkeys({ palette: 'ctrl k', settings: 'Ctrl+C', theme: 5, nope: 'Ctrl+J', files: 'Ctrl+J', web: '', sidebar: 'Ctrl+B' })).toEqual({ files: 'Ctrl+J', web: '' })
    expect(normalizeHotkeys(null)).toEqual({})
    // Hai lệnh cùng một phím (sửa tay): một lệnh được, lệnh kia chưa có phím.
    const b = bindings({ files: 'Ctrl+J', web: 'Ctrl+J' })
    expect([b.keys.files, b.keys.web].sort()).toEqual(['', 'Ctrl+J'])
  })
})

it('nhãn: dấu theo bàn phím đang dùng', () => {
  expect(chordLabel('Ctrl+Backquote')).toBe('Ctrl+`')
  expect(chordLabel('Ctrl+Backquote', new Map([['Backquote', '^']]))).toBe('Ctrl+^')
  expect(chordLabel('Ctrl+Comma')).toBe('Ctrl+,')
  expect(chordLabel('Alt+ArrowLeft')).toBe('Alt+←')
})
