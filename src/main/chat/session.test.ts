import { tmpdir } from 'node:os'
import { afterEach, describe, expect, it } from 'vitest'
import { parseChatControl } from './control'
import { catalogCommands, catalogModels, ChatSession, contextUsageOf, type ChatEventBody, type ChatSessionOptions } from './session'

let open: ChatSession[] = []

/** Phiên chat với một tiến trình node đứng chờ; ghi lại những gì app gửi vào stdin. */
function session(over: Partial<ChatSessionOptions> = {}): { s: ChatSession; writes: Array<Record<string, unknown>> } {
  const s = new ChatSession({ command: process.execPath, args: ['-e', 'process.stdin.resume()'], cwd: tmpdir(), env: process.env, emit: () => {}, onExit: () => {}, ...over })
  const writes: Array<Record<string, unknown>> = []
  ;(s as unknown as { write: (o: Record<string, unknown>) => void }).write = (o) => writes.push(o)
  open.push(s)
  return { s, writes }
}

const ask = {
  type: 'control_request',
  request_id: 'REQ1',
  request: { subtype: 'can_use_tool', tool_name: 'Write', input: { file_path: 'a.txt', content: 'x' }, permission_suggestions: [], tool_use_id: 'toolu_1' }
}

afterEach(() => {
  for (const s of open) s.kill()
  open = []
})

describe('ChatSession: không mở được tiến trình', () => {
  it('hiện thông báo lỗi trong hội thoại', async () => {
    const events: Array<{ type: string; item?: { kind: string; level?: string; text?: string } }> = []
    const exited = new Promise<void>((done) => {
      const s = new ChatSession({ command: 'stag-khong-co-lenh-nay', args: [], cwd: tmpdir(), env: process.env, emit: (e) => events.push(e as never), onExit: () => done() })
      open.push(s)
      s.start([], 'sid')
    })
    await exited
    expect(events.some((e) => e.type === 'upsert' && e.item?.kind === 'notice' && e.item.level === 'error' && /ENOENT/.test(e.item.text ?? ''))).toBe(true)
  })
})

describe('ChatSession.interrupt', () => {
  it('thẻ xin quyền đang chờ: trả lời deny cho Claude trước khi gửi interrupt', () => {
    const { s, writes } = session()
    s.start([], 'sid')
    s.send('làm đi')
    ;(s as unknown as { onLine: (ev: unknown) => void }).onLine(ask)
    expect(s.hasPendingAsk()).toBe(true)
    writes.length = 0
    s.interrupt()
    expect(writes.map((w) => (w.type === 'control_response' ? `res:${(w.response as { request_id: string }).request_id}` : `req:${(w.request as { subtype: string }).subtype}`))).toEqual([
      'res:REQ1',
      'req:interrupt'
    ])
    expect(((writes[0].response as { response: { behavior: string } }).response).behavior).toBe('deny')
    expect(s.hasPendingAsk()).toBe(false)
  })

  it('không có lượt đang chạy: không gửi gì', () => {
    const { s, writes } = session()
    s.start([], 'sid', true)
    writes.length = 0
    s.interrupt()
    expect(writes).toEqual([])
  })

  it('thẻ của agent con chạy nền lúc rảnh: chỉ từ chối thẻ, không ngắt, về rảnh', () => {
    const { s, writes } = session()
    s.start([], 'sid', true)
    line(s, ask)
    expect(s.model.state.phase).toBe('waiting')
    writes.length = 0
    s.interrupt()
    expect(writes.map((w) => w.type)).toEqual(['control_response'])
    expect(s.model.state.phase).toBe('idle')
  })
})

const line = (s: ChatSession, ev: unknown): void => (s as unknown as { onLine: (ev: unknown) => void }).onLine(ev)
const subtypeOf = (w: Record<string, unknown>): string => (w.request as { subtype?: string } | undefined)?.subtype ?? ''
/** Trả lời control_request gần nhất loại `subtype`. */
function reply(s: ChatSession, writes: Array<Record<string, unknown>>, subtype: string, response: unknown, error?: string): void {
  const w = writes.filter((x) => subtypeOf(x) === subtype).at(-1)!
  line(s, { type: 'control_response', response: error ? { subtype: 'error', request_id: w.request_id, error } : { subtype: 'success', request_id: w.request_id, response } })
}

