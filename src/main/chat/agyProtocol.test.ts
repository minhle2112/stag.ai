import { describe, expect, it } from 'vitest'
import type { ChatItem } from '@shared/chat'
import { agyCard, AgyChatModel, agyConfig, agyModelId, agyModels, agyOutput, agyPath, agySlash, isStagCall, rememberKey, trimDiff } from './agyProtocol'

// Chuỗi cập nhật lấy từ nhật ký `agy acp` 1.6.4 (đường dẫn rút gọn, bỏ trường không dùng).
const chunk = (text: string, messageId?: string): unknown => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text }, ...(messageId ? { messageId } : {}) })
const thought = (text: string, messageId: string): unknown => ({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text }, messageId })
const usage = (used: number): unknown => ({ sessionUpdate: 'usage_update', used, size: 1048576 })
const tool = (id: string, name: string, args: unknown, status: string, extra: Record<string, unknown> = {}): unknown => ({
  sessionUpdate: status === 'in_progress' && !extra.again ? 'tool_call' : 'tool_call_update',
  toolCallId: id,
  name,
  args,
  status,
  rawInput: args,
  ...extra
})
const said = (text: string): Record<string, unknown> => ({ content: [{ type: 'content', content: { type: 'text', text } }] })
const END = { stopReason: 'end_turn', usedModel: true }

function run(updates: unknown[], prompt = 'làm đi'): AgyChatModel {
  const m = new AgyChatModel()
  m.setPhase('idle')
  m.addUser(prompt, 'user')
  m.openTurn(prompt)
  for (const u of updates) m.ingestUpdate(u)
  return m
}
const shape = (items: ChatItem[]): unknown[] =>
  items.map((i) => (i.kind === 'assistant' ? i.blocks.map((b) => (b.type === 'tool' ? `${b.name}:${b.state}` : `${b.type}:${b.text}`)) : i.kind))

