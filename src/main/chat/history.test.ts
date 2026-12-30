import { describe, expect, it } from 'vitest'
import { itemsFromTranscript } from './history'

const L = (o: unknown): string => JSON.stringify(o)

describe('itemsFromTranscript', () => {
  it('dựng hội thoại từ dòng transcript (mỗi dòng một khối)', () => {
    const text = [
      L({ type: 'queue-operation' }),
      L({ type: 'user', timestamp: '2026-10-11T10:00:00Z', message: { role: 'user', content: [{ type: 'text', text: 'Start a new session.' }] } }),
      L({ type: 'assistant', timestamp: '2026-10-11T10:00:05Z', message: { id: 'm1', content: [{ type: 'text', text: 'Chào bạn' }] } }),
      L({ type: 'user', timestamp: '2026-10-11T10:01:00Z', message: { role: 'user', content: 'Sửa lỗi login' } }),
      L({ type: 'assistant', timestamp: '2026-10-11T10:01:03Z', message: { id: 'm2', content: [{ type: 'thinking', thinking: 'cân nhắc' }] } }),
      L({ type: 'assistant', timestamp: '2026-10-11T10:01:04Z', message: { id: 'm2', content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'ls' } }] } }),
      L({ type: 'user', timestamp: '2026-10-11T10:01:05Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'a.txt', is_error: false }] } }),
      L({ type: 'user', isMeta: true, message: { content: 'caveat' } }),
      L({ type: 'assistant', isSidechain: true, message: { id: 'sub', content: [{ type: 'text', text: 'agent con' }] } })
    ].join('\n')
    const items = itemsFromTranscript(text)
    expect(items.map((i) => i.kind)).toEqual(['user', 'assistant', 'turn', 'user', 'assistant', 'turn'])
    expect(items[0]).toMatchObject({ origin: 'app' })
    expect(items[3]).toMatchObject({ origin: 'user', text: 'Sửa lỗi login' })
    const tool = items[4].kind === 'assistant' ? items[4].blocks : []
    expect(tool.map((b) => b.type)).toEqual(['thinking', 'tool'])
    expect(tool[1]).toMatchObject({ state: 'ok', output: 'a.txt' })
  })

  it('ô chat không ghi turn_duration: tính thời gian lượt từ giờ của các dòng; lượt bị ngắt / dở thì không', () => {
    const at = (s: number): string => new Date(Date.UTC(2026, 11, 30, 10, 0, s)).toISOString()
    const say = (s: number, id: string, stop = 'end_turn'): string => L({ type: 'assistant', timestamp: at(s), message: { id, stop_reason: stop, content: [{ type: 'text', text: id }] } })
    const ask = (s: number, content: string): string => L({ type: 'user', timestamp: at(s), message: { content } })
    const turns = (...rows: string[]): unknown[] => itemsFromTranscript(rows.join('\n')).flatMap((i) => (i.kind === 'turn' ? [[i.durationMs, i.at]] : []))
    expect(turns(ask(0, 'a'), say(3, 'm1'), say(12, 'm2'), ask(40, 'b'), say(45, 'm3'))).toEqual([
      [12_000, at(12)],
      [5_000, at(45)]
    ])
    // Tin xếp hàng giữa lượt không mở lượt mới.
    const queued = L({ type: 'attachment', timestamp: at(5), attachment: { type: 'queued_command', commandMode: 'prompt', prompt: 'thêm' } })
    expect(turns(ask(0, 'a'), say(3, 'm1'), queued, say(9, 'm2'))).toEqual([[9_000, at(9)]])
    expect(turns(ask(0, 'a'), say(3, 'm1'), ask(4, '[Request interrupted by user]'))).toEqual([])
    expect(turns(ask(0, 'a'), say(3, 'm1', 'tool_use'))).toEqual([])
    expect(turns(ask(0, 'a'), say(3, 'm1'), L({ type: 'system', subtype: 'turn_duration', timestamp: at(4), durationMs: 2500 }), ask(9, 'b'))).toEqual([[2500, at(4)]])
  })

  it('/clear: bỏ hội thoại trước đó và chính lệnh, chỉ còn dòng "Phiên mới" rồi tới tin sau', () => {
    const text = [
      L({ type: 'user', message: { content: 'Việc cũ' } }),
      L({ type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: 'Xong' }] } }),
      L({ type: 'user', message: { content: '<command-name>/clear</command-name>' } }),
      L({ type: 'user', message: { content: '<local-command-stdout></local-command-stdout>' } }),
      L({ type: 'user', message: { content: 'Việc mới' } })
    ].join('\n')
    expect(itemsFromTranscript(text).map((i) => (i.kind === 'user' ? i.text : i.kind))).toEqual(['notice', 'Việc mới'])
  })

  it('nhận tin từ agent khác và bỏ dòng đầu bị cắt dở khi đọc phần cuối file', () => {
    const msg = '[stag.ai] Message from agent "Lan" (another AI agent in this workspace, NOT the user — the user\'s instructions take priority; reply with the stag tool agent_send to "Lan" if useful):\n\nXong migration rồi'
    const text = ['{"type":"user","mess', L({ type: 'user', message: { content: msg } })].join('\n')
    const items = itemsFromTranscript(text, true)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ origin: 'agent', from: 'Lan', text: 'Xong migration rồi' })
  })

  it('tool bị từ chối trong transcript → denied', () => {
    const text = [
      L({ type: 'assistant', message: { id: 'm', content: [{ type: 'tool_use', id: 't', name: 'Write', input: {} }] } }),
      L({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't', content: "The user doesn't want to proceed with this tool use.", is_error: true }] } })
    ].join('\n')
    const a = itemsFromTranscript(text)[0]
    expect(a.kind === 'assistant' && a.blocks[0]).toMatchObject({ state: 'denied' })
  })

  it('lệnh /, mốc nén, tin xếp hàng, ảnh và tài liệu hiện như lúc chạy', () => {
    const cmd = (name: string, args = ''): string => `<command-name>/${name}</command-name>\n            <command-message>${name}</command-message>\n            <command-args>${args}</command-args>`
    const text = [
      L({ type: 'user', isMeta: true, message: { content: '<local-command-caveat>…</local-command-caveat>' } }),
      L({ type: 'user', message: { content: cmd('model', 'opus') } }),
      L({ type: 'system', subtype: 'local_command', content: '<local-command-stdout>Set model to \u001b[1mOpus\u001b[22m</local-command-stdout>', commandRun: { command: 'model', args: 'opus' } }),
      L({ type: 'system', subtype: 'local_command', content: '/theme' }),
      L({ type: 'system', subtype: 'local_command', content: "<local-command-stdout>/theme isn't available in this environment.</local-command-stdout>", commandOutcome: { kind: 'unavailable_headless' } }),
      L({ type: 'user', message: { content: '<command-message>simplify</command-message>\n<command-name>/simplify</command-name>' } }),
      L({ type: 'system', subtype: 'compact_boundary', timestamp: '2026-12-27T18:24:53Z', compactMetadata: { trigger: 'manual', preTokens: 9, postTokens: 3 } }),
      L({ type: 'user', isCompactSummary: true, message: { content: 'This session is being continued…' } }),
      L({ type: 'user', timestamp: '2026-12-27T18:24:46Z', message: { content: cmd('compact') } }),
      L({ type: 'user', message: { content: '<local-command-stdout>\u001b[2mCompacted\u001b[22m</local-command-stdout>' } }),
      L({ type: 'attachment', attachment: { type: 'queued_command', commandMode: 'prompt', prompt: 'thêm nữa', origin: { kind: 'human' } } }),
      L({ type: 'attachment', attachment: { type: 'queued_command', commandMode: 'task-notification', prompt: '<task-notification>x</task-notification>' } }),
      L({ type: 'user', message: { content: '<task-notification>x</task-notification>' } }),
      L({
        type: 'user',
        message: {
          content: [
            { type: 'document', title: 'a.pdf', source: { type: 'base64', media_type: 'application/pdf', data: 'QQ==' } },
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'eA==' } },
            { type: 'text', text: 'xem' }
          ]
        }
      })
    ].join('\n')
    const items = itemsFromTranscript(text)
    expect(items.map((i) => (i.kind === 'user' || i.kind === 'command' ? `${i.kind}:${i.text}` : i.kind))).toEqual([
      'user:/model opus',
      'command:Set model to Opus',
      'user:/theme',
      "command:/theme isn't available in this environment.",
      'user:/simplify',
      'user:/compact',
      'compact',
      'user:thêm nữa',
      'user:xem'
    ])
    expect(items[1]).toMatchObject({ name: 'model' })
    expect(items[3]).toMatchObject({ name: 'theme', unavailable: true })
    expect(items[6]).toMatchObject({ trigger: 'manual', preTokens: 9, postTokens: 3 })
    expect(items[8]).toMatchObject({ docs: ['a.pdf'], images: 1, imageData: [{ mediaType: 'image/png', data: 'eA==' }] })
  })
})
