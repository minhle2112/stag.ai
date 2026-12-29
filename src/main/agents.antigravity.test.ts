import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { WebContents } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatItem } from '@shared/chat'
import { DEFAULT_SETTINGS, type Agent, type AgentStatus, type Settings, type Workspace } from '@shared/types'
import { AgentService } from './agents'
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
const homes = async (): Promise<string[]> => fs.readdir(join(h.userData, 'antigravity-sessions')).catch(() => [])
const logFile = (id = CONV): string => join(root, 'home', '.gemini', 'antigravity-cli', 'brain', id, '.system_generated', 'logs', 'transcript_full.jsonl')

function service(board?: Board): AgentService {
  const svc = new AgentService(
    stub(),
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
const make = async (board?: Board): Promise<{ svc: AgentService; a: Agent }> => {
  const svc = service(board)
  await svc.load()
  return { svc, a: await svc.create({ workspaceId: ws.id, kind: 'antigravity', name: 'Agy', role: '', permissionMode: 'acceptEdits' }) }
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
  Object.assign(h, { chat: null, failChat: false, historyFile: undefined })
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await new Promise((r) => setTimeout(r, 40))
  // Windows còn giữ file vừa ghi một lát: thử lại thay vì báo hỏng.
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
})

describe('ô chat Antigravity', () => {
  it('phiên mới: tham số acp, model / quyền qua giao thức, home riêng, lời mở kèm ảnh; đóng thì dọn home', async () => {
    const { svc, a } = await make()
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
    // Phiên mới cho một việc: hội thoại cũ còn trong ô.
    await open(svc, a.id, { task: 'Việc khác' })
    expect(h.chat!.history).toEqual([expect.objectContaining({ id: 'old' })])
    svc.stop(a.id)
  })

  it('tiếp tục phiên: id + lịch sử từ nhật ký agy, không gửi lời mở; ô đang đóng cũng đọc được', async () => {
    const { svc, a } = await make()
    await open(svc, a.id)
    h.chat!.opts.onSessionId!(CONV)
    await vi.waitFor(async () => expect(JSON.parse(await fs.readFile(join(h.userData, 'agents.json'), 'utf8')).agents[0].lastSessionId).toBe(CONV))
    svc.stop(a.id)
    await fs.mkdir(join(logFile(), '..'), { recursive: true })
    await fs.writeFile(logFile(), '{}\n')
    await open(svc, a.id, { resume: true })
    expect(h.chat).toMatchObject({ opts: { resumeId: CONV }, resumed: true, sent: [], history: [{ id: 'h1' }] })
    expect(h.historyFile).toBe(logFile())
    svc.stop(a.id)

    const again = service()
    await again.load()
    expect(await again.chatSnapshot(a.id)).toMatchObject({ items: [{ id: 'h1' }], state: { phase: 'off', sessionId: CONV } })
  })

  it('mở lỗi: dọn home của phiên', async () => {
    const { svc, a } = await make()
    h.failChat = true
    await expect(open(svc, a.id)).rejects.toThrow('acp lỗi')
    await vi.waitFor(async () => expect(await homes()).toEqual([]))
    expect(svc.isRunning(a.id)).toBe(false)
  })

  it('lượt bị huỷ không có hook Stop: hết "đang làm", hook tool tới muộn không kéo lại', async () => {
    const { svc, a } = await make()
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
    const { svc, a } = await make(board)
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
    const { svc, a } = await make()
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
    const { svc, a } = await make()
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
    const { svc, a } = await make(board)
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
    const { svc, a } = await make()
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
    const { svc, a } = await make()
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

  it('/new: đóng phiên, quên hội thoại; lần mở sau là phiên mới trống, không tự chào', async () => {
    const { svc, a } = await make()
    await open(svc, a.id, { task: 'x' })
    h.chat!.opts.onSessionId!(CONV)
    await fs.mkdir(join(logFile(), '..'), { recursive: true })
    await fs.writeFile(logFile(), '{}\n')
    await svc.newSession(a.id)
    expect(svc.isRunning(a.id)).toBe(false)
    expect(await svc.chatSnapshot(a.id)).toEqual({ items: [], state: { phase: 'off' } })
    await open(svc, a.id, { resume: true })
    expect(h.chat).toMatchObject({ opts: { resumeId: undefined }, resumed: false, sent: [], history: [] })
    expect(status).toMatchObject({ activity: 'waiting', reason: 'turn' })
    svc.stop(a.id)
  })

  it('gõ vào ô chưa chạy: tin chờ phiên lên rồi mới gửi; mở lỗi thì tin cũng báo lỗi', async () => {
    const { svc, a } = await make()
    const up = open(svc, a.id, { resume: true })
    await svc.chatSend({ agentId: a.id, text: ' chào ' }, owner)
    await up
    expect(h.chat!.sent).toEqual([['chào', expect.objectContaining({ origin: 'user' })]])
    svc.stop(a.id)
    h.failChat = true
    const bad = open(svc, a.id, { resume: true })
    await expect(Promise.resolve(svc.chatSend({ agentId: a.id, text: 'nữa' }, owner))).rejects.toThrow('acp lỗi')
    await expect(bad).rejects.toThrow('acp lỗi')
  })

  it('có hội thoại cũ mà agent khác giao việc: mở phiên mới cho việc đó', async () => {
    const { svc, a } = await make()
    a.lastSessionId = CONV
    await fs.mkdir(join(logFile(), '..'), { recursive: true })
    await fs.writeFile(logFile(), '{}\n')
    await (svc as unknown as { setFirstTask: (id: string, t: unknown) => Promise<void> }).setFirstTask(a.id, { from: 'Lead', task: 'Bàn giao', created: false })
    await open(svc, a.id, { resume: true })
    expect(h.chat).toMatchObject({ opts: { resumeId: undefined }, resumed: false })
    expect(h.chat!.sent).toHaveLength(1)
    svc.stop(a.id)
  })

  it('agent_log và xuất hội thoại đọc nhật ký của agy', async () => {
    const { svc, a } = await make()
    a.lastSessionId = CONV
    await fs.mkdir(join(logFile(), '..'), { recursive: true })
    const row = { source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-27T20:03:32Z', model: 'gemini-4-neon-high', content: 'Đang' }
    await fs.writeFile(logFile(), `${JSON.stringify({ source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', content: '<USER_REQUEST>\nLàm đi\n</USER_REQUEST>' })}\n${JSON.stringify(row)}\n`)
    expect((await svc.exportChat(a.id)).text).toMatch(/Làm đi\n\n## Agy\n\nĐang\n$/)
    const log = await (svc as unknown as { apiLog: (w: Workspace, i: unknown) => Promise<string> }).apiLog(ws, { name: 'Agy' })
    expect(log).toContain('USER] Làm đi')
    expect(log).toContain('AGENT] Đang')
  })
})

describe('mức của tool connector', () => {
  it('chat: đọc cài đặt mỗi lần; hook chặn tool bị cấm', async () => {
    settings.app.connectors.items = [{ id: 'shop', label: 'Shop', enabled: true, transport: 'http', url: 'http://127.0.0.1:1', headers: {}, env: {}, bearerSecret: 'K', approval: 'ask', toolPolicy: { read: 'allow', wipe: 'block' } } as never]
    const { svc, a } = await make()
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

  it('id có "__": không nhầm máy chủ', async () => {
    const http = { enabled: true, transport: 'http', url: 'http://127.0.0.1:1', headers: {}, env: {} }
    settings.app.connectors.items = [
      { ...http, id: 'my', label: 'My', approval: 'allow', toolPolicy: { del: 'ask' } },
      { ...http, id: 'my__shop', label: 'Shop', approval: 'allow', toolPolicy: { wipe: 'block' } }
    ] as never
    const { svc, a } = await make()
    await open(svc, a.id)
    const pre = (ServerName: string, ToolName: string) => svc.onHook(a.id, agyHookPayload('PreToolUse', { conversationId: CONV, toolCall: { name: 'call_mcp_tool', args: { ServerName, ToolName, Arguments: {} } } }))
    expect(await pre('my__shop', 'wipe')).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny' } })
    expect(await pre('my', 'shop__wipe')).toBeUndefined()
    svc.stop(a.id)
  })
})