describe('AgyChatModel', () => {
  it('suy nghĩ, tool, câu trả lời theo thứ tự; bước dùng chung messageId không lẫn nhau', () => {
    const args = { Path: 'C:\\proj\\note.txt' }
    const m = run([
      usage(0),
      thought('Đọc file trước.\n\n', 'step-1'),
      usage(12224),
      tool('call_1', 'read_file', args, 'in_progress'),
      tool('call_1', 'read_file', args, 'completed', { ...said('Showing lines 1-1 of 1\nThe secret word is PEAR.'), rawOutput: 'Showing lines 1-1 of 1\nThe secret word is PEAR.' }),
      thought('Đã rõ.', 'step-4'),
      chunk('The secret ', 'step-4'),
      chunk('word is **PEAR**.', 'step-4')
    ])
    const a = m.items[1]
    expect(a).toMatchObject({ kind: 'assistant', streaming: true })
    expect(m.state).toMatchObject({ phase: 'busy', contextUsed: 12224, contextSize: 1048576 })
    m.endTurn(END)
    expect(shape(m.items)).toEqual(['user', ['thinking:Đọc file trước.\n\n', 'Read:ok', 'thinking:Đã rõ.', 'text:The secret word is **PEAR**.'], 'turn'])
    expect(m.items[1]).toMatchObject({ streaming: false, blocks: [{}, { input: { file_path: 'C:\\proj\\note.txt' }, output: 'Showing lines 1-1 of 1\nThe secret word is PEAR.' }, {}, {}] })
    expect(m.items[2]).toMatchObject({ outcome: 'success' })
    expect(m.state.phase).toBe('idle')
  })

  it('lệnh shell: chỉ hiện output; mã thoát khác 0 là lỗi; bị từ chối khác với lỗi', () => {
    const args = (c: string): unknown => ({ CommandLine: c, WaitMsBeforeAsync: 5000, toolSummary: 'Chạy' })
    const done = (text: string, code: number): Record<string, unknown> => ({ ...said(text), rawOutput: { output: text, exit_code: code } })
    const no = 'permission check failed for unsandboxed "echo two": user denied permission to run command:\necho two\nDo not attempt to circumvent this denial'
    const m = run([
      tool('a', 'run_command', args('echo hi'), 'in_progress'),
      tool('a', 'run_command', args('echo hi'), 'pending'),
      tool('a', 'run_command', args('echo hi'), 'completed', done('Command exited with code 0.\n\nCommand output:\nhi\r\n', 0)),
      tool('b', 'run_command', args('exit 3'), 'in_progress'),
      tool('b', 'run_command', args('exit 3'), 'completed', done('Command exited with code 3.\n\nNo output from the command.', 3)),
      tool('c', 'run_command', args('echo two'), 'in_progress'),
      tool('c', 'run_command', args('echo two'), 'failed', { ...said(no), rawOutput: no })
    ])
    const blocks = m.items[1].kind === 'assistant' ? m.items[1].blocks : []
    expect(blocks).toMatchObject([
      { name: 'Bash', input: { command: 'echo hi', description: 'Chạy' }, state: 'ok', output: 'hi' },
      { state: 'error', output: 'exit code 3' },
      { state: 'denied' }
    ])
    expect(blocks[2]).not.toHaveProperty('output')
  })

  it('sửa / ghi file: diff thật, đường dẫn chuẩn, hook chặn = bị từ chối', () => {
    const edit = { Path: 'C:\\proj\\note.txt', Replacement: 'line 1', Target: 'line one' }
    const write = { Content: 'a\nB\nc', Overwrite: true, Path: 'C:\\proj\\old.txt' }
    const fresh = { Content: 'abc', Path: 'C:\\proj\\new.txt' }
    const m = run([
      tool('1', 'edit_file', edit, 'in_progress'),
      tool('1', 'edit_file', edit, 'failed', said('tool call denied by pre-tool hook: LOCKED by Bob')),
      tool('2', 'write_file', write, 'in_progress'),
      tool('2', 'write_file', write, 'completed', { rawOutput: {}, content: [{ type: 'diff', path: '/C:/proj/old.txt', oldText: 'a\nb\nc', newText: 'a\nB\nc' }] }),
      tool('3', 'write_file', fresh, 'in_progress'),
      tool('3', 'write_file', fresh, 'completed', { rawOutput: {}, content: [{ type: 'diff', path: '/C:/proj/new.txt', newText: 'abc' }] })
    ])
    expect(m.items[1]).toMatchObject({
      blocks: [
        { name: 'Edit', state: 'denied', input: { file_path: 'C:\\proj\\note.txt', old_string: 'line one', new_string: 'line 1' }, output: 'tool call denied by pre-tool hook: LOCKED by Bob' },
        { name: 'Edit', state: 'ok', input: { old_string: 'a\nb\nc', new_string: 'a\nB\nc' } },
        { name: 'Write', state: 'ok', input: { file_path: 'C:\\proj\\new.txt', content: 'abc' } }
      ]
    })
  })

  it('ask_question: hết lượt thì câu hỏi vẫn đọc được, không phải lỗi', () => {
    const args = { questions: [{ is_multi_select: false, options: ['Tea', 'Coffee'], question: 'Do you prefer tea or coffee?' }] }
    const m = run([tool('q', 'ask_question', args, 'in_progress'), tool('q', 'ask_question', args, 'pending'), chunk('\nDo you prefer tea or coffee?\n- [1] Tea\n- [2] Coffee\n')])
    m.endTurn(END)
    expect(shape(m.items)).toEqual(['user', ['AskUserQuestion:ok', 'text:Do you prefer tea or coffee?\n- [1] Tea\n- [2] Coffee\n'], 'turn'])
  })

  it('tool dở dang: bị ngắt → lỗi; lệnh chạy nền sau lượt → không phải lỗi', () => {
    const args = { CommandLine: 'npm run dev', IsDaemon: true }
    const a = run([tool('d', 'run_command', args, 'in_progress')])
    a.endTurn(END)
    expect(shape(a.items)).toEqual(['user', ['Bash:ok'], 'turn'])
    const b = run([tool('d', 'run_command', args, 'in_progress')])
    b.endTurn({ stopReason: 'cancelled', usedModel: true })
    expect(shape(b.items)).toEqual(['user', ['Bash:error'], 'turn'])
    expect(b.items[2]).toMatchObject({ outcome: 'interrupted' })
  })

  it('/usage chạy tại chỗ thành mục lệnh, không có dòng tổng kết', () => {
    const m = run([chunk('### Session\n- Context: 14155 / 1048576 tokens (1%)')], '/usage')
    expect(m.items).toHaveLength(1)
    m.endTurn({ stopReason: 'end_turn', usedModel: false })
    expect(m.items[1]).toMatchObject({ kind: 'command', name: 'usage', text: '### Session\n- Context: 14155 / 1048576 tokens (1%)' })
    expect(m.items).toHaveLength(2)
  })

  it('/compact: đang nén → mốc nén; context sau nén lấy ở lần gọi model kế tiếp', () => {
    const m = run([usage(90_000)])
    m.endTurn(END)
    m.addUser('/compact', 'user')
    m.openTurn('/compact')
    expect(m.state.compacting).toBe(true)
    m.ingestUpdate(usage(91_000))
    m.endTurn(END)
    expect(m.state).toMatchObject({ compacting: false, contextUsed: undefined })
    expect(m.items.find((i) => i.kind === 'compact')).toMatchObject({ trigger: 'manual', preTokens: 90_000 })
    m.ingestUpdate(usage(13_671))
    expect(m.items.find((i) => i.kind === 'compact')).toMatchObject({ preTokens: 90_000, postTokens: 13_671 })
    expect(m.state.contextUsed).toBe(13_671)
  })

  it('/compact bị ngắt: không có mốc nén', () => {
    const m = run([], '/compact')
    m.endTurn({ stopReason: 'cancelled', usedModel: true })
    expect(shape(m.items)).toEqual(['user', 'turn'])
    expect(m.state.compacting).toBe(false)
  })

  it('update_steps: một thẻ mỗi lượt, cập nhật tại chỗ', () => {
    const steps = (a: string, b: string): unknown => ({ steps: [{ status: a, title: 'Read' }, { status: b, title: 'Edit' }] })
    const m = run([tool('s1', 'update_steps', steps('in_progress', 'pending'), 'completed'), tool('s2', 'update_steps', steps('done', 'done'), 'completed')])
    expect(m.items[1]).toMatchObject({ blocks: [{ name: 'update_steps', state: 'ok', input: steps('done', 'done') }] })
    expect(m.items[1].kind === 'assistant' && m.items[1].blocks.length).toBe(1)
  })

  it('tin gửi thêm giữa lượt: việc sau đó nằm dưới tin ấy', () => {
    const m = run([chunk('một', 'step-1')])
    m.addUser('thêm', 'user')
    m.ingestUpdate(chunk(' rưỡi', 'step-1'))
    m.ingestUpdate(chunk('\n\nhai', 'step-3'))
    expect(shape(m.items)).toEqual(['user', ['text:một rưỡi'], 'user', ['text:hai']])
  })

  it('phát lại hội thoại cũ (session/load) bị bỏ qua, chỉ lấy context', () => {
    const m = new AgyChatModel()
    m.replaying = true
    m.ingestUpdate({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'cũ' } })
    m.ingestUpdate(chunk('cũ', 'step-5'))
    m.ingestUpdate(usage(12627))
    expect(m.items).toEqual([])
    expect(m.state.contextUsed).toBe(12627)
  })

  it('dòng hỏng không làm sập', () => {
    const m = run([null, 3, {}, { sessionUpdate: 'tool_call' }, { sessionUpdate: 'agent_message_chunk' }, { sessionUpdate: 'usage_update', used: 'x' }, { sessionUpdate: 'plan', entries: 'x' }])
    expect(shape(m.items)).toEqual(['user'])
  })
})