describe('ChatSession: initialize và catalog', () => {
  it('hỏi ngay khi mở, không làm phiên bận; init báo lệnh chỉ có trong terminal thì bỏ khỏi danh sách', async () => {
    const events: ChatEventBody[] = []
    const { s, writes } = session({ emit: (e) => events.push(e), initialState: { permissionMode: 'plan', effort: 'high' } })
    s.start([], 'sid', true)
    expect(subtypeOf(writes[0])).toBe('initialize')
    expect(s.model.state).toMatchObject({ phase: 'idle', permissionMode: 'plan', effort: 'high' })
    reply(s, writes, 'initialize', {
      commands: [{ name: 'compact', description: 'x', builtin: true }, { name: 'doctor', description: 'y' }, { name: '__in', description: 'z' }],
      models: [{ value: 'opus', displayName: 'Opus' }],
      current_permission_mode: 'plan'
    })
    await Promise.resolve()
    await Promise.resolve()
    expect(s.catalog).toMatchObject({ canStopTask: true, canContext: true, permissionModes: ['default', 'acceptEdits', 'auto', 'plan'] })
    expect(s.catalog?.commands?.map((c) => c.name)).toEqual(['compact', 'doctor'])
    line(s, { type: 'system', subtype: 'init', session_id: 'sid', terminal_slash_commands: ['doctor'] })
    expect(s.catalog?.commands?.map((c) => c.name)).toEqual(['compact'])
    line(s, { type: 'system', subtype: 'commands_changed', commands: [{ name: 'moi', description: '' }, { name: 'doctor', description: '' }] })
    expect(s.catalog?.commands?.map((c) => c.name)).toEqual(['moi'])
    expect(events.filter((e) => e.type === 'catalog')).toHaveLength(3)
    expect(s.snapshot().catalog).toBe(s.catalog)
  })

  it('initialize lỗi: phiên vẫn dùng được', async () => {
    const { s, writes } = session()
    s.start([], 'sid', true)
    reply(s, writes, 'initialize', null, 'unknown subtype')
    await new Promise((r) => setTimeout(r, 0))
    // Danh mục rỗng (không phải null): ô soạn thôi hiện "đang tải danh sách lệnh".
    expect(s.catalog).toEqual({})
    s.send('chào')
    expect(writes.at(-1)?.type).toBe('user')
  })

  it('lệnh: mô tả ngắn cho menu, alias; model: effort chỉ khi hỗ trợ', () => {
    expect(catalogCommands([{ name: 'usage', description: 'dài', menuDescription: 'ngắn', argumentHint: '[x]', aliases: ['cost'], builtin: true }], new Set())).toEqual([
      { name: 'usage', description: 'ngắn', argumentHint: '[x]', aliases: ['cost'], builtin: true }
    ])
    expect(
      catalogModels([
        { value: 'opus', resolvedModel: 'claude-opus-5-6', displayName: 'Opus 5.6', supportsEffort: true, supportedEffortLevels: ['low', 'high'], supportsAutoMode: true },
        { value: 'cu', displayName: 'Cũ' }
      ])
    ).toEqual([{ value: 'opus', resolved: 'claude-opus-5-6', label: 'Opus 5.6', efforts: ['low', 'high'], auto: true }, { value: 'cu', label: 'Cũ' }])
  })
})

