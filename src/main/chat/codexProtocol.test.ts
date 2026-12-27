import { describe, expect, it } from 'vitest'
import { CHAT_IMAGES_KEPT, type ChatItem } from '@shared/chat'
import { codexAnswer, CodexChatModel, commandText } from './codexProtocol'

type Json = Record<string, unknown>
const T = 'turn-1'
const n = (method: string, params: Json): Json => ({ method, params: { threadId: 'th', ...params } })
const started = (item: Json): Json => n('item/started', { item, turnId: T })
const completed = (item: Json): Json => n('item/completed', { item, turnId: T })
const feed = (m: CodexChatModel, evs: Json[]): void => {
  for (const e of evs) m.ingestCodex(e)
}
const assistants = (m: CodexChatModel): Array<Extract<ChatItem, { kind: 'assistant' }>> =>
  m.items.filter((i): i is Extract<ChatItem, { kind: 'assistant' }> => i.kind === 'assistant')

const PS = '"C:\\\\WINDOWS\\\\System32\\\\WindowsPowerShell\\\\v1.0\\\\powershell.exe" -Command'
const exec = (id: string, script: string, extra: Json = {}): Json => ({
  type: 'commandExecution',
  id,
  command: `${PS} '${script}'`,
  cwd: 'C:\\proj',
  status: 'inProgress',
  commandActions: [{ type: 'unknown', command: script }],
  aggregatedOutput: null,
  exitCode: null,
  ...extra
})

/** Bắt chước lần chạy thật (codex-cli 0.162.0): lời dẫn → lệnh chạy ngay → lệnh xin duyệt → câu trả lời cuối. */
function run(): Json[] {
  return [
    n('turn/started', { turn: { id: T, status: 'inProgress', items: [] } }),
    started({ type: 'userMessage', id: 'u1', content: [{ type: 'text', text: 'Run echo hello', text_elements: [] }] }),
    started({ type: 'agentMessage', id: 'msg_1', text: '', phase: 'commentary' }),
    n('item/agentMessage/delta', { itemId: 'msg_1', turnId: T, delta: 'Tôi sẽ chạy ' }),
    n('item/agentMessage/delta', { itemId: 'msg_1', turnId: T, delta: '`echo hello`.' }),
    completed({ type: 'agentMessage', id: 'msg_1', text: 'Tôi sẽ chạy `echo hello`.', phase: 'commentary' }),
    started(exec('exec-1', 'echo hello')),
    n('item/commandExecution/outputDelta', { itemId: 'exec-1', turnId: T, delta: 'hello' }),
    n('item/commandExecution/outputDelta', { itemId: 'exec-1', turnId: T, delta: '\r\n' }),
    completed(exec('exec-1', 'echo hello', { status: 'completed', aggregatedOutput: 'hello\r\n', exitCode: 0 })),
    n('thread/tokenUsage/updated', { turnId: T, tokenUsage: { total: { totalTokens: 900 }, last: { totalTokens: 14448 }, modelContextWindow: 258400 } }),
    started({ type: 'reasoning', id: 'rs_1', summary: [], content: [] }),
    completed({ type: 'reasoning', id: 'rs_1', summary: [], content: [] }),
    started(exec('exec-2', "Set-Content a.txt 'hi'")),
    {
      method: 'item/commandExecution/requestApproval',
      id: 0,
      params: {
        threadId: 'th',
        turnId: T,
        itemId: 'exec-2',
        reason: 'May I create a.txt?',
        command: `${PS} "Set-Content a.txt 'hi'"`,
        cwd: 'C:\\proj',
        commandActions: [{ type: 'unknown', command: "Set-Content a.txt 'hi'" }],
        availableDecisions: ['accept', 'acceptForSession', 'cancel']
      }
    }
  ]
}

