import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { WebContents } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatItem } from '@shared/chat'
import { DEFAULT_SETTINGS, type Agent, type AgentStatus, type Settings, type Workspace } from '@shared/types'
import { AgentService, agyLogOf } from './agents'
import { agyHookPayload, type AgyHookEvent } from './antigravity'
import { Board } from './board'
import type { AgyChatOptions } from './chat/agySession'
import { SkillLibrary } from './skills'

const h = vi.hoisted(() => ({
  userData: '',
  /** Phiên chat giả gần nhất: tham số mở, tin đã gửi, lịch sử nạp. */
  chat: null as null | { opts: AgyChatOptions; sent: Array<[string, unknown]>; history: unknown[]; resumed: boolean; model: { state: { phase: string; effort?: string }; items: unknown[] }; interrupts: number },
  failChat: false,
  historyFile: undefined as string | null | undefined
}))
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => process.cwd(), getPath: () => h.userData, getPreferredSystemLanguages: () => ['en-US'], getLocale: () => 'en-US' },
  BrowserWindow: { getAllWindows: () => [] },
  shell: { trashItem: async () => {} }
}))
vi.mock('./chat/agySession', () => ({
  agyAcpUserArgs: (args: string[]) => ({ args: args.filter((a) => a !== '--mode'), dropped: args.filter((a) => a === '--mode') }),
  AgyChatSession: class {
    sent: Array<[string, unknown]> = []
    history: unknown[] = []
    resumed = false
    interrupts = 0
    alive = true
    model = { state: { phase: 'starting' }, items: [] }
    constructor(readonly opts: AgyChatOptions) {
      h.chat = this
    }
    start(history: ChatItem[], _id: string, resumed: boolean): void {
      if (h.failChat) throw new Error('acp lỗi')
      this.history = history
      this.resumed = resumed
    }
    send(text: string, o: unknown): void {
      this.sent.push([text, o])
    }
    interrupt(): void {
      this.interrupts++
    }
    snapshot(): unknown {
      return { items: [{ id: 'old', kind: 'notice', level: 'info', text: 'cũ' }], state: this.model.state }
    }
    kill(): void {
      this.alive = false
      this.opts.onExit({ code: 0, stderr: '' })
    }
  }
}))
vi.mock('./chat/agyHistory', () => ({
  loadAgyHistory: async (file: string | null) => {
    h.historyFile = file
    return [{ id: 'h1', kind: 'notice', level: 'info', text: 'từ nhật ký' }]
  }
}))

const stub = <T>(over: Record<string, unknown> = {}): T =>
  new Proxy(over, { get: (t, k) => (k in t ? t[k as string] : k === 'then' ? undefined : () => undefined) }) as T

const CONV = 'b345fd47-e53c-4363-aa7b-0baf274eacb6'
let root: string
let ws: Workspace
let settings: Settings
let status: Partial<AgentStatus>
let screen: string
let pty: { args: string[]; env: Record<string, string>; writes: string[]; exit: () => void }
const homes = async (): Promise<string[]> => fs.readdir(join(h.userData, 'antigravity-sessions')).catch(() => [])
const logFile = (id = CONV): string => join(root, 'home', '.gemini', 'antigravity-cli', 'brain', id, '.system_generated', 'logs', 'transcript_full.jsonl')