describe('ChatSession.control', () => {
  it('gửi đúng yêu cầu, chỉ đổi state khi CLI nhận', async () => {
    const { s, writes } = session()
    s.start([], 'sid', true)
    const model = s.control({ type: 'model', model: 'sonnet' })
    expect(writes.at(-1)?.request).toEqual({ subtype: 'set_model', model: 'sonnet' })
    reply(s, writes, 'set_model', { model: 'claude-sonnet-5-6' })
    await model
    expect(s.model.state.model).toBe('claude-sonnet-5-6')

    const effort = s.control({ type: 'effort', effort: 'default' })
    expect(writes.at(-1)?.request).toEqual({ subtype: 'apply_flag_settings', settings: { effortLevel: null } })
    reply(s, writes, 'apply_flag_settings', undefined)
    await effort
    expect(s.model.state.effort).toBe('')

    const perm = s.control({ type: 'permission', mode: 'plan' })
    reply(s, writes, 'set_permission_mode', null, 'không được')
    await expect(perm).rejects.toThrow('không được')
    expect(s.model.state.permissionMode).toBeUndefined()

    const stop = s.control({ type: 'stopTask', taskId: 't1' })
    expect(writes.at(-1)?.request).toEqual({ subtype: 'stop_task', task_id: 't1' })
    reply(s, writes, 'stop_task', {})
    await stop
  })

  it('quyền "mặc định" = mức CLI tự chọn lúc mở phiên, không phải luôn hỏi', async () => {
    const { s, writes } = session({ initialState: { permissionMode: 'default', effort: '' } })
    s.start([], 'sid')
    reply(s, writes, 'initialize', { current_permission_mode: 'acceptEdits' })
    await new Promise((r) => setTimeout(r, 0))
    expect(s.model.state.permissionMode).toBe('acceptEdits')
    for (const [pick, sent] of [['plan', 'plan'], ['default', 'acceptEdits']] as const) {
      const p = s.control({ type: 'permission', mode: pick })
      expect(writes.at(-1)?.request).toEqual({ subtype: 'set_permission_mode', mode: sent })
      reply(s, writes, 'set_permission_mode', {})
      await p
      expect(s.model.state.permissionMode).toBe(sent)
    }
  })

  it('phiên mở bằng mức khác: "mặc định" đọc từ cài đặt Claude Code, không đặt thì là hỏi', async () => {
    let set: string | null = 'bypassPermissions'
    const { s, writes } = session({ initialState: { permissionMode: 'plan', effort: '' }, settingsMode: async () => set })
    s.start([], 'sid')
    reply(s, writes, 'initialize', { current_permission_mode: 'plan' })
    for (const [sent, shown] of [['bypassPermissions', 'fullAccess'], ['default', 'default']]) {
      const p = s.control({ type: 'permission', mode: 'default' })
      await new Promise((r) => setTimeout(r, 0))
      expect(writes.at(-1)?.request).toEqual({ subtype: 'set_permission_mode', mode: sent })
      reply(s, writes, 'set_permission_mode', {})
      await p
      expect(s.model.state.permissionMode).toBe(shown)
      set = null
    }
  })

  it('toàn quyền = bypassPermissions; chỉ cho chọn khi tiến trình mở với cờ cho phép', async () => {
    const { s, writes } = session({ initialState: { permissionMode: 'default', effort: '' }, canBypass: true })
    s.start([], 'sid')
    reply(s, writes, 'initialize', { current_permission_mode: 'default' })
    await new Promise((r) => setTimeout(r, 0))
    expect(s.catalog?.permissionModes).toContain('fullAccess')
    const p = s.control({ type: 'permission', mode: 'fullAccess' })
    await new Promise((r) => setTimeout(r, 0))
    expect(writes.at(-1)?.request).toEqual({ subtype: 'set_permission_mode', mode: 'bypassPermissions' })
    reply(s, writes, 'set_permission_mode', {})
    await p
    expect(s.model.state.permissionMode).toBe('fullAccess')
  })

  it('tiến trình thoát: yêu cầu đang chờ bị từ chối', async () => {
    const { s } = session()
    s.start([], 'sid', true)
    const p = s.control({ type: 'model', model: 'opus' })
    s.kill()
    await expect(p).rejects.toThrow()
  })

  it('kiểm dữ liệu từ renderer', () => {
    expect(parseChatControl({ type: 'model', model: 'claude-opus-5-6[1m]', thua: 1 }, 'claude')).toEqual({ type: 'model', model: 'claude-opus-5-6[1m]' })
    expect(parseChatControl({ type: 'model', model: '' }, 'claude')).toBeNull()
    expect(parseChatControl({ type: 'model', model: 'a b; rm' }, 'claude')).toBeNull()
    expect(parseChatControl({ type: 'effort', effort: 'HIGH!' }, 'claude')).toBeNull()
    expect(parseChatControl({ type: 'permission', mode: 'fullAccess' }, 'claude')).toEqual({ type: 'permission', mode: 'fullAccess' })
    expect(parseChatControl({ type: 'permission', mode: 'fullAccess' }, 'codex')).toEqual({ type: 'permission', mode: 'fullAccess' })
    expect(parseChatControl({ type: 'permission', mode: 'bypassPermissions' }, 'codex')).toBeNull()
    expect(parseChatControl({ type: 'stopTask', taskId: 5 }, 'claude')).toBeNull()
    expect(parseChatControl(null, 'claude')).toBeNull()
  })
})

