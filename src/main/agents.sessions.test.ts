import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import { DEFAULT_SETTINGS, type Agent, type Settings, type Workspace } from '@shared/types'
import { AgentService } from './agents'
import { sleepCap } from './idleSleep'
import { SkillLibrary } from './skills'

/** RAM giả (32 GB, còn trống nhiều) để số phiên tối đa không tuỳ máy chạy test. */
vi.mock('node:os', async (orig) => ({ ...(await orig<object>()), totalmem: () => 32 * 1024 ** 3, freemem: () => 16 * 1024 ** 3 }))
const CAP = sleepCap(32 * 1024 ** 3)

const paths = vi.hoisted(() => ({ userData: '' }))
vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getAppPath: () => process.cwd(),
    getPath: () => paths.userData,
    getPreferredSystemLanguages: () => ['en-US'],
    getLocale: () => 'en-US'
  },
  BrowserWindow: { getAllWindows: () => [] },
  shell: { trashItem: async () => {} }
}))

/** Phiên chat giả (Claude, Codex) gần nhất: tham số mở, tin đã gửi, lịch sử nạp. */
interface FakeChat {
  opts: { args: string[]; thread?: { developerInstructions: string }; resumeId?: string; onExit: (e: unknown) => void }
  sent: Array<[string, { origin: string }]>
  resumed: boolean
}
const chat = vi.hoisted(() => ({ last: null as unknown, fail: false }))
const fakeChat = vi.hoisted(
  () => () =>
    class {
      sent: unknown[] = []
      resumed = false
      alive = true
      model = { state: { phase: 'idle' }, items: [] }
      constructor(readonly opts: { onExit: (e: unknown) => void }) {
        chat.last = this
      }
      start(_h: unknown, _id: string, resumed: boolean): void {
        if (chat.fail) throw new Error('spawn lỗi')
        this.resumed = resumed
      }
      send(...a: unknown[]): void {
        this.sent.push(a)
      }
      async mcpStatus(): Promise<unknown> {
        return null
      }
      snapshot(): unknown {
        return { items: [], state: this.model.state }
      }
      kill(): void {
        this.opts.onExit({ code: 0, stderr: '' })
      }
    }
)
vi.mock('./chat/session', async (orig) => ({ ...(await orig<object>()), ChatSession: fakeChat() }))
vi.mock('./chat/codexSession', async (orig) => ({ ...(await orig<object>()), CodexChatSession: fakeChat() }))
const last = (): FakeChat => chat.last as FakeChat
/** Luật phiên đã đưa vào CLI. */
const rulesOf = (c: FakeChat): string => c.opts.thread?.developerInstructions ?? c.opts.args.join(' ')
const exit = (): void => last().opts.onExit({ code: 0, stderr: '' })

/** Đối tượng giả: hàm nào không khai thì là hàm rỗng trả undefined. */
const stub = <T>(over: Record<string, unknown> = {}): T =>
  new Proxy(over, { get: (t, k) => (k in t ? t[k as string] : k === 'then' ? undefined : () => undefined) }) as T

let root: string
let ws: Workspace
let skills: SkillLibrary
/** pty giả: `fail` = spawn ném lỗi (CLI không chạy được); onExit của lần spawn gần nhất. */
/** Adapter ngoài giả (kind 'external'). */
let external: Record<string, unknown> | undefined
let openTask: unknown
let pty: { fail: boolean; onExit: (() => void) | null; args: string[] }

const agentsFile = (): string => join(paths.userData, 'agents.json')
const readStore = async (): Promise<{ agents: Agent[]; firstTasks?: Record<string, unknown>; openSessions?: unknown[] }> =>
  JSON.parse(await fs.readFile(agentsFile(), 'utf8'))
const sessionFiles = async (): Promise<string[]> => (await fs.readdir(join(ws.path, '.sessions')).catch(() => [] as string[])).sort()

