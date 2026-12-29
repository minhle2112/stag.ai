import { describe, expect, it } from 'vitest'
import { CHAT_IMAGES_KEPT, type ChatBlock, type ChatItem } from '@shared/chat'
import { ChatModel, clipInput, resultText } from './protocol'

const stream = (event: unknown, extra: Record<string, unknown> = {}): unknown => ({ type: 'stream_event', event, ...extra })
const feed = (m: ChatModel, evs: unknown[]): void => {
  for (const e of evs) m.ingest(e)
}
const assistants = (m: ChatModel): Array<Extract<ChatItem, { kind: 'assistant' }>> => m.items.filter((i): i is Extract<ChatItem, { kind: 'assistant' }> => i.kind === 'assistant')

/** Chuỗi sự kiện bắt chước lần chạy thật: thinking rỗng → tool Write xin quyền → kết quả → câu trả lời. */
function writeRun(): unknown[] {
  return [
    { type: 'system', subtype: 'init', session_id: 'S1', model: 'claude-haiku-5-5' },
    { type: 'system', subtype: 'status', status: 'requesting' },
    stream({ type: 'message_start', message: { id: 'msg_A', model: 'claude-haiku-5-5', usage: { input_tokens: 2, cache_creation_input_tokens: 1000, cache_read_input_tokens: 2000 } } }),
    stream({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } }),
    stream({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '' } }),
    stream({ type: 'content_block_stop', index: 0 }),
    stream({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_1', name: 'Write', input: {} } }),
    stream({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"file_path": "a.txt", ' } }),
    stream({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '"content": "x"}' } }),
    { type: 'assistant', message: { id: 'msg_A', content: [{ type: 'tool_use', id: 'toolu_1', name: 'Write', input: { file_path: 'a.txt', content: 'x' } }] } },
    stream({ type: 'content_block_stop', index: 1 }),
    stream({ type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { input_tokens: 2, cache_creation_input_tokens: 1000, cache_read_input_tokens: 2000 } }),
    stream({ type: 'message_stop' }),
    {
      type: 'control_request',
      request_id: 'REQ1',
      request: { subtype: 'can_use_tool', tool_name: 'Write', input: { file_path: 'a.txt', content: 'x' }, description: 'a.txt', permission_suggestions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }], tool_use_id: 'toolu_1' }
    }
  ]
}

