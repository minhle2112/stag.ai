import { describe, expect, it } from 'vitest'
import { parsePane } from './paneWindow'

describe('địa chỉ của cửa sổ riêng', () => {
  it('đọc workspace và khung từ hash; trang thường thì null', () => {
    expect(parsePane('#pane=ws-1%7Cw9')).toEqual({ wsId: 'ws-1', id: 'w9' })
    expect(parsePane('#pane=ws-1|w9')).toEqual({ wsId: 'ws-1', id: 'w9' })
    expect(parsePane('')).toBeNull()
    expect(parsePane(undefined)).toBeNull()
  })
})