function service(): AgentService {
  const svc = new AgentService(
    stub({
      spawn: (_owner: unknown, spec: { args: string[] }, o: { onExit: () => void }) => {
        pty.args = spec.args
        if (pty.fail) throw new Error('spawn lỗi')
        pty.onExit = o.onExit
        return 'pty-1'
      }
    }),
    stub({ get: (id: string) => (id === ws.id ? ws : undefined), list: () => [ws] }),
    stub({ openTask: async () => openTask, dropAgentTasks: async () => {} }),
    stub(),
    stub({ get: () => DEFAULT_SETTINGS, modelFor: () => ({ model: '', effort: '' }) }),
    stub(),
    stub(),
    stub({ exe: async () => ({ path: 'cli-exe' }), env: () => ({ CLAUDE_CONFIG_DIR: join(root, 'claude') }), launchArgs: () => [], supportsFlag: async () => false }),
    stub({ get: () => external, exe: async () => 'ext.exe' }),
    stub(),
    stub({ fresh: async () => new Map() }),
    stub(),
    skills,
    stub({ writer: stub(), compactIndex: async () => null, compact: async () => null }),
    stub()
  )
  // Máy chủ trạng thái giả: file cấu hình riêng của phiên ghi cạnh file phiên như hub thật.
  ;(svc as unknown as { hub: unknown }).hub = stub({
    writeSessionConfigs: async (base: string) => {
      await fs.writeFile(`${base}.mcp.json`, '{}')
      return { mcpFile: `${base}.mcp.json` }
    },
    claudeArgs: () => [],
    issueToken: () => ({ token: 't', env: {} }),
    endpoints: () => ({ hookUrl: 'http://127.0.0.1:1/hook', mcpUrl: 'http://127.0.0.1:1/mcp' })
  })
  return svc
}

const owner = stub<WebContents>({ isDestroyed: () => false })

beforeEach(async () => {
  root = await fs.mkdtemp(join(tmpdir(), 'stag-agents-'))
  paths.userData = join(root, 'userData')
  await fs.mkdir(paths.userData, { recursive: true })
  ws = { id: 'w1', name: 'shop', path: join(root, 'shop'), vaultPath: join(root, 'shop', 'mem'), createdAt: '', trusted: true }
  await fs.mkdir(ws.vaultPath, { recursive: true })
  skills = new SkillLibrary(join(paths.userData, 'skills'), resolve('resources/skill-catalog'), join(paths.userData, 'skill-sessions'))
  external = undefined
  openTask = undefined
  chat.fail = false
  pty = { fail: false, onExit: null, args: [] }
})
afterEach(async () => {
  await new Promise((r) => setTimeout(r, 30))
  // Windows còn giữ file vừa ghi một lát: thử lại thay vì báo hỏng.
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
})

describe('việc đầu của agent chưa chạy (firstTasks)', () => {
  it('lưu file: thoát app trước khi mở ô vẫn còn; xoá agent / workspace thì bỏ', async () => {
    let svc = service()
    await svc.load()
    const a = await svc.create({ workspaceId: ws.id, kind: 'claude', name: 'Dev', role: 'dev', permissionMode: 'default', firstTask: 'Sửa trang chủ' })
    const b = await svc.create({ workspaceId: ws.id, kind: 'claude', name: 'QA', role: 'qa', permissionMode: 'default', firstTask: 'Thử trang chủ' })
    expect((await readStore()).firstTasks?.[a.id]).toMatchObject({ task: 'Sửa trang chủ', user: true })

    // Mở lại app: việc đầu vẫn còn.
    svc = service()
    await svc.load()
    expect(Object.keys((await readStore()).firstTasks ?? {}).sort()).toEqual([a.id, b.id].sort())

    await svc.remove(a.id, { keepNote: true })
    expect(Object.keys((await readStore()).firstTasks ?? {})).toEqual([b.id])
    await svc.removeWorkspace(ws.id)
    expect((await readStore()).firstTasks ?? {}).toEqual({})
  })

  it('mở phiên: việc đầu thành lời mở rồi bỏ khỏi file', async () => {
    const svc = service()
    await svc.load()
    const a = await svc.create({ workspaceId: ws.id, kind: 'codex', name: 'Dev', role: '', permissionMode: 'default', firstTask: 'Sửa trang chủ' })
    await svc.start(owner, { agentId: a.id, resume: false, cols: 80, rows: 24 })
    expect(last().sent).toHaveLength(1)
    expect((await readStore()).firstTasks?.[a.id]).toBeUndefined()
    exit()
  })

  it('mở app: bỏ việc đầu của agent không còn', async () => {
    await fs.writeFile(agentsFile(), JSON.stringify({ agents: [], layouts: {}, firstTasks: { ghost: { from: '', task: 'x', created: true } } }))
    await service().load()
    expect((await readStore()).firstTasks).toEqual({})
  })
})