describe('ChatModel — luồng một lượt có xin quyền', () => {
  it('dựng assistant từ stream, bỏ thinking rỗng, parse input tool, rồi xin quyền', () => {
    const m = new ChatModel()
    m.patchState({ phase: 'starting' })
    feed(m, writeRun())
    expect(m.state.sessionId).toBe('S1')
    expect(m.state.model).toBe('claude-haiku-5-5')
    expect(m.state.contextUsed).toBe(3002)
    const [a] = assistants(m)
    expect(a.id).toBe('msg_A')
    expect(a.streaming).toBe(false)
    expect(a.blocks).toHaveLength(1)
    expect(a.blocks[0]).toMatchObject({ type: 'tool', name: 'Write', toolUseId: 'toolu_1', state: 'running', input: { file_path: 'a.txt', content: 'x' } })
    const ask = m.items.find((i) => i.kind === 'ask')
    expect(ask).toMatchObject({ requestId: 'REQ1', tool: 'Write', state: 'pending', canRemember: true, toolUseId: 'toolu_1' })
    expect(m.state.phase).toBe('waiting')
  })

  it('kết quả tool, câu trả lời stream, result đóng lượt', () => {
    const m = new ChatModel()
    feed(m, writeRun())
    m.resolveAsk('REQ1', 'allowed')
    feed(m, [
      {
        type: 'user',
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'File created', is_error: false }] },
        tool_result_meta: [{ id: 'toolu_1', permission_decision: { decision: 'accept', source: 'user_temporary' } }]
      },
      stream({ type: 'message_start', message: { id: 'msg_B', usage: { input_tokens: 1, cache_read_input_tokens: 4000 } } }),
      stream({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
      stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Đã tạo ' } }),
      stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'file.' } }),
      stream({ type: 'content_block_stop', index: 0 }),
      stream({ type: 'message_stop' }),
      { type: 'result', subtype: 'success', is_error: false, duration_ms: 3200, total_cost_usd: 0.0054, modelUsage: { 'claude-haiku-5-5': { contextWindow: 1000000 } } }
    ])
    const [a, b] = assistants(m)
    expect(a.blocks[0]).toMatchObject({ type: 'tool', state: 'ok', output: 'File created' })
    expect(b.blocks).toEqual([{ type: 'text', text: 'Đã tạo file.' }])
    expect(b.streaming).toBe(false)
    const turn = m.items.find((i) => i.kind === 'turn')
    expect(turn).toMatchObject({ outcome: 'success', durationMs: 3200, costUsd: 0.0054 })
    expect(m.state).toMatchObject({ phase: 'idle', contextSize: 1000000, costUsd: 0.0054, contextUsed: 4001 })
  })

  it('cửa sổ context: lấy đúng model của phiên (bỏ hậu tố [1m]), không lấy model phụ đứng trước', () => {
    const m = new ChatModel()
    m.ingest({ type: 'system', subtype: 'init', session_id: 's', model: 'claude-opus-5-5[1m]' })
    m.ingest({ type: 'result', subtype: 'success', modelUsage: { 'claude-haiku-5-5': { contextWindow: 1000000 }, 'claude-opus-5-5': { contextWindow: 200000 } } })
    expect(m.state.contextSize).toBe(200000)
    const n = new ChatModel()
    n.ingest({ type: 'result', subtype: 'success', modelUsage: { 'claude-haiku-5-5': { contextWindow: 200000 }, other: { contextWindow: 400000 } } })
    expect(n.state.contextSize).toBe(400000)
  })

  it('từ chối: permission_denied + tool_result bị từ chối → denied', () => {
    const m = new ChatModel()
    feed(m, writeRun())
    feed(m, [
      { type: 'system', subtype: 'permission_denied', tool_name: 'Write', tool_use_id: 'toolu_1' },
      {
        type: 'user',
        message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'Claude requested permissions…', is_error: true }] },
        tool_result_meta: [{ id: 'toolu_1', non_execution_kind: 'user-rejected' }]
      }
    ])
    expect(assistants(m)[0].blocks[0]).toMatchObject({ state: 'denied' })
  })
})

