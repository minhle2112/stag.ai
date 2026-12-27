import { describe, expect, it } from 'vitest'
import { codeBlockHtml, renderChatMarkdown, withCaret } from './chatMarkdown'

describe('renderChatMarkdown', () => {
  it('không để HTML thô lọt qua', () => {
    const html = renderChatMarkdown('<img src=x onerror=alert(1)> và <script>x</script>')
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<script')
    expect(html).toContain('&lt;img')
  })

  it('đoạn, đậm, nghiêng, code dòng, danh sách', () => {
    const html = renderChatMarkdown('Xin **chào** *bạn* `x`\n\n- một\n- hai')
    expect(html).toContain('<strong>chào</strong>')
    expect(html).toContain('<em>bạn</em>')
    expect(html).toContain('<code>x</code>')
    expect(html).toContain('<li>hai</li>')
  })

  it('khối code: nhãn ngôn ngữ, nút Sao chép, tô màu, escape', () => {
    const html = renderChatMarkdown('```ts\nconst a = "<b>"\n```')
    expect(html).toContain('data-copy')
    expect(html).toContain('>ts</span>')
    expect(html).toContain('text-code-kw')
    expect(html).toContain('&lt;b&gt;')
    expect(html).not.toContain('<b>')
  })

  it('khối diff tô theo dấu đầu dòng', () => {
    const html = codeBlockHtml('+thêm\n-bớt\n giữ', 'diff')
    expect(html).toContain('text-work">+thêm')
    expect(html).toContain('text-danger">-bớt')
  })

  it('tên ngôn ngữ và nút chép không lẫn vào chữ bôi đen', () => {
    expect(codeBlockHtml('x', 'ts')).toMatch(/<div class="[^"]*\bselect-none\b[^"]*"><span[^>]*>ts<\/span><button/)
  })

  it('ngôn ngữ lạ chỉ escape', () => {
    const html = codeBlockHtml('a < b', 'whatever')
    expect(html).toContain('a &lt; b')
    expect(html).not.toContain('<span class="text-')
  })

  it('link http(s) có data-href, không có href; link khác chỉ là chữ', () => {
    const html = renderChatMarkdown('[a](https://x.dev/p) [b](khac) [c](javascript:alert(1))')
    expect(html).toContain('data-href="https://x.dev/p"')
    expect(html).not.toMatch(/\shref="/)
    // markdown-it không tạo link cho javascript: — chỉ còn là chữ thường.
    expect(html).not.toContain('data-href="javascript')
    expect(html).toContain('md-link-other')
  })

  it('code trong dòng trông như đường dẫn thì bấm được', () => {
    const html = renderChatMarkdown('`src/a/b.ts:12` và `and/or`')
    expect(html).toContain('data-path="src/a/b.ts:12"><code>src/a/b.ts:12</code></a>')
    expect(html).toContain('<code>and/or</code>')
    expect(html.match(/data-path/g)).toHaveLength(1)
  })

  it('link tới file có data-path (đã giải mã), code bên trong không lồng thêm link', () => {
    const html = renderChatMarkdown('[`src/a b.ts`](<src/a b.ts#L3>) [x](docs/ghi%20chu.md)')
    expect(html).toContain('data-path="src/a b.ts#L3"')
    expect(html).toContain('data-path="docs/ghi chu.md"')
    expect(html.match(/<a /g)).toHaveLength(2)
    expect(html).not.toContain('data-href')
  })

  it('đường dẫn không thoát được khỏi thuộc tính', () => {
    for (const s of ['`a"onclick="x"/b.ts`', "`a' x='/b.ts`", '`<img src=x>/b.ts`', '[a](a%22%20onclick=%22x/b.ts)', '[a](%3Cimg%3E/b.ts)', '`a&quot;/b.ts`']) {
      const html = renderChatMarkdown(s)
      expect(html, s).not.toMatch(/<img|"\s*onclick|<a [^>]*\sx=/)
    }
    expect(renderChatMarkdown('`a&b/c.ts`')).toContain('data-path="a&amp;b/c.ts"')
  })

  it('link trần được nhận, "index.ts" không bị biến thành link', () => {
    const html = renderChatMarkdown('xem https://example.com và index.ts')
    expect(html).toContain('data-href="https://example.com"')
    expect(html).not.toContain('data-href="http://index.ts"')
  })

  it('bảng nằm trong khung cuộn ngang', () => {
    const html = renderChatMarkdown('| a | b |\n|---|---|\n| 1 | 2 |')
    expect(html).toContain('<div class="my-2 overflow-x-auto"><table>')
    expect(html).toContain('</table></div>')
  })

  it('việc cần làm thành ô tick chỉ đọc', () => {
    const html = renderChatMarkdown('- [x] xong\n- [ ] chưa')
    expect(html).toContain('type="checkbox" class="md-task" disabled checked')
    expect(html.match(/md-task/g)).toHaveLength(2)
  })

  it('ảnh markdown thành chip chữ', () => {
    const html = renderChatMarkdown('![sơ đồ](http://x/a.png)')
    expect(html).not.toContain('<img')
    expect(html).toContain('sơ đồ')
  })
})

describe('con trỏ stream', () => {
  it('chèn trước thẻ đóng của đoạn cuối', () => {
    const html = renderChatMarkdown('Xin chào', { caret: true })
    expect(html).toMatch(/Xin chào<span class="cc-caret[^"]*"><\/span><\/p>/)
  })

  it('chèn vào mục danh sách cuối', () => {
    const html = withCaret(renderChatMarkdown('- a\n- b'))
    expect(html).toMatch(/b<span class="cc-caret[^"]*"><\/span><\/li>/)
  })

  it('cuối là khối code: thêm sau cùng, không vỡ HTML', () => {
    const html = renderChatMarkdown('```js\nx\n```', { caret: true })
    expect(html.endsWith('</span>')).toBe(true)
    expect(html.indexOf('cc-caret')).toBeGreaterThan(html.indexOf('</pre>'))
  })

  it('không bật thì không có con trỏ', () => {
    expect(renderChatMarkdown('a')).not.toContain('cc-caret')
  })

  it('breaks chỉ có tác dụng cho lần gọi đó', () => {
    expect(renderChatMarkdown('a\nb', { breaks: true })).toContain('<br>')
    expect(renderChatMarkdown('a\nb')).not.toContain('<br>')
  })

  it('link file:///C:/… của agy thành link file bấm được, file: trỏ sang máy khác thì không', () => {
    const html = renderChatMarkdown('Đã sửa [note.txt](file:///C:/proj/my%20app/note.txt)')
    expect(html).toContain('>note.txt</a>')
    expect(html).toContain('data-path="file:///C:/proj/my app/note.txt"')
    expect(html).not.toContain('href=')
    expect(renderChatMarkdown('[x](file://server/share/a.txt)')).not.toContain('<a')
    expect(renderChatMarkdown('[x](javascript:alert(1))')).not.toContain('<a')
  })

  it('nhận ra chữ có Markdown hay chữ thường canh bằng khoảng trắng', async () => {
    const { looksMarkdown } = await import('./chatMarkdown')
    expect(looksMarkdown('## Context\n\n| a | b |')).toBe(true)
    expect(looksMarkdown('dùng `npm`')).toBe(true)
    expect(looksMarkdown('Current session: 9% used\n  88%  Start fresh · run /clear')).toBe(false)
  })
})
