import { describe, expect, it } from 'vitest'
import { placeBar, quoteText, toLocal } from './selection'

describe('toLocal', () => {
  it('chia lại theo hệ số zoom của ô', () => {
    // Ô rộng 400px trong bố cục, vẽ ra 600px (zoom 1,5), bắt đầu ở (100, 50) trên màn hình.
    const host = { left: 100, top: 50, right: 700, bottom: 650 }
    expect(toLocal({ left: 250, top: 200, right: 400, bottom: 230 }, host, 400)).toEqual({ left: 100, top: 100, right: 200, bottom: 120 })
  })
  it('không zoom thì chỉ dời gốc', () => {
    expect(toLocal({ left: 30, top: 40, right: 50, bottom: 60 }, { left: 10, top: 10, right: 210, bottom: 110 }, 200)).toEqual({ left: 20, top: 30, right: 40, bottom: 50 })
  })
})

describe('placeBar', () => {
  const at = (left: number, top: number, right: number, bottom: number): { left: number; top: number } => placeBar({ left, top, right, bottom }, 100, 24, 320, 400)
  it('nằm trên vùng chọn, căn giữa', () => {
    expect(at(100, 200, 200, 220)).toEqual({ left: 100, top: 170 })
  })
  it('sát mép trên thì xuống dưới', () => {
    expect(at(100, 10, 200, 30)).toEqual({ left: 100, top: 36 })
  })
  it('không tràn hai bên; chọn dài hơn khung thì bám mép trên', () => {
    expect(at(0, 200, 20, 220).left).toBe(4)
    expect(at(300, 200, 320, 220).left).toBe(216)
    expect(at(0, -500, 320, 900)).toEqual({ left: 110, top: 4 })
  })
})

describe('placeBar khi vùng chọn đã cuộn khuất', () => {
  const at = (top: number): number => placeBar({ left: 100, top, right: 200, bottom: top + 20 }, 100, 24, 320, 400).top
  it('bám mép trên / dưới, quay lại thì theo chữ', () => {
    expect([at(-300), at(900), at(200)]).toEqual([4, 372, 170])
  })
})

describe('quoteText', () => {
  it('gộp dòng trống thừa, bỏ khoảng trắng cuối dòng', () => {
    expect(quoteText('\n a  \r\n\n\n\nb\n')).toBe('a\n\nb')
  })
})