describe('ChatModel — chi tiết', () => {
  it('không có stream: dựng từ nhiều sự kiện assistant cùng message.id', () => {
    const m = new ChatModel()
    feed(m, [
      { type: 'assistant', message: { id: 'msg_X', content: [{ type: 'text', text: 'Xin chào' }] } },
      { type: 'assistant', message: { id: 'msg_X', content: [{ type: 'tool_use', id: 't9', name: 'Read', input: { file_path: 'a' } }] } }
    ])
    const [a] = assistants(m)
    expect(a.blocks).toHaveLength(2)
    expect(a.blocks[1]).toMatchObject({ type: 'tool', name: 'Read' })
  })

  it('tin của agent con mà không biết tool nào gọi thì bỏ', () => {
    const m = new ChatModel()
    feed(m, [
      { type: 'assistant', parent_tool_use_id: 'task1', message: { id: 'sub', content: [{ type: 'text', text: 'ruột agent con' }] } },
      stream({ type: 'message_start', message: { id: 'sub2' } }, { parent_tool_use_id: 'task1' })
    ])
    expect(m.items).toHaveLength(0)
  })

  it('rate_limit_event → quota 5h / 7d', () => {
    const m = new ChatModel()
    feed(m, [
      { type: 'rate_limit_event', rate_limit_info: { unifiedWindows: { five_hour: { utilization: 0.25, resetsAt: 100 }, seven_day: { utilization: 0.04, resetsAt: 200 } } } }
    ])
    expect(m.state.quota).toEqual({ fiveHour: { utilization: 0.25, resetsAt: 100 }, sevenDay: { utilization: 0.04, resetsAt: 200 } })
  })

  it('control_cancel_request huỷ thẻ xin quyền; closeAll đóng phần dang dở', () => {
    const m = new ChatModel()
    feed(m, writeRun())
    m.ingest({ type: 'control_cancel_request', request_id: 'REQ1' })
    expect(m.items.find((i) => i.kind === 'ask')).toMatchObject({ state: 'cancelled' })
    const changed = m.closeAll()
    expect(m.state.phase).toBe('off')
    expect(changed.some((i) => i.kind === 'assistant')).toBe(true)
    expect(assistants(m)[0].blocks[0]).toMatchObject({ state: 'error' })
  })

  it('result lỗi do người dùng ngắt → outcome interrupted, không thêm thông báo lỗi', () => {
    const m = new ChatModel()
    m.beginTurn()
    m.ingest({ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'Request interrupted by user' })
    expect(m.items.find((i) => i.kind === 'turn')).toMatchObject({ outcome: 'interrupted' })
    expect(m.items.some((i) => i.kind === 'notice')).toBe(false)
  })

  it('ngắt chủ động: result lỗi kế tiếp là interrupted', () => {
    const m = new ChatModel()
    m.beginTurn()
    m.markInterrupt()
    m.ingest({ type: 'result', subtype: 'error_during_execution', is_error: true })
    expect(m.items.find((i) => i.kind === 'turn')).toMatchObject({ outcome: 'interrupted' })
    // Cờ chỉ có tác dụng một lần.
    m.beginTurn()
    m.ingest({ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'boom' })
    expect(m.items.filter((i) => i.kind === 'turn')[1]).toMatchObject({ outcome: 'error_during_execution' })
  })

  it('output tool dài bị cắt', () => {
    const m = new ChatModel()
    feed(m, [
      { type: 'assistant', message: { id: 'm', content: [{ type: 'tool_use', id: 't', name: 'Bash', input: {} }] } },
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't', content: 'x'.repeat(30_000) }] } }
    ])
    const b = assistants(m)[0].blocks[0]
    expect(b.type === 'tool' && b.output?.length).toBe(20_000)
    expect(b.type === 'tool' && b.truncated).toBe(true)
  })

  it('resultText ghép mảng khối', () => {
    expect(resultText([{ type: 'text', text: 'a' }, { type: 'image' }, { type: 'text', text: 'b' }])).toBe('a\n[ảnh]\nb')
  })

  it('nạp lịch sử rồi thêm mục: id mới không trùng id trong lịch sử', () => {
    const old = new ChatModel()
    old.addUser('cũ', 'user')
    old.addNotice('info', 'x')
    const m = new ChatModel()
    m.load(old.items)
    const u = m.addUser('mới', 'user')
    expect(old.items.map((i) => i.id)).not.toContain(u.id)
    expect(m.items.map((i) => i.kind === 'user' ? i.text : i.kind)).toEqual(['cũ', 'notice', 'mới'])
  })
})

type ToolBlockT = Extract<ChatBlock, { type: 'tool' }>
const tool = (b: ChatBlock | undefined): ToolBlockT => b as ToolBlockT
const use = (id: string, name = 'Agent', parent?: string, msg = `m-${id}`): unknown => ({
  type: 'assistant',
  ...(parent ? { parent_tool_use_id: parent } : {}),
  message: { id: msg, content: [{ type: 'tool_use', id, name, input: { a: 1 } }] }
})
const res = (id: string, content: unknown, parent?: string, extra: object = {}): unknown => ({
  type: 'user',
  ...(parent ? { parent_tool_use_id: parent } : {}),
  message: { content: [{ type: 'tool_result', tool_use_id: id, content }] },
  ...extra
})
const say = (text: string, parent: string): unknown => ({ type: 'assistant', parent_tool_use_id: parent, message: { id: 'x', content: [{ type: 'text', text }] } })
const sys = (subtype: string, x: object): unknown => ({ type: 'system', subtype, ...x })
const image = (data: string): unknown => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data } })
const done = { type: 'result', subtype: 'success', is_error: false, num_turns: 1, duration_ms: 5 }