describe('ChatSession: context và phiên', () => {
  it('get_context_usage → bảng chi tiết, nhóm xếp nhiều → ít, tool chưa nạp không tính', () => {
    const u = contextUsageOf({
      model: 'm',
      totalTokens: 100,
      maxTokens: 1000,
      percentage: 10,
      isAutoCompactEnabled: true,
      autoCompactThreshold: 900,
      categories: [{ name: 'System tools (deferred)', tokens: 5, kind: 'deferred', isDeferred: true, color: 'x' }],
      memoryFiles: [{ path: 'a.md', tokens: 1 }, { path: 'b.md', tokens: 9 }],
      mcpTools: [{ name: 'mcp__a__b', tokens: 7, isLoaded: false }, { name: 'mcp__a__c', tokens: 3, isLoaded: true }],
      skills: { skillFrontmatter: [{ name: 's', tokens: 2 }] },
      agents: [{ agentType: 'Explore', tokens: 4 }]
    })
    expect(u).toEqual({
      model: 'm',
      totalTokens: 100,
      maxTokens: 1000,
      percentage: 10,
      autoCompactAt: 900,
      categories: [{ name: 'System tools (deferred)', tokens: 5, kind: 'deferred', deferred: true }],
      details: [
        { group: 'memory', name: 'b.md', tokens: 9 },
        { group: 'memory', name: 'a.md', tokens: 1 },
        { group: 'mcp', name: 'mcp__a__c', tokens: 3 },
        { group: 'skills', name: 's', tokens: 2 },
        { group: 'agents', name: 'Explore', tokens: 4 }
      ]
    })
  })

  it('tiếp tục phiên: đo context ngay sau initialize; phiên mới thì không', async () => {
    for (const resumed of [true, false]) {
      const { s, writes } = session()
      s.start([], 'sid', resumed)
      reply(s, writes, 'initialize', {})
      await new Promise((r) => setTimeout(r, 0))
      expect(writes.some((w) => subtypeOf(w) === 'get_context_usage')).toBe(resumed)
      if (!resumed) continue
      reply(s, writes, 'get_context_usage', { totalTokens: 33_000, maxTokens: 1_000_000 })
      await new Promise((r) => setTimeout(r, 0))
      expect(s.model.state).toMatchObject({ phase: 'idle', contextUsed: 33_000, contextSize: 1_000_000 })
    }
  })

  it('cửa sổ context: lấy số CLI thật sự dùng, không lấy cửa sổ tối đa của model; đổi model thì hỏi lại', async () => {
    const { s, writes } = session()
    const turn = (model: string): void => {
      line(s, { type: 'system', subtype: 'init', session_id: 'sid', model })
      line(s, { type: 'result', subtype: 'success', result: 'x', num_turns: 1, modelUsage: { [model]: { contextWindow: 1_000_000 } } })
    }
    const asked = (): number => writes.filter((w) => subtypeOf(w) === 'get_context_usage').length
    s.start([], 'sid')
    reply(s, writes, 'initialize', {})
    await new Promise((r) => setTimeout(r, 0))
    s.send('a')
    turn('haiku')
    expect(asked()).toBe(1)
    reply(s, writes, 'get_context_usage', { totalTokens: 40_000, maxTokens: 400_000 })
    await new Promise((r) => setTimeout(r, 0))
    expect(s.model.state).toMatchObject({ contextUsed: 40_000, contextSize: 400_000 })
    s.send('b')
    turn('haiku')
    expect(s.model.state.contextSize).toBe(400_000)
    expect(asked()).toBe(1)
    s.send('c')
    turn('opus')
    expect(asked()).toBe(2)
  })

  it('cửa sổ context đo trước lượt đầu chỉ là số tạm: lượt thật đầu tiên xong thì đo lại', async () => {
    const { s, writes } = session()
    s.start([], 'sid', true)
    reply(s, writes, 'initialize', {})
    await new Promise((r) => setTimeout(r, 0))
    line(s, { type: 'system', subtype: 'init', session_id: 'sid', model: 'haiku' })
    reply(s, writes, 'get_context_usage', { totalTokens: 30_000, maxTokens: 1_000_000 })
    await new Promise((r) => setTimeout(r, 0))
    s.send('a')
    line(s, { type: 'result', subtype: 'success', result: 'x', num_turns: 1 })
    reply(s, writes, 'get_context_usage', { totalTokens: 40_000, maxTokens: 400_000 })
    await new Promise((r) => setTimeout(r, 0))
    expect(s.model.state).toMatchObject({ contextUsed: 40_000, contextSize: 400_000 })
  })

  it('thêm thư mục: gửi cả danh sách đã thêm, trùng thì thôi, CLI từ chối thì không nhớ', async () => {
    const { s, writes } = session()
    s.start([], 'sid', true)
    const sent = (): unknown[] => writes.filter((w) => subtypeOf(w) === 'apply_flag_settings').map((w) => (w.request as { settings: unknown }).settings)
    const add = async (dir: string, error?: string): Promise<void> => {
      const p = s.addFolder(dir)
      reply(s, writes, 'apply_flag_settings', {}, error)
      await p
    }
    await add('C:/a')
    await expect(add('C:/x', 'hỏng')).rejects.toThrow()
    await add('C:/b')
    await s.addFolder('C:/a')
    expect(sent().at(-1)).toEqual({ permissions: { additionalDirectories: ['C:/a', 'C:/b'] } })
    expect(sent()).toHaveLength(3)
  })

  it('/clear: báo id phiên mới một lần, đo lại context sau khi xong', async () => {
    const ids: string[] = []
    const { s, writes } = session({ onSessionId: (id) => ids.push(id) })
    s.start([], 'cu', true)
    line(s, { type: 'system', subtype: 'init', session_id: 'cu' })
    s.send('/clear')
    expect(s.model.items.map((i) => i.kind)).toEqual(['user'])
    s.send('việc sau')
    line(s, { type: 'conversation_reset', new_conversation_id: 'khac', session_id: 'cu' })
    // Xoá trắng như CLI; tin gửi sau /clear vẫn còn.
    expect(s.model.items.map((i) => (i.kind === 'user' ? i.text : i.kind))).toEqual(['notice', 'việc sau'])
    line(s, { type: 'system', subtype: 'init', session_id: 'moi' })
    line(s, { type: 'result', subtype: 'success', result: '', local_command: 'clear', num_turns: 0 })
    expect(ids).toEqual(['moi'])
    expect(s.model.state.phase).toBe('idle')
    reply(s, writes, 'get_context_usage', { totalTokens: 1234 })
    await new Promise((r) => setTimeout(r, 0))
    expect(s.model.state.contextUsed).toBe(1234)
  })

  it('gửi tài liệu: khối document trước chữ, mục user có tên file', () => {
    const { s, writes } = session()
    s.start([], 'sid', true)
    s.send('đọc đi', { docs: [{ name: 'a.pdf', mediaType: 'application/pdf', data: 'QUJD' }], images: [{ mediaType: 'image/png', data: 'eA==' }] })
    const content = (writes.at(-1)!.message as { content: Array<{ type: string }> }).content
    expect(content.map((c) => c.type)).toEqual(['document', 'image', 'text'])
    expect(content[0]).toMatchObject({ source: { type: 'base64', media_type: 'application/pdf', data: 'QUJD' } })
    expect(s.model.items.at(-1)).toMatchObject({ kind: 'user', docs: ['a.pdf'], images: 1, imageData: [{ mediaType: 'image/png', data: 'eA==' }] })
  })
})

describe('ChatSession: từ khoá ultracode', () => {
  it('chỉ tin người dùng gõ được đánh dấu là của người (tin app, agent khác, side chat thì không)', () => {
    const { s, writes } = session()
    s.start([], 'sid', true)
    writes.length = 0
    s.send('ultracode x', { origin: 'user' })
    s.send('ultracode x', { origin: 'agent', from: 'QA' })
    s.send('ultracode x', { origin: 'app' })
    s.send('ultracode x', { origin: 'user', noKeywords: true })
    s.send('ultracode x')
    expect(writes.filter((w) => w.type === 'user').map((w) => w.origin)).toEqual([{ kind: 'human' }, undefined, undefined, undefined, undefined])
  })
})