describe('việc người dùng gõ ở ô đang dừng (StartAgentRequest.task)', () => {
  const open = (svc: AgentService, agentId: string, o: { task?: string; resume?: boolean }) => svc.start(owner, { agentId, resume: false, cols: 80, rows: 24, ...o })

  it('thành tin đầu tiên của phiên mới; bỏ qua khi tiếp tục phiên trước', async () => {
    const svc = service()
    await svc.load()
    for (const kind of ['claude', 'codex'] as const) {
      const a = await svc.create({ workspaceId: ws.id, kind, name: kind, role: '', permissionMode: 'default' })
      await open(svc, a.id, { task: '  -- sửa "giỏ hàng"\ndòng 2 ' })
      expect(last().sent).toEqual([['-- sửa "giỏ hàng"\ndòng 2', { origin: 'user' }]])
      expect(rulesOf(last())).toContain('first message in this session is already their task')
      exit()
    }
    const claude = (await readStore()).agents.find((x) => x.name === 'claude')!
    await fs.mkdir(join(root, 'claude', 'projects', 'p'), { recursive: true })
    await fs.writeFile(join(root, 'claude', 'projects', 'p', `${claude.lastSessionId}.jsonl`), '')
    await open(svc, claude.id, { task: 'việc khác', resume: true })
    expect(last()).toMatchObject({ resumed: true, sent: [] })
    exit()
  })

  it('chưa có việc: phiên đứng chờ tin đầu, không gửi gì; việc còn dở nằm trong luật phiên', async () => {
    const svc = service()
    await svc.load()
    const a = await svc.create({ workspaceId: ws.id, kind: 'claude', name: 'Dev', role: '', permissionMode: 'default' })
    openTask = { title: 'Checkout', scope: 'src/', status: 'open' }
    await open(svc, a.id, { task: ' \n ' })
    expect(last()).toMatchObject({ resumed: false, sent: [] })
    expect(rulesOf(last())).toContain('unfinished task: "Checkout"')
    exit()
  })

  it('phiên trước chưa có lượt nào (không có hội thoại trên đĩa): mở phiên mới thay vì --resume', async () => {
    const svc = service()
    await svc.load()
    const a = await svc.create({ workspaceId: ws.id, kind: 'claude', name: 'Dev', role: '', permissionMode: 'default' })
    const first = await open(svc, a.id, {})
    exit()
    await open(svc, a.id, { resume: true })
    expect(last().opts.args).not.toContain('--resume')
    expect(last().opts.args[last().opts.args.indexOf('--session-id') + 1]).not.toBe(first.sessionId)
    exit()
  })

  it('thay việc điền lúc tạo agent (giữ phạm vi); việc agent khác giao thì để dành cho phiên sau', async () => {
    const svc = service()
    await svc.load()
    const a = await svc.create({ workspaceId: ws.id, kind: 'claude', name: 'Dev', role: '', permissionMode: 'default', firstTask: 'Việc cũ', scope: 'src/cart/' })
    await open(svc, a.id, { task: 'Việc mới' })
    expect(rulesOf(last())).toContain('src/cart/')
    expect(JSON.stringify([rulesOf(last()), last().sent])).not.toContain('Việc cũ')
    expect((await readStore()).firstTasks?.[a.id]).toBeUndefined()
    exit()

    openTask = { title: 'Checkout', scope: 'src/', status: 'open' }
    const handed = { from: 'Lead', task: 'Bàn giao', created: false, handoff: true }
    await (svc as unknown as { setFirstTask: (id: string, t: unknown) => Promise<void> }).setFirstTask(a.id, handed)
    await open(svc, a.id, { task: 'Việc gấp' })
    expect(rulesOf(last())).toContain('agent "Lead" handed it over and it has not been started')
    expect((await readStore()).firstTasks?.[a.id]).toMatchObject(handed)
    exit()
  })
})