describe('model, mức suy nghĩ', () => {
  const opt = (id: string, currentValue: string, values: string[]): unknown => ({ id, currentValue, options: values.map((value) => ({ value, name: value.toUpperCase() })) })
  const cfg = agyConfig([opt('model', 'gemini-4-neon', ['gemini-4-neon', 'gemini-4-carbon', 'gemini-pro-orchestrator']), opt('thought_level', 'high', ['low', 'high', 'xhigh']), opt('mode', 'default', ['default', 'accept-edits'])])!

  it('id có đuôi mức suy nghĩ ↔ model của acp', () => {
    const bases = cfg.models.map((m) => m.id)
    expect(agyModelId('gemini-4-neon-high', bases)).toEqual({ model: 'gemini-4-neon', effort: 'high' })
    expect(agyModelId('gemini-4-neon', bases)).toEqual({ model: 'gemini-4-neon', effort: '' })
    expect(agyModelId('gemini-pro-orchestrator', bases)).toEqual({ model: 'gemini-pro-orchestrator', effort: '' })
    expect(agyModelId('la-high', bases)).toEqual({ model: 'la-high', effort: '' })
  })

  it('danh mục: một mục mỗi model, model không có mức thì không hiện mức', () => {
    const avail = ['gemini-4-carbon-high', 'gemini-4-carbon-low', 'gemini-pro-orchestrator'].map((modelId) => ({ modelId }))
    expect(agyModels(cfg, avail)).toEqual([
      { value: 'gemini-4-neon', resolved: 'gemini-4-neon', label: 'GEMINI-4-NEON', efforts: ['low', 'high', 'xhigh'] },
      { value: 'gemini-4-carbon', resolved: 'gemini-4-carbon', label: 'GEMINI-4-CARBON', efforts: ['low', 'high'] },
      { value: 'gemini-pro-orchestrator', resolved: 'gemini-pro-orchestrator', label: 'GEMINI-PRO-ORCHESTRATOR' }
    ])
    expect(agyConfig(undefined)).toBeNull()
  })
})

