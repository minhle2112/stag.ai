import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { agyContextWindow, agyLogParser, agyResultText, agyScreenInterrupted, agyUserText, isAgyPrompt, parseAgyContext, parseAgyInterrupt } from './agyTranscript'
import { conversationMarkdown } from './sessionLog'
import { TranscriptWatcher, type ContextSample, type Interrupt } from './transcript'

// Dòng thật của agy 1.6.4 (rút gọn đường dẫn, bỏ response_id).
const J = JSON.stringify
const meta = '\n<ADDITIONAL_METADATA>\nThe current local time is: 2026-12-27T21:03:25+01:00.\n</ADDITIONAL_METADATA>'
const setting = '\n<USER_SETTINGS_CHANGE>\nThe user changed setting `Model Selection` from None to Gemini Neon (High). No need to comment on this change.\n</USER_SETTINGS_CHANGE>'
const user = (text: string, extra = meta): string =>
  J({ step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: '2026-12-27T20:03:25Z', content: `<USER_REQUEST>\n${text}\n</USER_REQUEST>${extra}` })
const plan = (o: Record<string, unknown>): string =>
  J({ step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-27T20:03:32Z', model: 'gemini-4-neon-high', input_tokens: 2913, cache_read_tokens: 10233, output_tokens: 377, ...o })
const result = (content: string, o: Record<string, unknown> = {}): string =>
  J({ step_index: 2, source: 'MODEL', type: 'GENERIC', status: 'DONE', created_at: '2026-12-27T20:03:35Z', content: `Created At: 2026-12-27T21:03:35+01:00\nCompleted At: 2026-12-27T21:03:37+01:00\n${content}`, ...o })

const tools = plan({
  tool_calls: [
    { name: 'call_mcp_tool', args: { Arguments: {}, ServerName: 'stag', ToolName: 'task_list' } },
    { name: 'edit_file', args: { Path: 'C:\\proj\\note.txt', Replacement: 'line 1', Target: 'line one' } },
    { name: 'run_command', args: { CommandLine: 'npm test', WaitMsBeforeAsync: 5000 } }
  ]
})
const denied = result('Encountered error in step execution: tool call denied by pre-tool hook: LOCKED by Bob', { status: 'ERROR', error: 'tool call denied by pre-tool hook: LOCKED by Bob' })
const answer = plan({ created_at: '2026-12-27T20:03:37Z', input_tokens: 2511, cache_read_tokens: 11097, output_tokens: 637, content: 'Xong, **PEAR**.' })
const cancelledText = plan({ status: 'CANCELED', input_tokens: 2137, cache_read_tokens: 10483, output_tokens: 43, content: 'The lighthouse had not burned oil' })
const cancelledTool = J({ step_index: 5, source: 'MODEL', type: 'GENERIC', status: 'CANCELED', created_at: '2026-12-27T20:08:38Z', content: 'Created At: 2026-12-27T21:08:38+01:00\nCompleted At: 2026-12-27T21:08:40+01:00\nStep was canceled' })
const refusal = 'permission check failed for unsandboxed "ping -n 25 127.0.0.1": user denied permission to run command:\nping -n 25 127.0.0.1\nDo not attempt to circumvent this denial.'
const declined = result(`Encountered error in step execution: ${refusal}`, { status: 'ERROR', error: refusal })

describe('độ dài context', () => {
  it('tổng token của lần gọi model gần nhất = usage_update.used của acp', () => {
    expect(parseAgyContext(tools)).toEqual({ used: 13523, model: 'gemini-4-neon-high', at: '2026-12-27T20:03:32Z', size: 1048576 })
    expect(parseAgyContext(cancelledText)?.used).toBe(12663)
    for (const l of [user('PLANNER_RESPONSE'), result('"PLANNER_RESPONSE"'), plan({ input_tokens: 0, cache_read_tokens: 0, output_tokens: 0 }), '{"type":"PLANNER_RESPONSE"', '']) expect(parseAgyContext(l)).toBeNull()
  })
  it('model không biết cửa sổ: không đoán', () => {
    expect(agyContextWindow('gemini-4-carbon-low')).toBe(1048576)
    expect(agyContextWindow('claude-opus-5-5-high')).toBe(1000000)
    expect(agyContextWindow('claude-opus-6')).toBeUndefined()
    expect(parseAgyContext(plan({ model: 'gpt-oss' }))).not.toHaveProperty('size')
  })
})

describe('người dùng ngắt', () => {
  const now = (): string => 'NOW'
  it('Esc lúc đang viết / đang chạy tool / đang hỏi quyền, từ chối quyền', () => {
    // Giờ lúc đọc, không phải created_at (giờ bắt đầu bước, tròn giây: sớm hơn lời nhắn → board bỏ qua).
    expect(parseAgyInterrupt(cancelledText, now)).toEqual({ at: 'NOW', forToolUse: false })
    expect(parseAgyInterrupt(cancelledTool, now)).toEqual({ at: 'NOW', forToolUse: true })
    expect(parseAgyInterrupt(declined, now)).toEqual({ at: 'NOW', forToolUse: true })
  })
  it('hook chặn tool, chữ nhắc tới, dòng thường: không phải ngắt', () => {
    for (const l of [denied, answer, tools, user('status "CANCELED" user denied permission'), result('user denied permission "CANCELED"'), 'x "CANCELED"']) expect(parseAgyInterrupt(l)).toBeNull()
  })
  it('nhận lời nhắn mới', () => {
    expect(isAgyPrompt(user('hi'))).toBe(true)
    expect(isAgyPrompt(result('"USER_INPUT"'))).toBe(false)
  })
})

describe('TranscriptWatcher với nhật ký agy', () => {
  let root: string
  beforeEach(async () => void (root = await fs.mkdtemp(join(tmpdir(), 'stag-agy-'))))
  afterEach(() => fs.rm(root, { recursive: true, force: true }))

  it('ngắt cũ của phiên trước không báo; ngắt mới báo; đã nhắn tiếp thì bỏ', async () => {
    const file = join(root, 't.jsonl')
    await fs.writeFile(file, [user('a'), cancelledText, ''].join('\n'))
    const stops: Interrupt[] = []
    const ctx: ContextSample[] = []
    const w = TranscriptWatcher.open(
      file,
      { onInterrupt: (i) => stops.push(i), onContext: (c) => ctx.push(c), contextParser: parseAgyContext, interruptParser: parseAgyInterrupt, isPrompt: isAgyPrompt },
      1e6
    )
    try {
      await w.poll()
      expect(stops).toEqual([])
      await fs.appendFile(file, [user('b'), tools, cancelledTool, ''].join('\n'))
      await w.poll()
      expect(stops).toHaveLength(1)
      expect(ctx.at(-1)?.used).toBe(13523)
      await fs.appendFile(file, [user('c'), cancelledText, user('d'), ''].join('\n'))
      await w.poll()
      expect(stops).toHaveLength(1)
    } finally {
      w.stop()
    }
  })
})

describe('màn hình TUI: Esc trước chữ đầu tiên', () => {
  const E = '\x1b'
  // Đoạn vẽ thật của agy 1.6.4 trong ConPTY.
  const stop = `${E}[90m${E}[16;1H  ⎿  Interrupted · What should Antigravity CLI do instead?\r\n────\r\n? for shortcuts   ${E}[30X${E}[32maccept-edits${E}[m`
  const work = `${E}[m${E}[K\r\n⣾ ${E}[90mRunning comma${E}[94mnd...${E}[K\r\nesc to cancel   ${E}[K`
  it('chỉ đúng khi dòng Interrupted đứng sau mọi dấu đang làm', () => {
    expect(agyScreenInterrupted(work)).toBe(false)
    expect(agyScreenInterrupted(work + stop)).toBe(true)
    expect(agyScreenInterrupted(`${work}${stop}${E}]0;Antigravity CLI · ⣾${E}\\`)).toBe(true)
    expect(agyScreenInterrupted(work + stop + work)).toBe(false)
    // Hộp hỏi quyền đứng yên, không có vòng xoay.
    expect(agyScreenInterrupted(`${stop}Run this command?\r\n> 1. Yes\r\nesc to cancel`)).toBe(false)
    expect(agyScreenInterrupted('nói về Interrupted · What should')).toBe(false)
  })
})

describe('agent_log / xuất hội thoại', () => {
  it('bỏ phần agy tự thêm quanh lời người dùng', () => {
    expect(agyUserText(`<USER_REQUEST>\nSửa lỗi\n\ndòng 2\n</USER_REQUEST>${meta}${setting}`)).toBe('Sửa lỗi\n\ndòng 2')
    expect(agyUserText('<USER_REQUEST>\nthẻ </USER_REQUEST> trong chữ\n</USER_REQUEST>')).toBe('thẻ </USER_REQUEST> trong chữ')
    expect(agyUserText(`trần${meta}`)).toBe('trần')
    expect(agyResultText('Created At: 2026-12-27T21:03:35+01:00\nCompleted At: 2026-12-27T21:03:37+01:00\nCreated file.')).toBe('Created file.')
  })

  it('tool theo tên quen thuộc, lỗi ghép đúng tool theo thứ tự', () => {
    const run = (o: { tools: boolean }): string[] => {
      const parse = agyLogParser()
      return [user('Làm đi', meta + setting), tools, result('no tasks'), denied, result('ok'), answer].flatMap((l) => parse(l, o)).map((e) => `${e.who}: ${e.text}`)
    }
    expect(run({ tools: true })).toEqual([
      'user: Làm đi',
      'tool: mcp__stag__task_list',
      'tool: Write C:\\proj\\note.txt',
      'tool: Bash npm test',
      'error: Write: tool call denied by pre-tool hook: LOCKED by Bob',
      'agent: Xong, **PEAR**.'
    ])
    expect(run({ tools: false })).toHaveLength(3)
    expect(agyLogParser()('hỏng', { tools: true })).toEqual([])
  })

  it('xuất Markdown: bỏ lời mở của app, giữ chữ dở khi bị ngắt', async () => {
    const root = await fs.mkdtemp(join(tmpdir(), 'stag-agy-'))
    const file = join(root, 't.jsonl')
    await fs.writeFile(file, [user('Start a new session.'), user('Kể chuyện'), cancelledText, user('Thôi'), tools, result('x'), answer].join('\n'))
    expect(await conversationMarkdown(file, agyLogParser(), { agent: 'Dev', user: 'Bạn' })).toBe('# Dev\n\n## Bạn\n\nKể chuyện\n\n## Dev\n\nThe lighthouse had not burned oil\n\n## Bạn\n\nThôi\n\n## Dev\n\nXong, **PEAR**.\n')
    await fs.rm(root, { recursive: true, force: true })
  })
})