describe('việc gõ sẵn với adapter ngoài', () => {
  const manifest = { id: 'x', label: 'X', args: [], rules: null, prompt: null }
  const run = async (m: Record<string, unknown>, task: string) => {
    external = { manifest: { ...manifest, ...m }, dir: root, env: '', extraArgs: '' }
    const svc = service()
    await svc.load()
    const a = await svc.create({ workspaceId: ws.id, kind: 'external', adapterId: 'x', name: `Ext${Math.random()}`.replace(".", ""), role: '', permissionMode: 'default' })
    await svc.start(owner, { agentId: a.id, resume: false, cols: 80, rows: 24, task })
  }
  it('việc quá dài đi qua file cạnh file phiên, phiên đóng thì xoá', async () => {
    const long = 'dòng log\n'.repeat(3000).trim()
    await run({ prompt: { positional: true } }, long)
    expect(pty.args.at(-1)!.length).toBeLessThan(500)
    const file = (await sessionFiles()).find((f) => f.endsWith('.task.md'))!
    expect(pty.args.at(-1)).toContain(file)
    expect(await fs.readFile(join(ws.path, '.sessions', file), 'utf8')).toBe(long)
    pty.onExit?.()
    expect(await sessionFiles()).toEqual([])
  })
  it('có luật: việc nằm trong file luật', async () => {
    await run({ rules: { flag: '--rules' }, prompt: { positional: true } }, 'Sửa\nlỗi')
    expect(await fs.readFile(join(ws.path, '.sessions', (await sessionFiles()).find((f) => f.endsWith('.rules.md'))!), 'utf8')).toContain('Sửa\nlỗi')
    expect(pty.args.at(-1)).toBe('Start a new session.')
    pty.onExit?.()
  })
  it('chỉ có lời mở: việc đi thẳng, bỏ xuống dòng; không có cả hai: báo lỗi', async () => {
    await run({ prompt: { positional: true } }, 'Sửa\n  lỗi')
    expect(pty.args.at(-1)).toBe('Sửa lỗi')
    pty.onExit?.()
    // Service thứ nhất ghi xong agents.json rồi service thứ hai mới mở (app thật chỉ có một service).
    await vi.waitFor(async () => expect((await readStore()).openSessions ?? []).toEqual([]))
    await expect(run({}, 'Sửa lỗi')).rejects.toThrow(/X/)
  })
})

