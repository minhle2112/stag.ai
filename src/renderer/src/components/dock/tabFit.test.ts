import { describe, expect, it } from 'vitest'
import { fitTabs, MORE_W, TAB_MIN } from './tabFit'

const base = { gap: 2, active: 0, from: 0 }
const total = (w: Array<number | null>): number => w.reduce<number>((s, x) => s + (x === null ? 0 : x + 2), -2)

describe('fitTabs', () => {
  it('đủ chỗ: đúng độ rộng tên', () => {
    expect(fitTabs([90, 150, 60], { ...base, room: 400 }).widths).toEqual([90, 150, 60])
    expect(fitTabs([], { ...base, active: -1, room: 400 }).widths).toEqual([])
  })

  it('thiếu chỗ: tab dài co về cùng mức, tab ngắn giữ nguyên, không vượt quá chỗ', () => {
    const { widths } = fitTabs([200, 200, 80, 200], { ...base, room: 500 })
    expect(widths[2]).toBe(80)
    expect(widths[0]).toBe(widths[1])
    expect(total(widths)).toBeLessThanOrEqual(500)
    expect(total(widths)).toBeGreaterThan(494)
  })

  it('hết mức co: tab thừa vào menu, tab đang xem luôn hiện', () => {
    const many = Array.from({ length: 12 }, () => 180)
    const first = fitTabs(many, { ...base, room: 400 })
    expect(first.widths[0]).toBeGreaterThanOrEqual(TAB_MIN)
    expect(first.widths.filter((w) => w === null).length).toBeGreaterThan(0)
    expect(total(first.widths)).toBeLessThanOrEqual(400 - MORE_W)
    const last = fitTabs(many, { ...base, active: 11, from: first.from, room: 400 })
    expect(last.widths[11]).not.toBeNull()
    expect(last.widths[0]).toBeNull()
    // Chuyển sang tab đang hiện: hàng đứng yên.
    expect(fitTabs(many, { ...base, active: last.from + 1, from: last.from, room: 400 }).from).toBe(last.from)
    for (const f of [first, last]) for (const w of f.widths) if (w !== null) expect(w).toBeGreaterThanOrEqual(TAB_MIN)
  })

  it('vừa đóng tab bằng chuột: tab ẩn phía trước chưa vào lại', () => {
    const o = { ...base, active: 3, room: 380, from: 2 }
    expect(fitTabs([120, 120, 120, 120], { ...o, stay: true }).from).toBe(2)
    expect(fitTabs([120, 120, 120, 120], o).from).toBeLessThan(2)
  })

  it('tab chia đôi: hai thẻ dính nhau, mỗi thẻ co như một tab', () => {
    expect(fitTabs([[90, 150], 60], { ...base, room: 400 }).widths).toEqual([240, 60])
    const { widths, cap } = fitTabs([[200, 80], 200], { ...base, room: 402 })
    expect(widths).toEqual([cap + 80, cap])
    expect(fitTabs([[180, 180], 180], { ...base, room: 300 }).widths).toEqual([expect.any(Number), null])
  })

  it('khung hẹp: chỉ còn tab đang xem, đủ tên; các tab khác vào menu', () => {
    expect(fitTabs([165, 165, 165], { ...base, active: 1, room: 250 }).widths).toEqual([null, 165, null])
  })

  it('khung rất hẹp vẫn hiện tab đang xem', () => {
    const f = fitTabs([180, 180, 180], { ...base, active: 1, room: 90 })
    // 90 trừ nút "Tab khác": tab đang xem co theo, không tràn khỏi hàng.
    expect(f.widths).toEqual([null, 58, null])
  })

  it('vừa đóng tab: giữ mức trần cũ, không nở ra', () => {
    const before = fitTabs([200, 200, 200, 200], { ...base, room: 500 })
    const after = fitTabs([200, 200, 200], { ...base, room: 500, cap: before.cap })
    expect(after.widths[0]).toBe(before.widths[0])
    expect(fitTabs([200, 200, 200], { ...base, room: 500 }).widths[0]).toBeGreaterThan(before.widths[0]!)
  })
})