function service(board?: Board): AgentService {
  const svc = new AgentService(
    stub({
      spawn: (_o: unknown, spec: { args: string[] }, o: { env: Record<string, string>; onExit: () => void }) => {
        Object.assign(pty, { args: spec.args, env: o.env, exit: o.onExit })
        return 'pty-1'
      },
      write: (_id: string, d: string) => pty.writes.push(d),
      output: () => screen,
      lastInputAt: () => 0
    }),
    stub({ get: (id: string) => (id === ws.id ? ws : undefined), list: () => [ws] }),
    // Board rút gọn: chỉ giữ trạng thái gần nhất.
    board ?? stub({
      openTask: async () => undefined,
      dropAgentTasks: async () => {},
      statusOf: () => status,
      setActivity: (_a: Agent, activity: AgentStatus['activity'], x: { reason?: AgentStatus['reason'] } = {}) => void (status = { ...status, activity, reason: x.reason }),
      setContext: (_a: Agent, context: AgentStatus['context']) => void (status = { ...status, context }),
      interrupted: () => void (status = { ...status, activity: 'waiting', reason: 'interrupted' }),
      hook: (_a: Agent, p: { hook_event_name?: string }) =>
        void (status = { ...status, ...(p.hook_event_name === 'Stop' ? { activity: 'waiting', reason: 'turn' } : { activity: 'working', reason: undefined }) })
    }),
    stub(),
    stub({ get: () => settings, modelFor: () => ({ model: 'gemini-4-carbon', effort: 'low' }) }),
    stub(),
    stub({ onToolUse: async () => {} }),
    stub({
      exe: async () => ({ path: 'agy.exe' }),
      env: () => ({}),
      sessionEnv: () => ({ AGY_CLI_AUTO_COMPACT_OVERRIDE: '200000' }),
      launchArgs: () => ['--model', 'gemini-4-carbon', '--effort', 'low', '--add-dir', 'C:\\lib']
    }),
    stub({ get: () => undefined }),
    stub({ list: () => ({ items: [] }), get: (n: string) => (n === 'K' ? 'gia-tri-that' : undefined) }),
    stub({ fresh: async () => new Map() }),
    stub(),
    new SkillLibrary(join(h.userData, 'skills'), resolve('resources/skill-catalog'), join(h.userData, 'skill-sessions')),
    stub({ writer: stub(), compactIndex: async () => null, compact: async () => null }),
    stub()
  )
  ;(svc as unknown as { hub: unknown }).hub = stub({
    issueToken: () => ({ token: 't', env: { STAG_TOKEN: 't' } }),
    endpoints: () => ({ hookUrl: 'http://127.0.0.1:1/hook', mcpUrl: 'http://127.0.0.1:1/mcp' })
  })
  return svc
}
const owner = stub<WebContents>({ isDestroyed: () => false })
const open = (svc: AgentService, agentId: string, o: Record<string, unknown> = {}) => svc.start(owner, { agentId, resume: false, cols: 80, rows: 24, ...o })
const make = async (cell?: 'chat', board?: Board): Promise<{ svc: AgentService; a: Agent }> => {
  const svc = service(board)
  await svc.load()
  return { svc, a: await svc.create({ workspaceId: ws.id, kind: 'antigravity', name: 'Agy', role: '', permissionMode: 'acceptEdits', cell }) }
}
/** Phiên chat đổi phase như ChatSessionBase báo. */
const phase = (p: 'idle' | 'busy' | 'waiting'): void => {
  h.chat!.model.state.phase = p
  h.chat!.opts.onPhase!(p)
}

/** Hook như agy gửi tới hub; hội thoại khác 'main' là agent con. */
const hooks = (svc: AgentService, agentId: string) => (ev: AgyHookEvent, conversationId: string, more: object = {}) =>
  svc.onHook(agentId, agyHookPayload(ev, { conversationId, rootConversationId: 'main', transcriptPath: `C:\\x\\.gemini\\antigravity-cli\\brain\\${conversationId}\\.system_generated\\logs\\transcript_full.jsonl`, ...more }))

beforeEach(async () => {
  root = await fs.mkdtemp(join(tmpdir(), 'stag-agy-agents-'))
  h.userData = join(root, 'userData')
  // `.gemini` "thật" của test nằm trong thư mục tạm, không đụng tới của người dùng.
  await fs.mkdir(join(root, 'home'), { recursive: true })
  vi.stubEnv('USERPROFILE', join(root, 'home'))
  await fs.mkdir(h.userData, { recursive: true })
  ws = { id: 'w1', name: 'shop', path: join(root, 'shop'), vaultPath: join(root, 'shop', 'mem'), createdAt: '' }
  await fs.mkdir(ws.vaultPath, { recursive: true })
  settings = structuredClone(DEFAULT_SETTINGS)
  settings.app.adapters.antigravity.extraArgs = '--mode --add-dir C:/lib'
  status = {}
  screen = ''
  Object.assign(h, { chat: null, failChat: false, historyFile: undefined })
  pty = { args: [], env: {}, writes: [], exit: () => {} }
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await new Promise((r) => setTimeout(r, 40))
  // Windows còn giữ file vừa ghi một lát: thử lại thay vì báo hỏng.
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
})

