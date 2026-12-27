import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { agyLastContext, itemsFromAgyTranscript, loadAgyHistory } from './agyHistory'

// Dòng nhật ký thật của agy 1.6.4 (đường dẫn rút gọn).
let n = 0
const at = (s: number): string => `2026-12-27T20:03:${String(s).padStart(2, '0')}Z`
const user = (s: number, text: string, extra: object = {}): object => ({
  step_index: n++,
  source: 'USER_EXPLICIT',
  type: 'USER_INPUT',
  status: 'DONE',
  created_at: at(s),
  content: `<USER_REQUEST>\n${text}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: 2026-12-27T21:03:25+01:00.\n</ADDITIONAL_METADATA>`,
  ...extra
})
const model = (s: number, extra: object): object => ({ step_index: n++, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: at(s), model: 'gemini-4-neon-high', input_tokens: 2511, cache_read_tokens: 11097, output_tokens: 637, ...extra })
const result = (s: number, text: string, extra: object = {}): object => ({
  step_index: n++,
  source: 'MODEL',
  type: 'GENERIC',
  status: 'DONE',
  created_at: at(s),
  content: `Created At: 2026-12-27T21:03:${s}+01:00\nCompleted At: 2026-12-27T21:03:${s + 1}+01:00\n${text}`,
  ...extra
})
const jsonl = (rows: object[]): string => rows.map((r) => JSON.stringify(r)).join('\n') + '\n'