describe('CodexChatModel — một lượt có xin duyệt lệnh', () => {
  it('gom các item của lượt vào một mục assistant, lệnh hiện script thật, output stream, xin duyệt', () => {
    const m = new CodexChatModel()
    m.askPrefix = 'p-'
    m.patchState({ phase: 'idle' })
    feed(m, run())
    expect(m.turnId).toBe(T)
    expect(m.state).toMatchObject({ phase: 'waiting', contextUsed: 14448, contextSize: 258400 })
    // userMessage không thêm mục (app tự thêm lúc gửi); reasoning rỗng bị bỏ.
    expect(m.items.map((i) => i.kind)).toEqual(['assistant', 'ask'])
    const [a] = assistants(m)
    expect(a.blocks.map((b) => b.type)).toEqual(['text', 'tool', 'tool'])
    expect(a.blocks[0]).toEqual({ type: 'text', text: 'Tôi sẽ chạy `echo hello`.' })
    expect(a.blocks[1]).toMatchObject({ toolUseId: 'exec-1', name: 'Bash', input: { command: 'echo hello' }, state: 'ok', output: 'hello\r\n' })
    expect(a.blocks[2]).toMatchObject({ toolUseId: 'exec-2', state: 'running' })
    // Tool đang chạy: không nháy "đang gõ" (renderer hiện "đang làm…").
    expect(a.streaming).toBe(false)
    const ask = m.items[1]
    expect(ask).toMatchObject({ kind: 'ask', id: 'ask-p-0', requestId: 'p-0', tool: 'Bash', input: { command: "Set-Content a.txt 'hi'" }, reason: 'May I create a.txt?', canRemember: true, state: 'pending' })
  })

  it('khối sau thẻ xin quyền vào mục assistant mới; hết lượt → dòng tổng kết, idle', () => {
    const m = new CodexChatModel()
    m.patchState({ phase: 'idle' })
    feed(m, run())
    m.resolveAsk('0', 'allowed')
    feed(m, [
      completed(exec('exec-2', "Set-Content a.txt 'hi'", { status: 'completed', exitCode: 0 })),
      started({ type: 'agentMessage', id: 'msg_2', text: '', phase: 'final_answer' }),
      n('item/agentMessage/delta', { itemId: 'msg_2', turnId: T, delta: 'done' }),
      completed({ type: 'agentMessage', id: 'msg_2', text: 'done', phase: 'final_answer' }),
      n('turn/completed', { turn: { id: T, status: 'completed', durationMs: 7629, error: null } })
    ])
    expect(m.items.map((i) => i.kind)).toEqual(['assistant', 'ask', 'assistant', 'turn'])
    const [first, second] = assistants(m)
    expect(first.blocks[2]).toMatchObject({ toolUseId: 'exec-2', state: 'ok' })
    expect(second.blocks).toEqual([{ type: 'text', text: 'done' }])
    expect(second.streaming).toBe(false)
    expect(m.items[3]).toMatchObject({ kind: 'turn', durationMs: 7629, outcome: 'success' })
    expect(m.state.phase).toBe('idle')
    expect(m.turnId).toBeUndefined()
  })

  it('ngắt lượt: outcome interrupted, tool dở thành lỗi, thẻ chờ bị huỷ', () => {
    const m = new CodexChatModel()
    m.patchState({ phase: 'idle' })
    feed(m, run())
    m.markInterrupt()
    feed(m, [n('turn/completed', { turn: { id: T, status: 'interrupted', durationMs: 1200, error: null } })])
    expect(m.items.find((i) => i.kind === 'turn')).toMatchObject({ outcome: 'interrupted' })
    expect(m.items.find((i) => i.kind === 'ask')).toMatchObject({ state: 'cancelled' })
    expect(assistants(m)[0].blocks[2]).toMatchObject({ state: 'error' })
  })

  it('serverRequest/resolved huỷ thẻ còn chờ (Codex tự trả lời / lượt bị ngắt)', () => {
    const m = new CodexChatModel()
    m.askPrefix = 'x-'
    m.patchState({ phase: 'idle' })
    feed(m, run())
    const r = m.ingestCodex(n('serverRequest/resolved', { requestId: 0 }))
    expect(r.changed[0]).toMatchObject({ kind: 'ask', state: 'cancelled' })
    expect(m.state.phase).toBe('busy')
  })

  it('suy nghĩ stream (summary) thành khối thinking; lượt lỗi báo thông báo', () => {
    const m = new CodexChatModel()
    m.patchState({ phase: 'idle' })
    feed(m, [
      n('turn/started', { turn: { id: T } }),
      started({ type: 'reasoning', id: 'rs_2', summary: [], content: [] }),
      n('item/reasoning/summaryTextDelta', { itemId: 'rs_2', turnId: T, delta: '**Plan**', summaryIndex: 0 }),
      n('item/reasoning/summaryPartAdded', { itemId: 'rs_2', turnId: T, summaryIndex: 1 }),
      n('item/reasoning/summaryTextDelta', { itemId: 'rs_2', turnId: T, delta: 'step', summaryIndex: 1 }),
      completed({ type: 'reasoning', id: 'rs_2', summary: ['**Plan**', 'step'], content: [] }),
      n('error', { error: { message: 'stream disconnected' }, willRetry: true, turnId: T }),
      n('turn/completed', { turn: { id: T, status: 'failed', durationMs: 50, error: { message: 'Quota exceeded', additionalDetails: null } } })
    ])
    expect(assistants(m)[0].blocks).toEqual([{ type: 'thinking', text: '**Plan**\n\nstep' }])
    const notices = m.items.filter((i) => i.kind === 'notice')
    expect(notices.map((x) => (x.kind === 'notice' ? x.level : ''))).toEqual(['warn', 'error'])
    expect(m.items.find((i) => i.kind === 'turn')).toMatchObject({ outcome: 'error_during_execution' })
  })

  it('fileChange, mcpToolCall, webSearch → tên tool kiểu Claude để thẻ tool vẽ đúng', () => {
    const m = new CodexChatModel()
    feed(m, [
      completed({ type: 'fileChange', id: 'p1', status: 'completed', changes: [{ path: 'C:\\proj\\a.txt', kind: { type: 'update', move_path: null }, diff: '@@ -1 +1 @@\n-hi\n+hello\n' }] }),
      completed({ type: 'mcpToolCall', id: 'm1', server: 'stag', tool: 'task_list', status: 'completed', arguments: {}, result: { content: [{ type: 'text', text: '- Coder: no task' }] }, error: null }),
      completed({ type: 'mcpToolCall', id: 'm2', server: 'stag', tool: 'task_start', status: 'failed', arguments: { title: 'x' }, result: null, error: { message: 'boom' } }),
      completed({ type: 'webSearch', id: 'w1', query: 'codex app-server', action: null }),
      completed(exec('e9', 'exit 3', { status: 'completed', exitCode: 3, aggregatedOutput: '' }))
    ])
    const blocks = assistants(m)[0].blocks
    expect(blocks[0]).toMatchObject({ name: 'ApplyPatch', input: { changes: [{ path: 'C:\\proj\\a.txt', kind: 'update', diff: '@@ -1 +1 @@\n-hi\n+hello\n' }] }, state: 'ok' })
    expect(blocks[1]).toMatchObject({ name: 'mcp__stag__task_list', state: 'ok', output: '- Coder: no task' })
    expect(blocks[2]).toMatchObject({ name: 'mcp__stag__task_start', state: 'error', output: 'boom' })
    expect(blocks[3]).toMatchObject({ name: 'WebSearch', input: { query: 'codex app-server' } })
    expect(blocks[4]).toMatchObject({ name: 'Bash', state: 'error' })
  })

  it('thẻ xin sửa file lấy nội dung sửa từ khối fileChange; thẻ "declined" → denied', () => {
    const m = new CodexChatModel()
    const change = { type: 'fileChange', id: 'p2', status: 'inProgress', changes: [{ path: 'b.txt', kind: { type: 'add' }, diff: 'x\n' }] }
    feed(m, [started(change), { method: 'item/fileChange/requestApproval', id: 5, params: { threadId: 'th', turnId: T, itemId: 'p2', reason: null, grantRoot: null } }])
    const ask = m.items.find((i) => i.kind === 'ask')
    expect(ask).toMatchObject({ tool: 'ApplyPatch', input: { changes: [{ path: 'b.txt', kind: 'add' }] } })
    feed(m, [completed({ ...change, status: 'declined' })])
    expect(assistants(m)[0].blocks[0]).toMatchObject({ state: 'denied' })
  })

  it('hạn mức: cửa sổ ≤ 6 giờ là "5 giờ", cửa sổ dài là "tuần"', () => {
    const m = new CodexChatModel()
    m.ingestCodex(n('account/rateLimits/updated', { rateLimits: { primary: { usedPercent: 30, windowDurationMins: 300, resetsAt: 100 }, secondary: { usedPercent: 5, windowDurationMins: 10080, resetsAt: 200 } } }))
    expect(m.state.quota).toEqual({ fiveHour: { utilization: 0.3, resetsAt: 100 }, sevenDay: { utilization: 0.05, resetsAt: 200 } })
    m.ingestCodex(n('account/rateLimits/updated', { rateLimits: { primary: { usedPercent: 3, windowDurationMins: 43200, resetsAt: 300 }, secondary: null } }))
    expect(m.state.quota).toEqual({ sevenDay: { utilization: 0.03, resetsAt: 300 } })
  })

  it('yêu cầu app không hỗ trợ: trả lời ngay (không treo lượt)', () => {
    const m = new CodexChatModel()
    expect(m.ingestCodex({ method: 'item/tool/call', id: 9, params: {} }).reply).toMatchObject({ rpcId: 9, error: expect.any(String) })
    expect(m.ingestCodex({ method: 'execCommandApproval', id: 10, params: {} }).reply).toEqual({ rpcId: 10, result: { decision: 'denied' } })
    const form = m.ingestCodex({ method: 'mcpServer/elicitation/request', id: 11, params: { serverName: 'x', mode: 'form', message: 'Điền', requestedSchema: {} } })
    expect(form.reply).toMatchObject({ rpcId: 11, result: { action: 'decline' } })
    expect(m.items.some((i) => i.kind === 'ask')).toBe(false)
  })
})