describe('ChatModel — agent con', () => {
  it('việc bên trong vào children, lồng nhau, kết quả đúng chỗ; output là lời báo cáo thật', () => {
    const m = new ChatModel()
    feed(m, [
      use('A'),
      { type: 'user', parent_tool_use_id: 'A', message: { content: [{ type: 'text', text: 'việc được giao' }] } },
      say('để tôi xem', 'A'),
      use('B', 'Agent', 'A'),
      use('C', 'Read', 'B'),
      res('C', 'nội dung', 'B'),
      res('B', 'xong B', 'A'),
      res('A', [{ type: 'text', text: '[Subagent hand-back] dặn dò… báo cáo' }], undefined, { tool_use_result: { status: 'completed', agentId: 'z', content: [{ type: 'text', text: 'báo cáo' }] } })
    ])
    expect(m.items).toHaveLength(1)
    const a = tool(assistants(m)[0].blocks[0])
    expect(a).toMatchObject({ state: 'ok', output: 'báo cáo' })
    expect(a.children?.map((c) => c.type)).toEqual(['text', 'tool'])
    expect(tool(a.children?.[1])).toMatchObject({ state: 'ok', output: 'xong B', children: [{ toolUseId: 'C', state: 'ok', output: 'nội dung' }] })
  })

  it('quá nhiều việc: giữ phần cuối, dòng đầu ghi số đã ẩn', () => {
    const m = new ChatModel()
    m.ingest(use('A'))
    for (let i = 0; i < 250; i++) m.ingest(say(`dòng ${i}`, 'A'))
    const kids = tool(assistants(m)[0].blocks[0]).children!
    expect(kids).toHaveLength(201)
    expect(kids[0]).toMatchObject({ type: 'text', text: expect.stringContaining('50') })
    expect(kids.at(-1)).toMatchObject({ text: 'dòng 249' })
  })

  it('hết lượt: đóng agent con trong lượt, agent con chạy nền vẫn chạy; tiến trình thoát thì đóng hết', () => {
    const m = new ChatModel()
    m.beginTurn()
    feed(m, [
      use('F'),
      sys('task_started', { task_id: 'f', tool_use_id: 'F', task_type: 'local_agent', subagent_type: 'Explore', is_backgrounded: false, description: 'tìm' }),
      use('F1', 'Read', 'F'),
      use('N'),
      sys('task_started', { task_id: 'n', tool_use_id: 'N', task_type: 'local_agent', is_backgrounded: true, description: 'nền' }),
      res('N', 'Async agent launched'),
      use('N1', 'Read', 'N'),
      done
    ])
    const [f, n] = assistants(m).map((a) => tool(a.blocks[0]))
    expect(f).toMatchObject({ state: 'error', taskId: 'f', children: [{ state: 'error' }] })
    expect(n).toMatchObject({ state: 'ok', taskId: 'n', children: [{ state: 'running' }] })
    expect(m.state.tasks).toMatchObject([
      { id: 'f', kind: 'agent', agentType: 'Explore', status: 'stopped' },
      { id: 'n', kind: 'agent', background: true, status: 'running' }
    ])
    expect(m.state.phase).toBe('idle')
    // Agent con chạy nền xin quyền lúc rảnh, trả lời xong lại về rảnh.
    m.ingest({ type: 'control_request', request_id: 'R', request: { subtype: 'can_use_tool', tool_name: 'Read', input: {}, tool_use_id: 'N1' } })
    expect(m.state.phase).toBe('waiting')
    m.resolveAsk('R', 'allowed')
    m.leaveWaiting()
    expect(m.state.phase).toBe('idle')
    m.closeAll()
    expect(tool(assistants(m)[1].blocks[0]).children).toMatchObject([{ state: 'error' }])
    expect(m.state.tasks?.every((t) => t.status === 'stopped')).toBe(true)
  })
})

