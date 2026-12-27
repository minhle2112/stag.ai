import { describe, expect, it } from 'vitest'
import { dropIndex } from './tabDrag'

const boxes = [
  { left: 0, width: 100 },
  { left: 102, width: 60 },
  { left: 164, width: 180 }
]
describe('chỗ thả khi kéo tab', () => {
  it('vượt quá giữa tab bên cạnh mới đổi chỗ', () => {
    expect([0, 31, 33, 153, 155, 999].map((dx) => dropIndex(boxes, 0, dx))).toEqual([0, 0, 1, 1, 2, 2])
  })
  it('kéo sang trái', () => {
    expect([-31, -33, -113, -115, -999].map((dx) => dropIndex(boxes, 2, dx))).toEqual([2, 1, 1, 0, 0])
  })
  it('tab giữa đi được cả hai phía; một tab thì đứng yên', () => {
    expect([-60, 0, 100].map((dx) => dropIndex(boxes, 1, dx))).toEqual([0, 1, 2])
    expect(dropIndex([{ left: 0, width: 50 }], 0, 400)).toBe(0)
  })
})
