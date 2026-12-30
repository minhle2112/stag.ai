import { describe, expect, it } from 'vitest'
import { codeLineAt, codeY, lineAt, yAt, type Point } from './filePlace'

const points: Point[] = [
  [1, 24],
  [5, 60],
  [7, 160],
  [20, 420]
]

describe('dòng ↔ độ cao', () => {
  it('chia đều giữa hai khối, và đổi ngược lại về đúng chỗ', () => {
    expect(lineAt(points, 60)).toBe(5)
    expect(lineAt(points, 110)).toBe(6)
    for (const y of [24, 45, 60, 130, 160, 300]) expect(yAt(points, lineAt(points, y))).toBeCloseTo(y)
  })

  it('đầu file là 0; trên khối đầu / dưới mốc cuối thì lấy mốc gần nhất', () => {
    expect(lineAt(points, 0)).toBe(0)
    expect(yAt(points, 0)).toBe(0)
    expect(lineAt(points, 10)).toBe(1)
    expect(yAt(points, 0.5)).toBe(24)
    expect(lineAt(points, 900)).toBe(20)
    expect(yAt(points, 99)).toBe(420)
    expect(lineAt([], 50)).toBe(0)
    expect(yAt([], 5)).toBe(0)
  })

  it('mã nguồn: dòng cao cố định', () => {
    expect(codeLineAt(0)).toBe(0)
    expect(codeLineAt(3)).toBe(1)
    expect(codeY(codeLineAt(6000))).toBe(6000)
    expect(codeY(0)).toBe(0)
  })
})
