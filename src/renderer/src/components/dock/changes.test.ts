import { describe, expect, it, vi } from 'vitest'
import type { DiffLine } from '@shared/files'

vi.mock('../../store/plugins', () => ({ pluginErr: String }))
const { diffHtml, hunkLabel, splitRel, totals } = await import('./changes')

describe('tab Thay đổi', () => {
  it('totals bỏ qua file không đếm được dòng', () => {
    expect(
      totals([
        { rel: 'a', status: 'modified', add: 3, del: 1 },
        { rel: 'b.png', status: 'added', add: null, del: null },
        { rel: 'c', status: 'deleted', add: 0, del: 5 }
      ])
    ).toEqual({ add: 3, del: 6 })
  })

  it('splitRel tính từ thư mục đang xem', () => {
    expect(splitRel('apps/web/src/a.ts', 'apps/web')).toEqual({ dir: 'src/', name: 'a.ts' })
    expect(splitRel('apps/web2/a.ts', 'apps/web')).toEqual({ dir: 'apps/web2/', name: 'a.ts' })
    expect(splitRel('a.ts', '')).toEqual({ dir: '', name: 'a.ts' })
  })

  it('hunkLabel chỉ giữ tên hàm', () => {
    expect(hunkLabel('@@ -1,3 +1,4 @@ function x() {')).toBe('function x() {')
    expect(hunkLabel('@@ -1 +1 @@')).toBe('')
    expect(hunkLabel('')).toBe('')
  })

  it('diffHtml: escape, và chú thích mở ở dòng bị bớt không lan sang bản mới', () => {
    const lines: DiffLine[] = [
      { t: '@', s: '' },
      { t: '-', a: 1, s: '/* cu' },
      { t: '+', b: 1, s: 'a < b' },
      { t: ' ', a: 2, b: 2, s: 'x' },
      { t: '@', s: '' },
      { t: '-', a: 9, s: 'y' }
    ]
    const html = diffHtml(lines, 'a.ts')
    expect(html[0]).toBe('')
    expect(html[1]).toContain('text-code-cm')
    expect(html.slice(2)).toEqual(['a &lt; b', 'x', '', 'y'])
  })
})