describe('ChatModel — tác vụ', () => {
  it('lệnh nền: danh sách tới trước task_started, tiến độ, thông báo, biến mất khỏi danh sách', () => {
    const m = new ChatModel()
    feed(m, [
      use('T', 'Bash'),
      sys('background_tasks_changed', { tasks: [{ task_id: 'b', task_type: 'local_bash', description: 'ngủ', start_time: 111 }] }),
      sys('task_started', { task_id: 'b', tool_use_id: 'T', task_type: 'local_bash', description: 'ngủ', is_backgrounded: true })
    ])
    expect(m.state.tasks).toEqual([{ id: 'b', toolUseId: 'T', kind: 'shell', description: 'ngủ', background: true, status: 'running', startedAt: 111 }])
    m.ingest(sys('task_progress', { task_id: 'b', description: 'Đang ngủ', usage: { total_tokens: 5, tool_uses: 2 } }))
    expect(m.state.tasks?.[0]).toMatchObject({ activity: 'Đang ngủ', tokens: 5, toolUses: 2 })
    m.ingest(sys('background_tasks_changed', { tasks: [] }))
    expect(m.state.tasks?.[0]).toMatchObject({ status: 'completed' })
    expect(m.state.tasks?.[0].activity).toBeUndefined()
    // Thông báo tới sau vẫn sửa được kết quả thật.
    feed(m, [sys('task_updated', { task_id: 'b', patch: { status: 'killed', end_time: 222 } }), sys('task_notification', { task_id: 'b', status: 'stopped', summary: 'ngủ' })])
    expect(m.state.tasks?.[0]).toMatchObject({ status: 'stopped', endedAt: 222 })
    expect(m.state.tasks?.[0].summary).toBeUndefined()
  })

  it('chỉ giữ 10 tác vụ đã xong gần nhất', () => {
    const m = new ChatModel()
    m.ingest(sys('task_started', { task_id: 'live', task_type: 'local_bash', is_backgrounded: true }))
    for (let i = 0; i < 15; i++) feed(m, [sys('task_started', { task_id: `t${i}` }), sys('task_notification', { task_id: `t${i}`, status: 'completed' })])
    expect(m.state.tasks?.map((t) => t.id)).toEqual(['live', ...Array.from({ length: 10 }, (_, i) => `t${i + 5}`)])
  })
})