describe('hàm nhỏ', () => {
  it('đường dẫn, lệnh, output', () => {
    expect(agyPath('/C:/proj/a.txt')).toBe('C:/proj/a.txt')
    expect(agyPath('file:///C:/proj/a.txt')).toBe('C:/proj/a.txt')
    expect(agyPath('/home/a')).toBe('/home/a')
    expect(agySlash('/compact giữ test')).toBe('compact')
    expect(agySlash('/usr/bin là gì')).toBe('')
    expect(agyOutput('Bash', 'Duration: 7s\nCommand exited with code 0.\n\nCommand output:\n\r\nPing\r\n', false)).toBe('Ping')
    expect(agyOutput('Edit', 'Made 1 replacement in x', false)).toBe('')
  })

  it('trimDiff giữ vài dòng quanh chỗ đổi', () => {
    const file = Array.from({ length: 30 }, (_, i) => `d${i}`)
    const next = file.map((l, i) => (i === 15 ? 'mới' : l))
    expect(trimDiff(file.join('\n'), next.join('\n'))).toEqual({ old_string: 'd12\nd13\nd14\nd15\nd16\nd17\nd18', new_string: 'd12\nd13\nd14\nmới\nd16\nd17\nd18' })
    expect(trimDiff('a', 'a\nb')).toEqual({ old_string: 'a', new_string: 'a\nb' })
  })

  it('edit_file nhiều chỗ', () => {
    expect(agyCard('edit_file', { Edits: [{ Replacement: 'L1', Target: 'line one' }], Path: 'C:\\proj\\n.txt' })).toEqual({ name: 'Edit', input: { file_path: 'C:\\proj\\n.txt', edits: [{ old_string: 'line one', new_string: 'L1' }] } })
  })

  it('tool của app nhận theo ServerName, máy chủ giả tên "stag__x" thì không', () => {
    expect(isStagCall('call_mcp_tool', { ServerName: 'stag', ToolName: 'task_list' })).toBe(true)
    expect(isStagCall('call_mcp_tool', { ServerName: 'stag__x', ToolName: 'y' })).toBe(false)
    expect(isStagCall('run_command', { ServerName: 'stag', CommandLine: 'del x' })).toBe(false)
  })

  it('"luôn cho phép": lệnh phải y hệt, file chỉ trong dự án', () => {
    const key = (name: string, args: unknown): string => rememberKey(agyCard(name, args), 'C:\\proj')
    const sh = (c: string): string => key('run_command', { CommandLine: c, toolSummary: c.length % 2 ? 'a' : 'b' })
    expect(sh('npm test')).toBe(sh('npm test'))
    expect(sh('npm test')).not.toBe(sh('npm test && del /q *'))
    const w = (Path: string): string => key('write_file', { Path, Content: 'x' })
    expect(w('C:\\proj\\a.txt')).toBe(w('C:/proj/src/b.txt'))
    expect(w('C:\\proj\\a.txt')).not.toBe(w('C:\\proj\\..\\other\\a.txt'))
    expect(w('C:\\proj\\a.txt')).not.toBe(w('C:\\proj2\\a.txt'))
    expect(w('D:\\x\\a.txt')).not.toBe(w('D:\\x\\b.txt'))
    expect(w('C:\\proj\\a.txt')).not.toBe(key('read_file', { Path: 'C:\\proj\\a.txt' }))
  })
})