describe('itemsFromAgyTranscript', () => {
  it('kết quả tool ghép theo thứ tự gọi, giờ thật, chặn bởi hook = bị từ chối', () => {
    const items = itemsFromAgyTranscript(
      jsonl([
        user(25, 'Đổi file giúp tôi'),
        model(25, {
          thinking: 'Xem trước.\n\n',
          tool_calls: [
            { name: 'call_mcp_tool', args: { Arguments: {}, ServerName: 'stag', ToolName: 'task_list' } },
            { name: 'edit_file', args: { Path: 'C:\\proj\\note.txt', Replacement: 'line 1', Target: 'line one' } },
            { name: 'write_file', args: { Content: 'abc', Path: 'C:\\proj\\new.txt' } },
            { name: 'run_command', args: { CommandLine: 'echo hi', toolSummary: 'Echo' } }
          ]
        }),
        result(35, 'no tasks, code word FIG'),
        result(36, 'Encountered error in step execution: tool call denied by pre-tool hook: LOCKED by Bob', { status: 'ERROR', error: 'tool call denied by pre-tool hook: LOCKED by Bob' }),
        result(36, 'Created file.'),
        result(36, 'Command exited with code 0.\n\nCommand output:\nhi\r\n', { exit_code: 0 }),
        model(37, { content: 'Xong.' })
      ])
    )
    expect(items).toMatchObject([
      { kind: 'user', text: 'Đổi file giúp tôi', origin: 'user', at: '2026-12-27T20:03:25.000Z' },
      {
        kind: 'assistant',
        streaming: false,
        blocks: [
          { type: 'thinking' },
          { name: 'mcp__stag__task_list', state: 'ok', output: 'no tasks, code word FIG' },
          { name: 'Edit', state: 'denied', output: 'tool call denied by pre-tool hook: LOCKED by Bob' },
          { name: 'Write', state: 'ok', input: { file_path: 'C:\\proj\\new.txt', content: 'abc' } },
          { name: 'Bash', state: 'ok', output: 'hi' },
          { type: 'text', text: 'Xong.' }
        ]
      },
      { kind: 'turn', outcome: 'success', durationMs: 12_000 }
    ])
  })

  it('lượt bị ngắt; lời mở của app và tin của agent khác giữ nhãn', () => {
    const items = itemsFromAgyTranscript(
      jsonl([
        user(1, 'Start a new session.'),
        model(2, { content: 'Chào' }),
        user(5, '[stag.ai] Message from agent "Bob" (id 1):\n\nviết truyện'),
        model(6, { status: 'CANCELED', content: 'The lighthouse' })
      ])
    )
    expect(items).toMatchObject([{ origin: 'app' }, {}, { outcome: 'success' }, { origin: 'agent', from: 'Bob', text: 'viết truyện' }, {}, { kind: 'turn', outcome: 'interrupted' }])
  })

  it('tin gửi giữa lượt không cắt lượt', () => {
    const items = itemsFromAgyTranscript(
      jsonl([
        user(22, 'Chạy lần lượt'),
        model(22, { tool_calls: [{ name: 'run_command', args: { CommandLine: 'ping' } }] }),
        result(25, 'Command exited with code 0.\n\nNo output from the command.'),
        user(28, 'Extra'),
        model(29, { content: 'BANANA' })
      ])
    )
    expect(items.map((i) => i.kind)).toEqual(['user', 'assistant', 'user', 'assistant', 'turn'])
  })

  it('/compact và tự nén; ask_question hiện câu hỏi, không phải lỗi', () => {
    const items = itemsFromAgyTranscript(
      jsonl([
        user(1, 'a'),
        model(2, { content: 'b', input_tokens: 80_000 }),
        user(3, '/compact'),
        { source: 'SYSTEM', type: 'CHECKPOINT', status: 'DONE', created_at: at(4), content: '# Resuming from a compaction' },
        user(5, 'hỏi đi'),
        model(6, { tool_calls: [{ name: 'ask_question', args: { questions: [{ is_multi_select: false, options: ['Tea', 'Coffee'], question: 'Tea or coffee?' }] } }] }),
        user(9, 'Tea'),
        { source: 'SYSTEM', type: 'CHECKPOINT', status: 'DONE', created_at: at(9), content: '# Resuming' },
        model(10, { content: 'ok' })
      ])
    )
    expect(items.map((i) => i.kind)).toEqual(['user', 'assistant', 'turn', 'user', 'compact', 'turn', 'user', 'assistant', 'turn', 'user', 'compact', 'assistant', 'turn'])
    expect(items[4]).toMatchObject({ trigger: 'manual', preTokens: 91_734, postTokens: 14_245 })
    expect(items[7]).toMatchObject({ blocks: [{ name: 'AskUserQuestion', state: 'ok' }, { type: 'text', text: 'Tea or coffee?\n- [1] Tea\n- [2] Coffee' }] })
    expect(items[8]).toMatchObject({ outcome: 'success' })
    expect(items[10]).toMatchObject({ trigger: 'auto' })
  })

  it('dòng hỏng, dòng đầu bị cắt, tool chưa có kết quả', () => {
    const text = `ời gọi cụt"}\nkhông phải json\n${jsonl([user(1, 'x'), model(2, { tool_calls: [{ name: 'run_command', args: { CommandLine: 'a' } }, { name: 'read_file', args: { Path: 'C:\\proj\\a' } }] })])}`
    const items = itemsFromAgyTranscript(text, true)
    expect(items).toMatchObject([{ kind: 'user' }, { blocks: [{ state: 'error' }, { state: 'error' }] }, { outcome: 'interrupted' }])
    expect(itemsFromAgyTranscript('')).toEqual([])
  })
})

describe('đọc từ đĩa', () => {
  let dir = ''
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('ảnh lấy từ thư mục của hội thoại; context cuối; thiếu file → rỗng', async () => {
    dir = mkdtempSync(join(tmpdir(), 'agy-hist-'))
    const logs = join(dir, '.system_generated', 'logs')
    mkdirSync(logs, { recursive: true })
    mkdirSync(join(dir, '.user_uploaded'))
    writeFileSync(join(dir, '.user_uploaded', 'm1.png'), 'PNG')
    const file = join(logs, 'transcript_full.jsonl')
    const media = [
      { mime_type: 'image/png', uri: 'C:/gone/home/.user_uploaded/m1.png' },
      { mime_type: 'application/pdf', uri: 'C:/gone/m2.pdf' }
    ]
    writeFileSync(file, jsonl([user(1, 'màu gì?', { media }), model(2, { content: 'Red' })]))
    expect((await loadAgyHistory(file))[0]).toMatchObject({ kind: 'user', images: 1, imageData: [{ mediaType: 'image/png', data: Buffer.from('PNG').toString('base64') }], docs: ['PDF'] })
    expect(await agyLastContext(file)).toMatchObject({ used: 14_245 })
    expect(await loadAgyHistory(join(dir, 'không có'))).toEqual([])
    expect(await loadAgyHistory(null)).toEqual([])
    expect(await agyLastContext(null)).toBeNull()
  })
})