describe('ChatModel — lệnh / và nén', () => {
  const local = (text: string, extra: object = {}): unknown => ({
    type: 'assistant',
    message: { id: `s-${text}`, model: '<synthetic>', content: [{ type: 'text', text }] },
    local_command_source: `<local-command-stdout>${text}</local-command-stdout>`,
    ...extra
  })
  const localDone = (result: string, name?: string): unknown => ({ type: 'result', subtype: 'success', is_error: false, num_turns: 0, result, ...(name ? { local_command: name } : {}) })

  it('kết quả lệnh thành mục command, không lặp lại từ result, không có dòng tổng kết lượt', () => {
    const m = new ChatModel()
    m.addUser('/usage', 'user')
    m.beginTurn()
    feed(m, [local('9%', { local_command_run: { command: 'usage', args: '' } }), localDone('9%', 'usage')])
    m.addUser('/theme tối', 'user')
    m.beginTurn()
    feed(m, [local('không có', { local_command_outcome: { kind: 'unavailable_headless' } }), localDone('không có')])
    expect(m.items.map((i) => i.kind)).toEqual(['user', 'command', 'user', 'command'])
    expect(m.items[1]).toMatchObject({ name: 'usage', text: '9%' })
    expect(m.items[3]).toMatchObject({ name: 'theme', unavailable: true })
    expect(m.state.phase).toBe('idle')
  })

  it('chỉ có result: chữ của lệnh vẫn hiện', () => {
    const m = new ChatModel()
    m.addUser('/reload-skills', 'user')
    m.ingest(localDone('81 skills', 'reload_skills'))
    expect(m.items.at(-1)).toMatchObject({ kind: 'command', name: 'reload-skills', text: '81 skills' })
  })

  it('/compact: đang nén → mốc nén → rảnh; tóm tắt và lời báo không thành tin', () => {
    const m = new ChatModel()
    m.addUser('/compact', 'user')
    m.beginTurn()
    m.ingest(sys('status', { status: 'compacting' }))
    expect(m.state.compacting).toBe(true)
    feed(m, [
      sys('status', { status: null, compact_result: 'success' }),
      sys('init', { session_id: 's' }),
      sys('compact_boundary', { compact_metadata: { trigger: 'manual', pre_tokens: 42616, post_tokens: 11210 } }),
      { type: 'user', isSynthetic: true, message: { content: 'This session is being continued…' } },
      { type: 'user', isReplay: true, message: { content: '<local-command-stdout>Compacted</local-command-stdout>' }, local_command_run: { command: 'compact' } },
      localDone('', 'compact')
    ])
    expect(m.items.map((i) => i.kind)).toEqual(['user', 'compact'])
    expect(m.items[1]).toMatchObject({ trigger: 'manual', preTokens: 42616, postTokens: 11210 })
    expect(m.state).toMatchObject({ phase: 'idle', compacting: false })
  })

  it('lỗi API do CLI viết: một thông báo lỗi, không lặp từ result', () => {
    const m = new ChatModel()
    m.beginTurn()
    feed(m, [
      { type: 'assistant', error: 'model_not_found', isApiErrorMessage: true, message: { id: 'e', model: '<synthetic>', content: [{ type: 'text', text: 'Model lỗi' }] } },
      { type: 'result', subtype: 'success', is_error: true, result: 'Model lỗi' }
    ])
    expect(m.items.map((i) => i.kind)).toEqual(['notice', 'turn'])
    expect(m.items[0]).toMatchObject({ level: 'error', text: 'Model lỗi' })
  })

  it('quyền theo status / init; chi phí của lượt tách khỏi tổng phiên', () => {
    const m = new ChatModel()
    m.ingest(sys('status', { status: null, permissionMode: 'acceptEdits' }))
    expect(m.state.permissionMode).toBe('acceptEdits')
    m.ingest(sys('init', { session_id: 's', permissionMode: 'plan' }))
    expect(m.state.permissionMode).toBe('plan')
    m.ingest({ ...done, total_cost_usd: 3, model_usage_since_last_result: { a: { costUSD: 0.5 }, b: { costUSD: 0.25 } } })
    expect(m.items.at(-1)).toMatchObject({ kind: 'turn', costUsd: 0.75 })
    expect(m.state.costUsd).toBe(3)
  })
})