describe('ô chat Antigravity', () => {
  it('phiên mới: tham số acp, model / quyền qua giao thức, home riêng, lời mở kèm ảnh; đóng thì dọn home', async () => {
    const { svc, a } = await make('chat')
    expect(a.cell).toBe('chat')
    const images = [{ mediaType: 'image/png', data: 'AA' }]
    const docs = [{ name: 'a.pdf', mediaType: 'application/pdf', data: 'AA' }]
    const run = await open(svc, a.id, { task: 'Sửa giỏ hàng', images, docs })
    expect(run.mode).toBe('chat')
    const o = h.chat!.opts
    expect(o).toMatchObject({ command: 'agy.exe', args: ['--add-dir', 'C:/lib'], cwd: ws.path, permissionMode: 'acceptEdits', model: 'gemini-4-carbon', effort: 'low', resumeId: undefined, initialState: { permissionMode: 'acceptEdits', effort: 'low' } })
    const [home] = await homes()
    expect(o.env).toMatchObject({ USERPROFILE: join(h.userData, 'antigravity-sessions', home), STAG_TOKEN: 't', STAG_AGENT_ID: a.id, AGY_CLI_AUTO_COMPACT_OVERRIDE: '200000' })
    expect(await fs.readFile(join(o.env.USERPROFILE!, '.gemini', 'GEMINI.md'), 'utf8')).toContain('Agy')
    expect(h.chat!.sent).toEqual([['Sửa giỏ hàng', expect.objectContaining({ origin: 'user', images, docs })]])
    svc.stop(a.id)
    await vi.waitFor(async () => expect(await homes()).toEqual([]))
    // Hội thoại cũ còn trong ô khi mở phiên mới.
    await open(svc, a.id)
    expect(h.chat!.history).toEqual([expect.objectContaining({ id: 'old' })])
    svc.stop(a.id)
  })

  it('tiếp tục phiên: id + lịch sử từ nhật ký agy, không gửi lời mở; ô đang đóng cũng đọc được', async () => {
    const { svc, a } = await make('chat')
    await open(svc, a.id)
    h.chat!.opts.onSessionId!(CONV)
    await vi.waitFor(async () => expect(JSON.parse(await fs.readFile(join(h.userData, 'agents.json'), 'utf8')).agents[0].lastSessionId).toBe(CONV))
    svc.stop(a.id)
    await open(svc, a.id, { resume: true })
    expect(h.chat).toMatchObject({ opts: { resumeId: CONV }, resumed: true, sent: [], history: [{ id: 'h1' }] })
    expect(h.historyFile).toBe(logFile())
    svc.stop(a.id)

    const again = service()
    await again.load()
    expect(await again.chatSnapshot(a.id)).toMatchObject({ items: [{ id: 'h1' }], state: { phase: 'off', sessionId: CONV } })
  })

  it('mở lỗi: dọn home của phiên', async () => {
    const { svc, a } = await make('chat')
    h.failChat = true
    await expect(open(svc, a.id)).rejects.toThrow('acp lỗi')
    await vi.waitFor(async () => expect(await homes()).toEqual([]))
    expect(svc.isRunning(a.id)).toBe(false)
  })

  it('lượt bị huỷ không có hook Stop: hết "đang làm", hook tool tới muộn không kéo lại', async () => {
    const { svc, a } = await make('chat')
    await open(svc, a.id)
    phase('busy')
    await svc.onHook(a.id, { hook_event_name: 'UserPromptSubmit', session_id: CONV })
    expect(status.activity).toBe('working')
    svc.chatInterrupt(a.id)
    phase('idle')
    expect(status).toMatchObject({ activity: 'waiting', reason: 'interrupted' })
    await svc.onHook(a.id, { hook_event_name: 'PostToolUse', session_id: CONV, tool_name: 'Bash' })
    expect(status.activity).toBe('waiting')
    // App ngắt (nút Dừng chế độ Soi) hoặc lỗi: rảnh, hàng chờ tin gõ tiếp được.
    phase('busy')
    await svc.onHook(a.id, { hook_event_name: 'UserPromptSubmit', session_id: CONV })
    expect(svc.interruptTurn(a.id)).toBe(true)
    phase('idle')
    expect(status).toMatchObject({ activity: 'waiting', reason: 'turn' })
    svc.stop(a.id)
  })

  it('bấm Dừng khi app đang hỏi khoá phạm vi: đóng câu hỏi, ghi là bạn đã ngắt', async () => {
    const board = new Board(() => {})
    const { svc, a } = await make('chat', board)
    await open(svc, a.id)
    phase('busy')
    await svc.onHook(a.id, { hook_event_name: 'UserPromptSubmit', session_id: CONV })
    const q = { file: 'a.ts', holder: { agentName: 'B', title: 'v', entry: 'a.ts' } }
    const answer = board.askScope(ws, a, q)
    expect(board.statusOf(a.id)).toMatchObject({ activity: 'waiting', reason: 'permission' })
    svc.chatInterrupt(a.id)
    phase('idle')
    expect(await answer).toBe(false)
    expect(board.statusOf(a.id)).toMatchObject({ activity: 'waiting', reason: 'interrupted' })
    expect((await board.snapshot(ws)).scopeAsks).toEqual([])
    // Thẻ xin quyền thường, agy trả lời huỷ trước lần báo phase kế tiếp: cũng là bị ngắt. App tự ngắt thì rảnh.
    phase('waiting')
    svc.chatInterrupt(a.id)
    phase('idle')
    expect(board.statusOf(a.id)?.reason).toBe('interrupted')
    phase('waiting')
    svc.interruptTurn(a.id)
    phase('idle')
    expect(board.statusOf(a.id)?.reason).toBe('turn')
    svc.stop(a.id)
  })

  it('bấm Dừng khi còn tin xếp hàng: lượt sau xong êm thì không ghi là bị ngắt', async () => {
    const { svc, a } = await make('chat')
    await open(svc, a.id)
    phase('busy')
    status = { activity: 'working' }
    svc.chatInterrupt(a.id)
    h.chat!.model.items.push({ kind: 'turn', outcome: 'interrupted' }, { kind: 'turn', outcome: 'success' })
    phase('idle')
    expect(status).toMatchObject({ activity: 'waiting', reason: 'turn' })
    svc.stop(a.id)
  })

  it('vừa nén: bỏ số context cũ, nhận số mới', async () => {
    const { svc, a } = await make('chat')
    await open(svc, a.id)
    h.chat!.opts.onContext!(900_000, 1_048_576)
    expect(status.context?.used).toBe(900_000)
    h.chat!.opts.onContext!(undefined, 1_048_576)
    expect(status.context).toBeUndefined()
    h.chat!.opts.onContext!(20_000, 1_048_576)
    expect(status.context).toMatchObject({ used: 20_000, size: 1_048_576 })
    svc.stop(a.id)
  })

  it('agent con: Stop giữa chừng không báo hết lượt, hook tới khi đã rảnh thì bỏ', async () => {
    const board = new Board(() => {})
    const { svc, a } = await make('chat', board)
    await open(svc, a.id)
    phase('busy')
    const hook = hooks(svc, a.id)
    await hook('PreInvocation', 'main')
    await hook('SessionStart', 'sub')
    await hook('Stop', 'main', { fullyIdle: false })
    expect(board.statusOf(a.id)?.activity).toBe('working')
    phase('waiting')
    await hook('PreInvocation', 'sub')
    expect(board.statusOf(a.id)?.reason).toBe('permission')
    phase('busy')
    phase('idle')
    await hook('PreInvocation', 'sub')
    expect(board.statusOf(a.id)).toMatchObject({ activity: 'waiting', reason: 'turn' })
    svc.stop(a.id)
  })

  it('đổi sang model không có mức suy nghĩ: bỏ mức đã lưu của agent', async () => {
    const { svc, a } = await make('chat')
    await open(svc, a.id)
    settings.agents[a.id] = { models: { antigravity: { model: 'gemini-4-neon', effort: 'high' } } } as never
    const saved: unknown[] = []
    const store = (svc as unknown as { settings: Record<string, unknown> }).settings
    store.setOverrides = async (_l: string, _i: string, p: unknown) => void saved.push(p)
    h.chat!.model.state.effort = 'high'
    ;(h.chat as unknown as { control: unknown }).control = async () => void (h.chat!.model.state.effort = '')
    await svc.chatControl(a.id, { type: 'model', model: 'gemini-pro-orchestrator' })
    expect(saved).toEqual([{ models: { antigravity: { model: 'gemini-pro-orchestrator' } } }])
    svc.stop(a.id)
  })

  it('tin agent khác: chờ lúc bận, gửi khi rảnh', async () => {
    const { svc, a } = await make('chat')
    await open(svc, a.id, { task: 'x' })
    phase('busy')
    status = { activity: 'working', since: new Date(0).toISOString() }
    svc.tellApp(a.id, 'tin')
    expect(h.chat!.sent).toHaveLength(1)
    phase('idle')
    ;(svc as unknown as { deliverMail: () => void }).deliverMail()
    expect(h.chat!.sent[1]).toEqual(['tin', expect.objectContaining({ origin: 'app' })])
    svc.stop(a.id)
  })

  it('đổi CLI ↔ chat được khi đã dừng', async () => {
    const { svc, a } = await make()
    expect(a.cell).toBeUndefined()
    expect((await svc.setCell(a.id, 'chat')).cell).toBe('chat')
    await open(svc, a.id)
    await expect(svc.setCell(a.id, 'cli')).rejects.toThrow()
    svc.stop(a.id)
  })
})

