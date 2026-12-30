import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ BrowserWindow: class {}, screen: {} }))
import { dropTarget, type DragWindow } from './tabDrag'

const main: DragWindow = { key: null, bounds: { x: 0, y: 0, width: 1000, height: 800 } }
const pane: DragWindow = { key: 'w|p1', bounds: { x: 900, y: 100, width: 500, height: 500 } }
const other: DragWindow = { key: 'v|p2', bounds: { x: 1500, y: 0, width: 300, height: 300 } }

describe('chỗ thả tab kéo khỏi hàng', () => {
  it('từ cửa sổ chính: trong khung bên là thôi, ngoài khung hoặc ngoài cửa sổ là mở cửa sổ mới', () => {
    const to = (x: number, y: number, home = false) => dropTarget({ x, y }, [main, pane, other], null, 'w', home)
    expect(to(800, 400, true)).toBeNull()
    expect(to(200, 400)).toBe('new')
    expect(to(500, 900)).toBe('new')
    expect(to(1200, 300)).toEqual({ panel: 'p1' })
  })
  it('từ cửa sổ riêng: sang cửa sổ chính, hay cửa sổ riêng khác cùng workspace', () => {
    const p3: DragWindow = { key: 'w|p3', bounds: { x: 0, y: 900, width: 100, height: 100 } }
    const to = (x: number, y: number) => dropTarget({ x, y }, [pane, main, other, p3], 'w|p1', 'w', x >= 900 && x < 1400)
    expect(to(200, 400)).toEqual({ panel: 'side' })
    expect(to(50, 950)).toEqual({ panel: 'p3' })
    // Cửa sổ riêng đè lên cửa sổ chính: tính cái nằm trên.
    expect(to(950, 300)).toBeNull()
    // Cửa sổ của workspace khác không nhận tab này.
    expect(to(1600, 100)).toBe('new')
  })
})