describe('CodexChatModel — nén, ảnh, danh sách việc, review', () => {
  const usage = (total: number): Json => n('thread/tokenUsage/updated', { turnId: T, tokenUsage: { total: { totalTokens: total }, last: { totalTokens: total }, modelContextWindow: 258400 } })

  it('nén context: một mốc dù Codex báo hai đường, có số token trước / sau', () => {
    const m = new CodexChatModel()
    m.patchState({ phase: 'idle' })
    feed(m, [usage(200_000), started({ type: 'contextCompaction', id: 'c1' })])
    expect(m.state.compacting).toBe(true)
    feed(m, [usage(30_000), completed({ type: 'contextCompaction', id: 'c1' }), n('thread/compacted', { turnId: T })])
    expect(m.state.compacting).toBe(false)
    expect(m.items).toMatchObject([{ kind: 'compact', trigger: 'auto', preTokens: 200_000, postTokens: 30_000 }])
    // Nén lần nữa trong cùng lượt: mốc mới; số token đến sau vẫn được ghi.
    feed(m, [usage(210_000), started({ type: 'contextCompaction', id: 'c2' }), completed({ type: 'contextCompaction', id: 'c2' }), usage(28_000), usage(29_000)])
    expect(m.items.length).toBe(2)
    expect(m.items[1]).toMatchObject({ preTokens: 210_000, postTokens: 28_000 })
  })

  it('ảnh trong kết quả tool vào block.images, không còn chữ thay ảnh', () => {
    const m = new CodexChatModel()
    feed(m, [
      completed({ type: 'mcpToolCall', id: 'm1', server: 'stag', tool: 'browser_screenshot', status: 'completed', arguments: {}, result: { content: [{ type: 'image', data: 'AA', mimeType: 'image/png' }] }, error: null }),
      completed({ type: 'dynamicToolCall', id: 'd1', tool: 'shot', status: 'completed', arguments: {}, success: true, contentItems: [{ type: 'inputImage', imageUrl: 'data:image/jpeg;base64,BB' }] }),
      completed({ type: 'imageGeneration', id: 'g1', status: 'completed', revisedPrompt: 'mèo', result: 'iVBOR', failure: null })
    ])
    const blocks = assistants(m)[0].blocks
    expect(blocks[0]).toMatchObject({ images: [{ mediaType: 'image/png', data: 'AA' }] })
    expect(blocks[0]).not.toHaveProperty('output')
    expect(blocks[1]).toMatchObject({ images: [{ mediaType: 'image/jpeg', data: 'BB' }] })
    expect(blocks[2]).toMatchObject({ name: 'ImageGeneration', input: { prompt: 'mèo' }, images: [{ mediaType: 'image/png', data: 'iVBOR' }] })
  })

  it('chỉ giữ dữ liệu của những ảnh mới nhất', () => {
    const m = new CodexChatModel()
    for (let i = 0; i < CHAT_IMAGES_KEPT + 1; i++) m.setUserImages(m.addUser(`${i}`, 'user'), [{ mediaType: 'image/png', data: `${i}` }])
    const users = m.items.filter((i) => i.kind === 'user')
    expect(users[0]).toMatchObject({ images: 1 })
    expect(users[0]).not.toHaveProperty('imageData')
    expect(users[1]).toMatchObject({ imageData: [{ data: '1' }] })
  })

  it('kế hoạch của lượt: một thẻ TodoWrite cập nhật tại chỗ', () => {
    const m = new CodexChatModel()
    const plan = (...st: string[]): Json => n('turn/plan/updated', { turnId: T, explanation: null, plan: st.map((status, i) => ({ step: `b${i}`, status })) })
    feed(m, [plan('inProgress', 'pending'), plan('completed', 'inProgress')])
    expect(assistants(m)[0].blocks).toEqual([
      { type: 'tool', toolUseId: `plan-${T}`, name: 'TodoWrite', state: 'ok', input: { todos: [{ content: 'b0', status: 'completed' }, { content: 'b1', status: 'in_progress' }] } }
    ])
  })

  it('kết quả review hiện một lần', () => {
    const m = new CodexChatModel()
    feed(m, [completed({ type: 'exitedReviewMode', id: 'r1', review: 'Có 1 lỗi' }), completed({ type: 'agentMessage', id: 'r2', text: 'Có 1 lỗi' })])
    expect(assistants(m).flatMap((a) => a.blocks)).toEqual([{ type: 'text', text: 'Có 1 lỗi' }])
  })
})

