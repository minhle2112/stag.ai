import { describe, expect, it } from 'vitest'
import { outputSince, terminalInput, terminalTail, TERMINAL_OUT_MAX } from './terminalApi'

describe('terminalInput', () => {
  it('một dòng lệnh + Enter; enter false thì để nguyên trên dấu nhắc', () => {
    expect(terminalInput({ text: 'npm test' })).toBe('npm test\r')
    expect(terminalInput({ text: 'npm test\r\n' })).toBe('npm test\r')
    expect(terminalInput({ text: 'git commit -m "', enter: false })).toBe('git commit -m "')
  })

  it('nhiều dòng: mỗi dòng một Enter', () => {
    expect(terminalInput({ text: 'cd src\nls' })).toBe('cd src\rls\r')
  })

  it('phím đặc biệt: một mình, hoặc sau chữ (không tự thêm Enter)', () => {
    expect(terminalInput({ key: 'Ctrl+C' })).toBe('\x03')
    expect(terminalInput({ key: 'enter' })).toBe('\r')
    expect(terminalInput({ text: 'gi', key: 'tab' })).toBe('gi\t')
  })

  it('lỗi: rỗng, phím lạ, ký tự điều khiển trong text, quá dài', () => {
    expect(() => terminalInput({})).toThrow(/text .* or key/)
    expect(() => terminalInput({ text: '  \n' })).not.toThrow()
    expect(() => terminalInput({ key: 'f13' })).toThrow(/Unknown key/)
    expect(() => terminalInput({ key: 'constructor' })).toThrow(/Unknown key/)
    expect(() => terminalInput({ text: 'echo hi\x1b[A' })).toThrow(/control characters/)
    expect(() => terminalInput({ text: 'x'.repeat(2001) })).toThrow(/too long/)
  })
})

describe('outputSince', () => {
  it('phần mới sau mốc; bộ đệm bị cắt đầu vẫn dò được theo đuôi', () => {
    expect(outputSince('', 'abc')).toBe('abc')
    expect(outputSince('PS C:\\> ', 'PS C:\\> dir\r\nfile.txt')).toBe('dir\r\nfile.txt')
    const before = 'x'.repeat(1000) + 'PROMPT> '
    expect(outputSince(before, before.slice(500) + 'new')).toBe('new')
  })

  it('không còn mốc (đã cuộn mất) → null', () => {
    expect(outputSince('old prompt> ', 'totally different')).toBeNull()
  })
})

describe('terminalTail', () => {
  it('bỏ mã màu, dòng trống đầu cuối, lấy n dòng cuối, lọc theo chữ', () => {
    const raw = '\r\n\x1b[32mPASS\x1b[0m a.test.ts\r\nFAIL b.test.ts\r\nDone\r\n\r\n'
    expect(terminalTail(raw)).toEqual({ text: 'PASS a.test.ts\nFAIL b.test.ts\nDone', count: 3 })
    expect(terminalTail(raw, { lines: 1 }).text).toBe('Done')
    expect(terminalTail(raw, { search: 'fail' })).toEqual({ text: 'FAIL b.test.ts', count: 1 })
  })

  it('ConPTY: đặt con trỏ = xuống dòng, ESC[nC = khoảng trắng (đầu ra thật của cmd)', () => {
    const raw = 'echo one\r\n\x1b[?25lone\x1b[29;1HC:\\proj>echo two\r\ntwo\r\x1b]0;cmd.exe - echo  two\x07\x1b[?25h\n\x1b]0;cmd.exe\x07\nC:\\proj>'
    expect(terminalTail(raw).text).toBe('echo one\none\nC:\\proj>echo two\ntwo\n\nC:\\proj>')
    expect(terminalTail('a\x1b[3Cb').text).toBe('a   b')
  })

  it('giới hạn tổng số ký tự, giữ phần cuối', () => {
    const raw = Array.from({ length: 400 }, (_, i) => `line ${i} ${'y'.repeat(100)}`).join('\n')
    const t = terminalTail(raw, { lines: 1000 })
    expect(t.text.length).toBeLessThanOrEqual(TERMINAL_OUT_MAX)
    expect(t.text.endsWith(`line 399 ${'y'.repeat(100)}`)).toBe(true)
  })
})