describe('mức của tool connector', () => {
  it('chat: đọc cài đặt mỗi lần; hook chặn tool bị cấm ở cả hai loại ô', async () => {
    settings.app.connectors.items = [{ id: 'shop', label: 'Shop', enabled: true, transport: 'http', url: 'http://127.0.0.1:1', headers: {}, env: {}, bearerSecret: 'K', approval: 'ask', toolPolicy: { read: 'allow', wipe: 'block' } } as never]
    const { svc, a } = await make('chat')
    await open(svc, a.id)
    // agy không thay biến trong mcp_config.json: bí mật phải là giá trị thật.
    const mcp = JSON.parse(await fs.readFile(join(h.chat!.opts.env.USERPROFILE!, '.gemini', 'config', 'mcp_config.json'), 'utf8'))
    expect(mcp.mcpServers.shop.headers.Authorization).toBe('Bearer gia-tri-that')
    const p = h.chat!.opts.toolPolicy!
    expect(['read', 'other', 'wipe'].map((x) => p('shop', x))).toEqual(['allow', 'ask', 'deny'])
    expect(p('mine', 'read')).toBeUndefined()
    // Model không thấy tool bị chặn; hook là lớp thứ hai.
    expect(mcp.mcpServers.shop.disabledTools).toEqual(['wipe'])
    const pre = (tool: string) => svc.onHook(a.id, agyHookPayload('PreToolUse', { conversationId: CONV, toolCall: { name: 'call_mcp_tool', args: { ServerName: 'shop', ToolName: tool, Arguments: {} } } }))
    expect(await pre('wipe')).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny' } })
    expect(await pre('read')).toBeUndefined()
    settings.app.connectors.items[0].toolPolicy.wipe = 'allow'
    expect(p('shop', 'wipe')).toBe('allow')
    svc.stop(a.id)
  })

  it('id có "__": không nhầm máy chủ; ô CLI nhận quyền "Tự cho phép" qua --settings', async () => {
    const http = { enabled: true, transport: 'http', url: 'http://127.0.0.1:1', headers: {}, env: {} }
    settings.app.connectors.items = [
      { ...http, id: 'my', label: 'My', approval: 'allow', toolPolicy: { del: 'ask' } },
      { ...http, id: 'my__shop', label: 'Shop', approval: 'allow', toolPolicy: { wipe: 'block' } }
    ] as never
    const { svc, a } = await make()
    await open(svc, a.id)
    const session = JSON.parse(await fs.readFile(join(pty.env.USERPROFILE, 'stag-settings.json'), 'utf8'))
    expect(session.permissions).toEqual({ allow: ['mcp(stag/*)', 'mcp(my/*)', 'mcp(my__shop/*)'], ask: ['mcp(my/del)'] })
    const pre = (ServerName: string, ToolName: string) => svc.onHook(a.id, agyHookPayload('PreToolUse', { conversationId: CONV, toolCall: { name: 'call_mcp_tool', args: { ServerName, ToolName, Arguments: {} } } }))
    expect(await pre('my__shop', 'wipe')).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny' } })
    expect(await pre('my', 'shop__wipe')).toBeUndefined()
    pty.exit()
  })
})

