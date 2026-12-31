import { describe, expect, it } from 'vitest'
import { FLY_START, flyKey, flyOpen, flyPanels, headingTo, placeFly, type FlyPanel, type FlyResult, type FlyState } from './flyLogic'

const root: FlyPanel = {
  id: 'root',
  sections: [
    { id: 'a', items: [{ id: 'skill', label: 'skill' }] },
    {
      id: 'b',
      items: [
        {
          id: 'model',
          label: 'Model',
          sub: {
            id: 'm',
            sections: [
              {
                id: 'm',
                items: [
                  { id: 'opus', label: 'Opus', num: 1 },
                  { id: 'haiku', label: 'Haiku', checked: true, num: 2 },
                  { id: 'effort', label: 'Effort', sub: { id: 'e', sections: [{ id: 'e', items: [{ id: 'low', label: 'low' }] }] } }
                ]
              }
            ]
          }
        }
      ]
    }
  ]
}
const run = (keys: string[], typing = true): { state: FlyState; last: FlyResult | null } => {
  let state = FLY_START
  let last: FlyResult | null = null
  for (const k of keys) {
    last = flyKey(root, state, k, typing)
    if (last && 'state' in last) state = last.state
  }
  return { state, last }
}

describe('flyKey', () => {
  it('xuống tới mục có menu con, → bung và đứng ở mục đang dùng, ← quay lại đúng mục cha', () => {
    expect(run(['ArrowDown', 'ArrowDown', 'ArrowRight']).state).toEqual({ open: ['model'], sel: ['model', 'haiku'] })
    expect(run(['ArrowDown', 'ArrowDown', 'ArrowRight', 'ArrowLeft']).state).toEqual({ open: [], sel: ['model'] })
  })
  it('đi được tới tầng ba và chọn', () => {
    const { last } = run(['ArrowUp', 'Enter', 'ArrowDown', 'Enter', 'Enter'])
    expect(last).toMatchObject({ pick: { id: 'low' } })
  })
  it('chưa sáng mục nào: Enter không làm gì (không gửi "/"), Esc đóng', () => {
    expect(run(['Enter']).last).toEqual({ state: FLY_START })
    expect(run(['Escape']).last).toEqual({ close: true })
  })
  it('phím số chỉ chọn ở tầng có số; ở tầng gốc để ô nhập lọc', () => {
    expect(run(['1']).last).toBeNull()
    expect(run(['ArrowUp', 'ArrowRight', '1']).last).toMatchObject({ pick: { id: 'opus' } })
  })
  it('đang gõ ở ô nhập: ← → ở tầng gốc thuộc về con trỏ', () => {
    expect(run(['ArrowDown', 'ArrowRight']).last).toBeNull()
    expect(run(['ArrowDown', 'ArrowRight'], false).last).not.toBeNull()
  })
})

describe('tầng menu', () => {
  it('mục đang bung biến mất thì thôi hiện tầng con', () => {
    expect(flyPanels(root, { open: ['khac'], sel: ['khac', ''] })).toHaveLength(1)
  })
  it('rê chuột sang mục khác cùng tầng thì đóng tầng con cũ', () => {
    const s = flyOpen(root, FLY_START, 0, 'model', false)
    expect(s).toEqual({ open: ['model'], sel: ['model', ''] })
    expect(flyOpen(root, s, 0, 'skill', false)).toEqual({ open: [], sel: ['skill'] })
  })
  it('đặt bên phải; hết chỗ thì lật sang trái, hai bên đều hết mới lùi vào trong khung', () => {
    expect(placeFly({ left: 10, right: 260, top: 100, w: 200, h: 150, W: 900, H: 600 })).toEqual({ left: 262, top: 94 })
    expect(placeFly({ left: 640, right: 890, top: 550, w: 200, h: 150, W: 900, H: 600 })).toEqual({ left: 438, top: 444 })
    expect(placeFly({ left: 10, right: 260, top: 100, w: 200, h: 150, W: 400, H: 600 })).toEqual({ left: 194, top: 94 })
  })
})

describe('headingTo: chuột có đang sang menu con không', () => {
  const box = { left: 300, right: 600, top: 100, bottom: 400 }
  const from = { x: 200, y: 350 }
  it('rê chéo / ngang sang menu con: có', () => {
    expect(headingTo(from, { x: 210, y: 350 }, box)).toBe(true)
    expect(headingTo(from, { x: 210, y: 335 }, box)).toBe(true)
  })
  it('đi thẳng lên / xuống, hơi lệch, hoặc lùi lại: không → đổi mục ngay', () => {
    expect(headingTo(from, { x: 200, y: 330 }, box)).toBe(false)
    expect(headingTo(from, { x: 203, y: 330 }, box)).toBe(false)
    expect(headingTo(from, { x: 201, y: 370 }, box)).toBe(false)
    expect(headingTo(from, { x: 190, y: 350 }, box)).toBe(false)
  })
  it('sang phải nhưng trượt ra ngoài mép menu con: không', () => {
    expect(headingTo(from, { x: 210, y: 360 }, box)).toBe(false)
  })
  it('menu con nằm bên trái cũng đúng', () => {
    const left = { left: 0, right: 100, top: 100, bottom: 400 }
    expect(headingTo(from, { x: 190, y: 345 }, left)).toBe(true)
    expect(headingTo(from, { x: 210, y: 345 }, left)).toBe(false)
  })
})