describe('CodexChatModel — agent con và lệnh nền', () => {
  const kid = (method: string, params: Json): Json => ({ method, params: { threadId: 'kid', turnId: 'k1', ...params } })
  const spawn = (extra: Json = {}): Json => ({ type: 'collabAgentToolCall', id: 'sp', tool: 'spawnAgent', status: 'inProgress', senderThreadId: 'th', receiverThreadIds: [], prompt: 'Tìm lỗi\nchi tiết', agentsStates: {}, ...extra })
  const model = (): CodexChatModel => {
    const m = new CodexChatModel()
    m.threadId = 'th'
    m.patchState({ phase: 'idle' })
    feed(m, [
      n('turn/started', { turn: { id: T } }),
      started(spawn()),
      // Agent con chạy trước khi thẻ Task biết id thread của nó.
      { method: 'thread/started', params: { thread: { id: 'kid', agentNickname: 'Ada', agentRole: 'explorer' } } },
      kid('turn/started', { turn: { id: 'k1' } }),
      kid('item/started', { item: exec('k-exec', 'npm test') }),
      completed(spawn({ status: 'completed', receiverThreadIds: ['kid'], agentsStates: { kid: { status: 'running', message: null } } }))
    ])
    return m
  }

  it('việc của agent con nằm trong thẻ Task, lượt của nó không kết thúc lượt chính', () => {
    const m = model()
    expect(m.state.tasks).toMatchObject([{ id: 'kid', toolUseId: 'sp', kind: 'agent', description: 'Tìm lỗi', agentType: 'Ada · explorer', status: 'running', toolUses: 1, activity: 'Bash: npm test' }])
    expect(m.kidTurn('kid')).toBe('k1')
    feed(m, [
      kid('item/completed', { item: exec('k-exec', 'npm test', { status: 'completed', exitCode: 0, aggregatedOutput: 'ok' }) }),
      kid('item/completed', { item: { type: 'agentMessage', id: 'k-msg', text: 'Không có lỗi' } }),
      kid('thread/tokenUsage/updated', { tokenUsage: { total: { totalTokens: 500 }, last: { totalTokens: 400 } } }),
      kid('turn/completed', { turn: { id: 'k1', status: 'completed' } })
    ])
    expect(m.items.map((i) => i.kind)).toEqual(['assistant'])
    expect(assistants(m)[0].blocks).toMatchObject([
      { name: 'Task', taskId: 'kid', children: [{ name: 'Bash', state: 'ok', output: 'ok' }, { type: 'text', text: 'Không có lỗi' }] }
    ])
    expect(m.state).toMatchObject({ phase: 'busy', tasks: [{ status: 'completed', summary: 'Không có lỗi', tokens: 500 }] })
    expect(m.state.contextUsed).toBeUndefined()
  })

  it('thẻ Task giữ nhỏ: vài ảnh mới nhất, tham số dài bị cắt', () => {
    const m = model()
    const shot = (i: number): Json => ({ type: 'mcpToolCall', id: `s${i}`, server: 'x', tool: 'shot', status: 'completed', arguments: i ? {} : { text: 'a'.repeat(9000) }, result: { content: [{ type: 'image', data: `${i}`, mimeType: 'image/png' }] }, error: null })
    feed(m, Array.from({ length: 10 }, (_, i) => kid('item/completed', { item: shot(i) })))
    const task = assistants(m)[0].blocks[0]
    const kids = (task.type === 'tool' && task.children ? task.children : []).filter((b) => b.type === 'tool')
    expect(kids.flatMap((b) => b.images?.map((x) => x.data) ?? [])).toEqual(['6', '7', '8', '9'])
    expect(JSON.stringify(kids[1].input).length).toBeLessThan(4200)
    expect(JSON.stringify(kids[1].input)).toMatch(/5[.,]?000/)
  })

  it('thẻ xin quyền của agent con vẫn chờ khi lượt chính xong; trả lời rồi thì rảnh', () => {
    const m = model()
    m.ingestCodex({ method: 'item/commandExecution/requestApproval', id: 3, params: { threadId: 'kid', turnId: 'k1', itemId: 'k-exec', command: 'npm test' } })
    feed(m, [n('turn/completed', { turn: { id: T, status: 'completed' } })])
    expect(m.state.phase).toBe('waiting')
    m.resolveAsk('3', 'allowed')
    m.leaveWaiting()
    expect(m.state.phase).toBe('idle')
  })

  it('subAgentActivity (codex mới): started mở thẻ, completed đóng tác vụ', () => {
    const m = new CodexChatModel()
    m.threadId = 'th'
    const act = (id: string, kind: string): Json => completed({ type: 'subAgentActivity', id, kind, agentThreadId: 'k2', agentPath: '/root/soat', model: null })
    feed(m, [act('a1', 'started'), act('a2', 'completed')])
    expect(assistants(m)[0].blocks).toMatchObject([{ name: 'Task', input: { description: '/root/soat' }, taskId: 'k2', state: 'ok' }])
    expect(m.state.tasks).toMatchObject([{ id: 'k2', status: 'completed' }])
  })

  it('lệnh còn chạy sau khi hết lượt thành tác vụ nền, xong thì đóng', () => {
    const m = new CodexChatModel()
    feed(m, [started(exec('bg', 'npm run dev', { processId: '77' })), started(exec('dead', 'x', { processId: '78' })), n('turn/completed', { turn: { id: T, status: 'completed' } })])
    expect(m.openCommands).toEqual(['bg', 'dead'])
    m.syncBackground(m.openCommands, new Set(['bg']))
    expect(m.openCommands).toEqual(['bg'])
    expect(m.processOf('bg')).toBe('77')
    // Lượt sau kết thúc không đụng tới lệnh nền.
    feed(m, [n('turn/completed', { turn: { id: 't2', status: 'completed' } })])
    expect(assistants(m)[0].blocks).toMatchObject([{ state: 'running', taskId: 'bg' }, { state: 'error' }])
    expect(m.state.tasks).toMatchObject([{ id: 'bg', kind: 'shell', description: 'npm run dev', status: 'running' }])
    feed(m, [completed(exec('bg', 'npm run dev', { status: 'completed', exitCode: 0 }))])
    expect(m.state.tasks).toMatchObject([{ id: 'bg', status: 'completed' }])
    expect(assistants(m)[0].blocks[0]).toMatchObject({ state: 'ok' })
  })
})