describe('ô CLI Antigravity', () => {
  const row = (o: Record<string, unknown>): string => `${JSON.stringify({ source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-27T20:03:32Z', model: 'gemini-4-neon-high', input_tokens: 2913, cache_read_tokens: 10233, output_tokens: 377, ...o })}\n`
  const told = (sess: string): string => join(h.userData, 'antigravity-sessions', sess, '.gemini', 'antigravity-cli', 'brain', CONV, '.system_generated', 'logs', 'transcript_full.jsonl')

  it('theo nhật ký từ hook đầu tiên: % context, Esc; agent_log và xuất hội thoại', async () => {
    const { svc, a } = await make()
    await open(svc, a.id, { task: 'Làm đi' })
    expect(pty.args).toEqual(expect.arrayContaining(['--mode', 'accept-edits', '--model', '-i']))
    const [sess] = await homes()
    await svc.onHook(a.id, { hook_event_name: 'UserPromptSubmit', session_id: CONV, transcript_path: told(sess) })
    const watcher = (svc as unknown as { running: Map<string, { transcript: { path: string; poll: () => Promise<unknown> } }> }).running.get(a.id)!.transcript
    // Chỗ thật, không phải đường qua home của phiên.
    await vi.waitFor(() => expect(watcher.path).toBe(logFile()))
    await fs.mkdir(join(logFile(), '..'), { recursive: true })
    await fs.writeFile(logFile(), JSON.stringify({ source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', content: '<USER_REQUEST>\nLàm đi\n</USER_REQUEST>' }) + '\n' + row({ status: 'CANCELED', content: 'Đang' }))
    await watcher.poll()
    await vi.waitFor(() => expect(status).toMatchObject({ activity: 'waiting', reason: 'interrupted', context: { used: 13523, size: 1048576 } }))
    pty.exit()
    expect((await svc.exportChat(a.id)).text).toMatch(/Làm đi\n\n## Agy\n\nĐang\n$/)
    const log = await (svc as unknown as { apiLog: (w: Workspace, i: unknown) => Promise<string> }).apiLog(ws, { name: 'Agy' })
    expect(log).toContain('USER] Làm đi')
    expect(log).toContain('AGENT] Đang')
  })

  it('agent con: giữ hội thoại chính, giữ "đang làm" tới khi agy xong hẳn (thứ tự hook thật của 1.6.4)', async () => {
    const board = new Board(() => {})
    const { svc, a } = await make(undefined, board)
    await open(svc, a.id, { task: 'x' })
    const now = (): string => [board.statusOf(a.id)?.activity, board.statusOf(a.id)?.reason].filter(Boolean).join('/')
    const saved = (): string | undefined => svc.pluginView()[0].agent.lastSessionId
    const watcher = (svc as unknown as { running: Map<string, { transcript: { path: string } }> }).running.get(a.id)!.transcript
    const hook = hooks(svc, a.id)
    const step = { stepIdx: 2, toolCall: { name: 'read_file', args: { Path: 'C:\\proj\\note.txt' } } }
    await hook('SessionStart', 'main')
    await hook('PreInvocation', 'main')
    await hook('SessionStart', 'sub')
    await hook('PreInvocation', 'sub')
    await hook('PreToolUse', 'sub', step)
    await hook('PostToolUse', 'sub', step)
    await hook('Stop', 'main', { fullyIdle: false, terminationReason: 'NO_TOOL_CALL' })
    expect(now()).toBe('working')
    await hook('PreInvocation', 'sub')
    await hook('PreInvocation', 'main')
    await hook('Stop', 'sub', { fullyIdle: true })
    expect(now()).toBe('working')
    expect(saved()).toBe('main')
    await vi.waitFor(() => expect(watcher.path).toBe(logFile('main')))
    await hook('Stop', 'main', { fullyIdle: true })
    expect(now()).toBe('waiting/turn')
    // Chỉ còn lệnh nền sau một lượt đã xong: vẫn là hết lượt.
    await hook('PreInvocation', 'main')
    await hook('Stop', 'main', { fullyIdle: false })
    expect(now()).toBe('waiting/turn')
    pty.exit()
  })

  it('agent con xong mà hội thoại chính không chạy tiếp: hết lượt; đã bấm Esc thì agent con không kéo lại', async () => {
    const board = new Board(() => {})
    const { svc, a } = await make(undefined, board)
    await open(svc, a.id, { task: 'x' })
    const hook = hooks(svc, a.id)
    await hook('PreInvocation', 'main')
    await hook('PreInvocation', 'sub')
    await hook('Stop', 'main', { fullyIdle: false })
    vi.useFakeTimers()
    try {
      await hook('Stop', 'sub')
      expect(board.statusOf(a.id)?.activity).toBe('working')
      vi.advanceTimersByTime(3000)
      expect(board.statusOf(a.id)).toMatchObject({ activity: 'waiting', reason: 'turn' })
    } finally {
      vi.useRealTimers()
    }
    await hook('PreInvocation', 'main')
    await hook('Stop', 'main', { terminationReason: 'USER_CANCELED' })
    await hook('PreInvocation', 'sub')
    expect(board.statusOf(a.id)).toMatchObject({ activity: 'waiting', reason: 'interrupted' })
    pty.exit()
  })

  it('tiếp tục phiên: có ngay số context của nhật ký cũ', async () => {
    const { svc, a } = await make()
    a.lastSessionId = CONV
    await fs.mkdir(join(logFile(), '..'), { recursive: true })
    await fs.writeFile(logFile(), row({}))
    await open(svc, a.id, { resume: true })
    expect(pty.args.slice(0, 2)).toEqual(['--conversation', CONV])
    await vi.waitFor(() => expect(status.context?.used).toBe(13523))
    pty.exit()
  })

  it('app ngắt lượt trước chữ đầu tiên: nhận ra trên màn hình rồi coi là rảnh', async () => {
    const { svc, a } = await make()
    await open(svc, a.id, { task: 'x' })
    const check = (): void => (svc as unknown as { checkAgyScreens: () => void }).checkAgyScreens()
    status = { activity: 'working' }
    screen = '⣾ Generating...\r\nesc to cancel'
    check()
    expect(status.activity).toBe('working')
    expect(svc.interruptTurn(a.id)).toBe(true)
    expect(pty.writes).toEqual(['\x1b'])
    screen += '\r\n  ⎿  Interrupted · What should Antigravity CLI do instead?\r\n? for shortcuts'
    check()
    expect(status).toMatchObject({ activity: 'waiting', reason: 'idle' })
    pty.exit()
  })

  it('agyLogOf: agy đổi chỗ để nhật ký thì theo đường dẫn nó báo', () => {
    expect(agyLogOf({ session_id: CONV, transcript_path: told('s') })).toBe(logFile())
    expect(agyLogOf({ session_id: CONV })).toBe(logFile())
    const moved = `C:\\x\\.gemini\\logs\\${CONV}.jsonl`
    expect(agyLogOf({ session_id: CONV, transcript_path: moved })).toBe(moved)
    expect(agyLogOf({})).toBeUndefined()
  })
})