describe('ChatModel — ảnh', () => {
  it('ảnh trong kết quả tool vào images, chữ không còn "[ảnh]"', () => {
    const m = new ChatModel()
    feed(m, [use('T', 'Read'), res('T', [{ type: 'text', text: 'đã chụp' }, image('eA==')])])
    expect(tool(assistants(m)[0].blocks[0])).toMatchObject({ output: 'đã chụp', images: [{ mediaType: 'image/png', data: 'eA==' }] })
  })

  it('quá CHAT_IMAGES_KEPT: ảnh cũ nhất bỏ dữ liệu, còn số lượng / nhãn', () => {
    const m = new ChatModel()
    m.addUser('xem', 'user', { imageData: [{ mediaType: 'image/png', data: 'cu' }] })
    feed(m, [use('T', 'Read'), res('T', [image('a'), image('b')])])
    for (let i = 0; i < CHAT_IMAGES_KEPT - 1; i++) m.addUser('n', 'user', { imageData: [{ mediaType: 'image/png', data: `${i}` }] })
    const changed = m.trimImages()
    expect(changed).toHaveLength(2)
    expect(m.items[0]).toMatchObject({ kind: 'user', images: 1 })
    expect(m.items[0]).not.toHaveProperty('imageData')
    expect(tool(assistants(m)[0].blocks[0])).toMatchObject({ output: '[ảnh]', images: [{ data: 'b' }] })
    expect(m.trimImages()).toEqual([])
  })

  it('tham số tool trong agent con: chữ dài bị cắt ở mọi tầng, không có gì dài thì giữ nguyên đối tượng', () => {
    const m = new ChatModel()
    const write = { type: 'tool_use', id: 'w', name: 'Write', input: { file_path: 'a.txt', content: 'x'.repeat(15_000) } }
    feed(m, [use('A'), { type: 'assistant', parent_tool_use_id: 'A', message: { id: 'k', content: [write] } }])
    const input = tool(tool(assistants(m)[0].blocks[0]).children![0]).input as { file_path: string; content: string }
    expect(input.file_path).toBe('a.txt')
    expect(input.content.length).toBeLessThan(4100)
    expect(input.content).toMatch(/11[.,]?000/)
    const small = { edits: [{ old_string: 'a' }] }
    expect(clipInput(small)).toBe(small)
    expect(clipInput({ edits: [{ old_string: 'y'.repeat(5000), n: 1 }] })).toMatchObject({ edits: [{ n: 1, old_string: expect.stringMatching(/^y{4000}\n/) }] })
  })

  it('trong agent con chỉ giữ vài ảnh mới nhất', () => {
    const m = new ChatModel()
    m.ingest(use('A'))
    for (let i = 0; i < 6; i++) feed(m, [use(`c${i}`, 'Read', 'A'), res(`c${i}`, [image(`${i}`)], 'A')])
    const kids = tool(assistants(m)[0].blocks[0]).children!.map((c) => tool(c).images?.[0].data)
    expect(kids).toEqual([undefined, undefined, '2', '3', '4', '5'])
  })
})

describe('result rỗng của thông báo tác vụ nền', () => {
  it('tới trước lượt thật (tiếp tục phiên): vẫn bận, không thêm dòng tổng kết', () => {
    const m = new ChatModel()
    m.setPhase('idle')
    m.addUser('hi', 'user')
    m.beginTurn()
    m.ingest({ type: 'result', subtype: 'success', result: '', num_turns: 0, duration_ms: 31, origin: { kind: 'task-notification' } })
    expect(m.state.phase).toBe('busy')
    expect(m.items.map((i) => i.kind)).toEqual(['user'])
    m.ingest({ type: 'result', subtype: 'success', result: 'Hi', num_turns: 1, duration_ms: 1463 })
    expect(m.state.phase).toBe('idle')
    expect(m.items.at(-1)).toMatchObject({ kind: 'turn', durationMs: 1463 })
  })
})

