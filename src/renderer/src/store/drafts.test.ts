import { beforeEach, describe, expect, it } from 'vitest'
import { draftText, drafts, focusBox, onDraftAdded, registerBox, restoreDraft, setDraftText } from './drafts'

const img = { id: 'i', url: 'data:', image: { mediaType: 'image/png', data: '' } } as never

beforeEach(() => drafts.clear())

describe('drafts', () => {
  it('đổi chữ giữ ảnh đã đính; hết cả chữ lẫn ảnh thì bỏ', () => {
    drafts.set('a', { text: 'x', images: [img] })
    setDraftText('a', '')
    expect(drafts.get('a')).toMatchObject({ text: '', images: [img] })
    setDraftText('b', 'việc')
    expect(draftText('b')).toBe('việc')
    setDraftText('b', '')
    expect(drafts.has('b')).toBe(false)
  })
  it('tin không gửi được: trả lại ô soạn và báo cho ô đang hiện; đã gõ thứ khác thì thôi', () => {
    let told = 0
    const off = onDraftAdded('a', () => told++)
    restoreDraft('a', { text: 'tin', images: [img], docs: [] })
    expect(drafts.get('a')).toMatchObject({ text: 'tin', images: [img] })
    restoreDraft('a', { text: 'khác', images: [], docs: [] })
    expect(draftText('a')).toBe('tin')
    expect(told).toBe(1)
    off()
  })
  it('focusBox: chỉ khi ô đang hiện', () => {
    let n = 0
    const off = registerBox('a', () => n++)
    expect(focusBox('a')).toBe(true)
    off()
    expect(focusBox('a')).toBe(false)
    expect(n).toBe(1)
  })
})
