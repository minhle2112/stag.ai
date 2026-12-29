import { describe, expect, it } from 'vitest'
import { messageParts, quoteImages, quoteRef, splitQuotes, withQuotes } from './quotes'

describe('quotes', () => {
  it('ghép rồi tách ra đúng như cũ', () => {
    const sent = withQuotes(['một\n\nhai', 'ba'], 'trả lời')
    expect(sent).toBe('> một\n>\n> hai\n\n> ba\n\ntrả lời')
    expect(splitQuotes(sent)).toEqual({ quotes: ['một\n\nhai', 'ba'], rest: 'trả lời' })
    expect(messageParts(sent)).toEqual([{ quote: 'một\n\nhai' }, { quote: 'ba' }, { text: 'trả lời' }])
  })
  it('không có trích dẫn thì giữ nguyên', () => {
    expect(withQuotes([], 'a')).toBe('a')
    expect(splitQuotes('a > b\n> c')).toEqual({ quotes: [], rest: 'a > b\n> c' })
    expect(messageParts('a > b\n> c')).toEqual([{ text: 'a > b\n> c' }])
  })
  it('đoạn từ file: có chỗ, có lời nhắn riêng, vẽ lại đúng thứ tự', () => {
    const sent = withQuotes([{ text: 'const a = 1', ref: 'src/a.ts:3', note: 'đổi thành 2' }, { text: '- x\n+ y', ref: 'b.md' }], 'làm cả hai')
    expect(sent).toBe('> `src/a.ts:3`\n> const a = 1\n\nđổi thành 2\n\n> `b.md`\n> - x\n> + y\n\nlàm cả hai')
    expect(messageParts(sent)).toEqual([{ quote: 'const a = 1', ref: 'src/a.ts:3' }, { text: 'đổi thành 2' }, { quote: '- x\n+ y', ref: 'b.md' }, { text: 'làm cả hai' }])
  })
  it('dòng "> " người dùng dán ở giữa tin không thành trích dẫn', () => {
    expect(messageParts('log:\n> npm run build\nxong')).toEqual([{ text: 'log:\n> npm run build\nxong' }])
  })
  it('cảnh video: ảnh đánh số theo thứ tự, vẽ lại có chỗ và mốc', () => {
    const pic = (d: string) => ({ url: '', image: { mediaType: 'image/jpeg', data: d } })
    const list = [{ text: 'Cảnh ở 0:01.0', ref: 'v.mp4 @ 0:01.0', note: 'sửa chữ', picture: pic('A') }, 'chữ', { text: 'Cảnh ở 0:02.0', ref: 'v.mp4 @ 0:02.0', picture: pic('B') }]
    const sent = withQuotes(list, '')
    expect(sent).toContain('> `v.mp4 @ 0:01.0`\n> Cảnh ở 0:01.0 [image 1]\n\nsửa chữ')
    expect(sent).toContain('> Cảnh ở 0:02.0 [image 2]')
    expect(quoteImages(list).map((i) => i.data)).toEqual(['A', 'B'])
    expect(messageParts(sent)[0]).toEqual({ quote: 'Cảnh ở 0:01.0 [image 1]', ref: 'v.mp4 @ 0:01.0' })
  })
  it('chỗ của đoạn', () => {
    expect([quoteRef('a.md'), quoteRef('a.md', 3), quoteRef('a.md', 3, 3), quoteRef('a.md', 3, 9)]).toEqual(['a.md', 'a.md:3', 'a.md:3', 'a.md:3-9'])
  })
})