describe('ChatModel — dynamic workflow', () => {
  const SCRIPT = "export const meta = { name: 'tiny-demo' }"
  const phases = [{ type: 'workflow_phase', index: 1, title: 'Count' }, { type: 'workflow_phase', index: 2, title: 'Check' }]
  const agent = (index: number, phaseIndex: number, state: string, more: Record<string, unknown> = {}): unknown => ({ type: 'workflow_agent', index, label: `a:${index}`, phaseIndex, model: 'claude-haiku-5-5', state, ...more })
  const open = (): ChatModel => {
    const m = new ChatModel()
    feed(m, [
      { type: 'assistant', message: { id: 'msg_W', content: [{ type: 'tool_use', id: 'toolu_W', name: 'Workflow', input: { script: SCRIPT } }] } },
      { type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'w1', task_type: 'local_workflow', description: 'Adds numbers', start_time: 1000 }] },
      { type: 'system', subtype: 'task_started', task_id: 'w1', tool_use_id: 'toolu_W', task_type: 'local_workflow', workflow_name: 'tiny-demo', description: 'Adds numbers' },
      { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_W', content: 'Workflow launched in background.' }] } },
      { type: 'system', subtype: 'task_progress', task_id: 'w1', tool_use_id: 'toolu_W', description: 'Count: a:1', usage: { total_tokens: 10 }, workflow_progress: [...phases, agent(1, 1, 'start', { startedAt: 1100 }), agent(2, 1, 'start')] }
    ])
    return m
  }
  const flow = (m: ChatModel) => {
    const b = assistants(m)[0].blocks[0]
    return b.type === 'tool' ? b.workflow : undefined
  }

  it('tiến độ sống nằm trong tool đã mở workflow', () => {
    const m = open()
    expect(m.state.tasks?.[0]).toMatchObject({ kind: 'workflow', status: 'running', background: true })
    expect(flow(m)).toMatchObject({ name: 'tiny-demo', description: 'Adds numbers', status: 'running', phases: ['Count', 'Check'], tokens: 10 })
    expect(flow(m)?.agents.map((a) => [a.label, a.phase, a.state])).toEqual([['a:1', 0, 'running'], ['a:2', 0, 'queued']])
    // Sự kiện chỉ có số lần gọi tool (không kèm danh sách): giữ danh sách cũ.
    m.ingest({ type: 'system', subtype: 'task_progress', task_id: 'w1', workflow_agent_tool_calls: [{ index: 1, toolCalls: 2 }], usage: { total_tokens: 20 } })
    expect(flow(m)).toMatchObject({ tokens: 20, agents: [{ id: 1 }, { id: 2 }] })
    feed(m, [
      { type: 'system', subtype: 'task_updated', task_id: 'w1', patch: { status: 'completed', end_time: 5000 } },
      { type: 'system', subtype: 'task_notification', task_id: 'w1', status: 'completed', summary: 'done', workflow_progress: [...phases, agent(1, 1, 'done', { startedAt: 1100, durationMs: 900, tokens: 5, resultPreview: '7' }), agent(2, 1, 'done', { startedAt: 1100 }), agent(3, 2, 'error', { startedAt: 2000, error: 'API Error: overloaded' })] }
    ])
    expect(flow(m)).toMatchObject({ status: 'completed', endedAt: 5000 })
    expect(flow(m)?.agents.map((a) => [a.state, a.result])).toEqual([['done', '7'], ['done', undefined], ['failed', 'API Error: overloaded']])
  })

  it('bị dừng, hoặc tiến trình thoát: agent dở dang không kẹt "đang chạy"', () => {
    const stopped = open()
    stopped.ingest({ type: 'system', subtype: 'task_updated', task_id: 'w1', patch: { status: 'killed' } })
    expect(flow(stopped)?.status).not.toBe('running')
    expect(flow(stopped)?.agents.every((a) => a.state === 'stopped')).toBe(true)
    // Sự kiện thật khi bấm dừng: agent đang chạy bị ghi "error", agent chưa chạy vẫn "start".
    const killed = open()
    killed.ingest({ type: 'system', subtype: 'task_progress', task_id: 'w1', workflow_progress: [...phases, agent(1, 1, 'error', { startedAt: 1100, error: 'Stopped because the workflow was stopped' }), agent(2, 1, 'start')] })
    killed.ingest({ type: 'system', subtype: 'task_updated', task_id: 'w1', patch: { status: 'killed' } })
    expect(flow(killed)?.agents.map((a) => a.state)).toEqual(['stopped', 'stopped'])
    const gone = open()
    gone.closeAll()
    expect(flow(gone)).toMatchObject({ status: 'stopped', agents: [{ state: 'stopped' }, { state: 'stopped' }] })
  })
})