describe('file phiên trong .sessions/', () => {
  it('mở phiên lỗi: dọn file phiên và bản chép skill, không để file mồ côi', async () => {
    await skills.create('helper', 'Helps')
    const svc = service()
    await svc.load()
    const a = await svc.create({ workspaceId: ws.id, kind: 'claude', name: 'Dev', role: '', permissionMode: 'default' })
    chat.fail = true
    await expect(svc.start(owner, { agentId: a.id, resume: false, cols: 80, rows: 24 })).rejects.toThrow(/spawn lỗi/)
    // Dọn chạy nền: chờ tới khi xong, không chờ một khoảng cố định (máy bận thì không kịp).
    await vi.waitFor(async () => {
      expect(await sessionFiles()).toEqual([])
      expect(await fs.readdir(skills.sessionsRoot).catch(() => [])).toEqual([])
      expect((await readStore()).openSessions ?? []).toEqual([])
    })
  })

  it('Codex: phiên đóng thì dọn; app tắt đột ngột thì lần mở sau dọn (id phiên khác lastSessionId)', async () => {
    let svc = service()
    await svc.load()
    const a = await svc.create({ workspaceId: ws.id, kind: 'codex', name: 'Dev', role: '', permissionMode: 'default' })
    await svc.start(owner, { agentId: a.id, resume: false, cols: 80, rows: 24 })
    expect((await sessionFiles()).length).toBeGreaterThan(0)
    exit()
    expect(await sessionFiles()).toEqual([])
    await vi.waitFor(async () => expect((await readStore()).openSessions ?? []).toEqual([]))

    // Lần này app "chết" khi phiên đang chạy (không gọi onExit / shutdown), Codex đã báo thread id riêng.
    await svc.start(owner, { agentId: a.id, resume: false, cols: 80, rows: 24 })
    const store = await readStore()
    store.agents[0].lastSessionId = 'codex-thread-id'
    await fs.writeFile(agentsFile(), JSON.stringify(store))
    expect((await sessionFiles()).length).toBeGreaterThan(0)
    svc = service()
    await svc.load()
    expect(await sessionFiles()).toEqual([])
    expect((await readStore()).openSessions).toBeUndefined()
  })

  it('danh sách phiên sửa tay trỏ ra ngoài .sessions/: không xoá', async () => {
    await fs.writeFile(join(root, 'keep.md'), 'x')
    await fs.writeFile(agentsFile(), JSON.stringify({ agents: [], layouts: {}, openSessions: [{ workspaceId: ws.id, sessionId: '../../keep' }] }))
    await service().load()
    expect(await fs.readFile(join(root, 'keep.md'), 'utf8')).toBe('x')
  })
})

describe('tiếp tục đúng hội thoại mới nhất (lastSessionId)', () => {
  it('Claude: /clear đổi id → lời nhắn đầu tiên sau đó lưu id mới; mở lại app thì --resume id mới', async () => {
    let svc = service()
    await svc.load()
    const a = await svc.create({ workspaceId: ws.id, kind: 'claude', name: 'Dev', role: 'dev', permissionMode: 'default' })
    const run = await svc.start(owner, { agentId: a.id, resume: false, cols: 80, rows: 24 })
    // Hook muộn của hội thoại cũ (tool, Stop) không đổi gì; UserPromptSubmit của hội thoại mới thì có.
    await svc.onHook(a.id, { hook_event_name: 'UserPromptSubmit', session_id: run.sessionId })
    await svc.onHook(a.id, { hook_event_name: 'UserPromptSubmit', session_id: 'after-clear' })
    await svc.onHook(a.id, { hook_event_name: 'Stop', session_id: run.sessionId })
    await vi.waitFor(async () => expect((await readStore()).agents[0].lastSessionId).toBe('after-clear'))

    // App tắt đột ngột rồi mở lại.
    svc = service()
    await svc.load()
    await fs.mkdir(join(root, 'claude', 'projects', 'p'), { recursive: true })
    await fs.writeFile(join(root, 'claude', 'projects', 'p', 'after-clear.jsonl'), '')
    await svc.start(owner, { agentId: a.id, resume: true, cols: 80, rows: 24 })
    const { args } = last().opts
    expect(args[args.indexOf('--resume') + 1]).toBe('after-clear')
  })
})

describe('chatControl: lưu đúng thứ phiên đang dùng', () => {
  it('đổi model làm phiên tự đổi mức suy nghĩ: lưu cả hai; không đổi thì chỉ lưu model', async () => {
    const svc = service()
    await svc.load()
    const a = await svc.create({ workspaceId: ws.id, kind: 'codex', name: 'Dev', role: '', permissionMode: 'default' })
    const saved: unknown[] = []
    const model = { state: { phase: 'idle', effort: 'xhigh' } }
    const inner = svc as unknown as { settings: unknown; running: Map<string, unknown> }
    inner.settings = stub({ get: () => DEFAULT_SETTINGS, setOverrides: async (_l: string, _id: string, p: unknown) => void saved.push(p) })
    // gpt-b không có mức xhigh: phiên về medium (xem CodexChatSession.setModel).
    inner.running.set(a.id, { chat: { model, control: async (c: { model: string }) => void (model.state = { ...model.state, effort: c.model === 'gpt-b' ? 'medium' : model.state.effort }) } })
    await svc.chatControl(a.id, { type: 'model', model: 'gpt-b' })
    await svc.chatControl(a.id, { type: 'model', model: 'gpt-c' })
    expect(saved).toEqual([{ models: { codex: { model: 'gpt-b', effort: 'medium' } } }, { models: { codex: { model: 'gpt-c' } } }])
    inner.running.clear()
  })
})