describe('codexAnswer', () => {
  const base = (method: string, params: Json = {}, input: unknown = {}): Parameters<typeof codexAnswer>[0] => ({
    method,
    params,
    item: { kind: 'ask', id: 'a', at: '', requestId: 'r', tool: 't', input, canRemember: true, state: 'pending' }
  })

  it('lệnh / sửa file: accept, acceptForSession (Luôn cho phép), decline', () => {
    expect(codexAnswer(base('item/commandExecution/requestApproval'), 'allow', false)).toEqual({ decision: 'accept' })
    expect(codexAnswer(base('item/fileChange/requestApproval'), 'allow', true)).toEqual({ decision: 'acceptForSession' })
    expect(codexAnswer(base('item/commandExecution/requestApproval'), 'deny', false)).toEqual({ decision: 'decline' })
  })

  it('câu hỏi: nhãn đã chọn theo id câu hỏi', () => {
    const input = { questions: [{ id: 'q1', question: 'Màu?', header: 'Màu', options: [{ label: 'Đỏ' }, { label: 'Xanh' }] }] }
    expect(codexAnswer(base('item/tool/requestUserInput', {}, input), 'allow', false, { ...input, answers: { 'Màu?': 'Xanh' } })).toEqual({ answers: { q1: { answers: ['Xanh'] } } })
    expect(codexAnswer(base('item/tool/requestUserInput', {}, input), 'deny', false)).toEqual({ answers: {} })
  })

  it('thêm quyền: cấp đúng phần được xin, theo lượt hoặc cả phiên', () => {
    const params = { permissions: { network: { enabled: true }, fileSystem: null } }
    expect(codexAnswer(base('item/permissions/requestApproval', params), 'allow', false)).toEqual({ permissions: { network: { enabled: true } }, scope: 'turn' })
    expect(codexAnswer(base('item/permissions/requestApproval', params), 'deny', true)).toEqual({ permissions: {}, scope: 'session' })
  })
})

describe('commandText', () => {
  it('ưu tiên script trong commandActions, rồi tới lệnh (chuỗi hoặc argv)', () => {
    expect(commandText({ command: 'pwsh -c ls', commandActions: [{ command: 'ls' }] })).toBe('ls')
    expect(commandText({ command: 'pwsh -c "a; b"', commandActions: [{ command: 'a' }, { command: 'b' }] })).toBe('pwsh -c "a; b"')
    expect(commandText({ command: ['git', 'status'] })).toBe('git status')
  })
})