describe('cho agent rảnh ngủ (idleSleep)', () => {
  type Inner = { sleepIdle(): void; deliverMail(): void; asleep: Map<string, unknown>; board: { status: Map<string, { since: string }> } }
  const inner = (svc: AgentService): Inner => svc as unknown as Inner
  /** Mở `n` agent, đều đã rảnh lâu; agent mở trước rảnh lâu hơn. */
  async function openMany(svc: AgentService, n: number): Promise<{ agents: Agent[]; chats: FakeChat[] }> {
    const agents: Agent[] = []
    const chats: FakeChat[] = []
    for (let i = 0; i < n; i++) {
      const a = await svc.create({ workspaceId: ws.id, kind: 'claude', name: `A${i}`, role: '', permissionMode: 'default' })
      await svc.start(owner, { agentId: a.id, resume: false, cols: 80, rows: 24 })
      await fs.mkdir(join(root, 'claude', 'projects', 'p'), { recursive: true })
      const id = (await readStore()).agents.find((x) => x.id === a.id)!.lastSessionId
      await fs.writeFile(join(root, 'claude', 'projects', 'p', `${id}.jsonl`), '')
      agents.push(a)
      chats.push(last())
    }
    return { agents, chats }
  }
  /** Bảng trạng thái thật của Board thay cho stub, mốc rảnh do test đặt. */
  function withBoard(svc: AgentService): Map<string, Record<string, unknown>> {
    const st = new Map<string, Record<string, unknown>>()
    ;(svc as unknown as { board: unknown }).board = stub({
      openTask: async () => undefined,
      statusOf: (id: string) => st.get(id),
      setActivity: (a: Agent, activity: string, extra: object = {}) => st.set(a.id, { activity, reason: 'turn', since: new Date().toISOString(), ...extra })
    })
    return st
  }
  const rest = (st: Map<string, Record<string, unknown>>, agents: Agent[]): void =>
    agents.forEach((a, i) => st.set(a.id, { activity: 'waiting', reason: 'turn', since: new Date(Date.now() - (60 - i) * 60_000).toISOString() }))

  it('quá số phiên: đóng phiên rảnh lâu nhất; có tin tới thì nối lại hội thoại rồi gửi', async () => {
    const svc = service()
    await svc.load()
    const st = withBoard(svc)
    const { agents } = await openMany(svc, CAP + 1)
    rest(st, agents)
    inner(svc).sleepIdle()
    expect(st.get(agents[0].id)).toMatchObject({ activity: 'stopped', asleep: true })
    // Đã về đúng giới hạn: không đóng thêm.
    inner(svc).sleepIdle()
    expect([...inner(svc).asleep.keys()]).toEqual([agents[0].id])

    expect(await svc.askFromPlugin(agents[0].id, 'tiếp nhé', 'x')).toBe('queued')
    await vi.waitFor(() => expect(inner(svc).asleep.size).toBe(0))
    expect(last().resumed).toBe(true)
    st.set(agents[0].id, { activity: 'waiting', reason: 'turn', since: new Date(0).toISOString() })
    inner(svc).deliverMail()
    expect(last().sent.map((x) => x[0])).toEqual(['tiếp nhé'])
  })

  it('gõ đúng lúc tiến trình đang tắt: chờ thoát hẳn, nối lại rồi gửi vào phiên mới', async () => {
    const svc = service()
    await svc.load()
    const st = withBoard(svc)
    const { agents, chats } = await openMany(svc, CAP + 1)
    rest(st, agents)
    const old = chats[0] as FakeChat & { kill: () => void }
    old.kill = () => {}
    inner(svc).sleepIdle()
    const sent = svc.chatSend({ agentId: agents[0].id, text: 'còn đó không' }, owner)
    await new Promise((r) => setTimeout(r, 120))
    expect(old.sent).toEqual([])
    old.opts.onExit({ code: 0, stderr: '' })
    await sent
    expect(old.sent).toEqual([])
    expect(last()).toMatchObject({ resumed: true })
    expect(last().sent.map((x) => x[0])).toEqual(['còn đó không'])
  })

  it('người dùng dừng hoặc xoá agent đang ngủ: không còn bị đánh thức', async () => {
    const svc = service()
    await svc.load()
    const st = withBoard(svc)
    const { agents } = await openMany(svc, CAP + 2)
    rest(st, agents)
    inner(svc).sleepIdle()
    inner(svc).sleepIdle()
    expect(inner(svc).asleep.size).toBe(2)
    svc.stop(agents[0].id)
    await svc.remove(agents[1].id)
    expect(inner(svc).asleep.size).toBe(0)
    expect(st.get(agents[0].id)).toMatchObject({ activity: 'stopped' })
    expect(st.get(agents[0].id)?.asleep).toBeFalsy()
  })
})

describe('bật / tắt MCP cho từng agent (Session info)', () => {
  type Inner = { applyMcp(): void; mcpDirty: Map<string, number>; board: unknown; settings: unknown }
  async function setup(): Promise<{ svc: AgentService; a: Agent; st: Map<string, Record<string, unknown>>; settings: () => Settings; ready: () => void }> {
    const svc = service()
    let value: Settings = structuredClone(DEFAULT_SETTINGS)
    const st = new Map<string, Record<string, unknown>>()
    const me = svc as unknown as Inner
    me.settings = stub({
      get: () => value,
      modelFor: () => ({ model: '', effort: '' }),
      setOverrides: async (_l: string, id: string, patch: object) => (value = { ...value, agents: { ...value.agents, [id]: { ...value.agents[id], ...patch } } })
    })
    me.board = stub({
      openTask: async () => undefined,
      statusOf: (id: string) => st.get(id),
      setActivity: (x: Agent, activity: string, extra: object = {}) => st.set(x.id, { activity, reason: 'turn', since: new Date().toISOString(), ...extra })
    })
    await svc.load()
    const a = await svc.create({ workspaceId: ws.id, kind: 'claude', name: 'Dev', role: '', permissionMode: 'default' })
    await svc.start(owner, { agentId: a.id, resume: false, cols: 80, rows: 24 })
    // Lần bấm đã đủ lâu để áp dụng.
    return { svc, a, st, settings: () => value, ready: () => me.mcpDirty.forEach((_, id) => me.mcpDirty.set(id, 0)) }
  }
  /** Một nhịp thật của app, có dịch vụ góp ý (đọc hàng chờ mất một lúc). */
  const apply = async (svc: AgentService): Promise<void> => {
    const me = svc as unknown as Inner & { inspect: unknown; tick(): void }
    me.inspect ??= stub({ queuedFor: () => new Promise((r) => setTimeout(() => r([]), 5)) })
    me.tick()
    await new Promise((r) => setTimeout(r, 15))
  }

  it('lưu cho riêng agent; đang bận thì chờ, rảnh thì mở lại phiên với danh sách mới', async () => {
    const { svc, a, st, settings, ready } = await setup()
    const first = last()
    await svc.mcpSet(a.id, 'claude:fm24', false)
    expect(settings().agents[a.id]?.connectors).toEqual({ 'claude:fm24': false })
    expect((await svc.mcpList(a.id)).waiting).toBe(true)
    ready()
    st.set(a.id, { activity: 'working', since: new Date().toISOString() })
    await apply(svc)
    expect(last()).toBe(first)
    st.set(a.id, { activity: 'waiting', reason: 'turn', since: new Date().toISOString() })
    // Không nháy sang "đang ngủ" lúc đóng để mở lại.
    const seen: unknown[] = []
    const set = st.set.bind(st)
    st.set = (id, v) => (seen.push(v.activity), set(id, v))
    await apply(svc)
    expect(seen).not.toContain('stopped')
    await vi.waitFor(() => expect(last()).not.toBe(first))
    await vi.waitFor(async () => expect((await svc.mcpList(a.id)).waiting).toBe(false))
    expect(svc.isRunning(a.id)).toBe(true)
    exit()
  })

  it('tắt rồi bật lại như cũ: không mở lại phiên; khoá lạ bị bỏ qua', async () => {
    const { svc, a, settings, ready } = await setup()
    const first = last()
    await svc.mcpSet(a.id, 'claude:fm24', false)
    await svc.mcpSet(a.id, 'claude:fm24', true)
    ready()
    await apply(svc)
    expect(last()).toBe(first)
    expect((await svc.mcpList(a.id)).waiting).toBe(false)
    await svc.mcpSet(a.id, '../x y', false)
    expect(settings().agents[a.id]?.connectors).toEqual({ 'claude:fm24': true })
    exit()
  })

  it('phiên đang chạy tự khai danh sách; phiên đóng vẫn hiện danh sách đã thấy', async () => {
    const { svc, a } = await setup()
    ;(last() as unknown as { mcpStatus: () => Promise<unknown> }).mcpStatus = async () => ({
      mcpServers: [
        { name: 'stag', status: 'connected', scope: 'dynamic' },
        { name: 'fm24', status: 'connected', scope: 'user' },
        { name: 'claude.ai Gmail', status: 'needs-auth', scope: 'claudeai' }
      ]
    })
    expect((await svc.mcpList(a.id)).servers).toEqual([
      { key: 'claude:claude.ai Gmail', name: 'claude.ai Gmail', source: 'claude.ai', status: 'needsAuth' },
      { key: 'claude:fm24', name: 'fm24', source: 'user', status: 'connected' }
    ])
    exit()
    expect((await svc.mcpList(a.id)).servers.map((x) => [x.name, x.status])).toEqual([
      ['claude.ai Gmail', undefined],
      ['fm24', undefined]
    ])
  })

  it('gỡ máy chủ khỏi máy: quên nó đi, mở lại phiên đang dùng, mỗi nhịp một phiên', async () => {
    const { svc, a, st, ready } = await setup()
    const mcp = { mcpServers: [{ name: 'fm24', status: 'connected', scope: 'user' }, { name: 'lark', status: 'connected', scope: 'user' }] }
    const b = await svc.create({ workspaceId: ws.id, kind: 'claude', name: 'Dev 2', role: '', permissionMode: 'default' })
    await svc.start(owner, { agentId: b.id, resume: false, cols: 80, rows: 24 })
    const second = last()
    ;(second as unknown as { mcpStatus: () => Promise<unknown> }).mcpStatus = async () => mcp
    expect((await svc.mcpList(b.id)).servers).toHaveLength(2)
    for (const x of [a, b]) st.set(x.id, { activity: 'waiting', reason: 'turn', since: new Date().toISOString() })
    await svc.mcpUninstalled('claude', (k) => k === 'claude:fm24')
    ready()
    await apply(svc)
    await vi.waitFor(() => expect(last()).not.toBe(second))
    const third = last()
    await new Promise((r) => setTimeout(r, 80))
    expect(last()).toBe(third)
    await apply(svc)
    await vi.waitFor(() => expect(last()).not.toBe(third))
    const fourth = last()
    await apply(svc)
    await new Promise((r) => setTimeout(r, 80))
    expect(last()).toBe(fourth)
    expect((await svc.mcpList(b.id)).servers.map((x) => x.name)).toEqual(['lark'])
    exit()
  })

  it('gỡ máy chủ của Codex: phiên Claude không bị động tới', async () => {
    const { svc, ready } = await setup()
    const first = last()
    await svc.mcpUninstalled('codex', () => true)
    ready()
    await apply(svc)
    expect(last()).toBe(first)
    exit()
  })
})
