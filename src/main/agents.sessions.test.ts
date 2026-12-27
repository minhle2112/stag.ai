import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import { DEFAULT_SETTINGS, type Agent, type Workspace } from '@shared/types'
import { AgentService } from './agents'
import { SkillLibrary } from './skills'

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
    stub({ get: () => DEFAULT_SETTINGS }),
    stub(),
    stub(),
    stub({ exe: async () => ({ path: 'cli-exe' }), env: () => ({}), launchArgs: () => [] }),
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
  ws = { id: 'w1', name: 'shop', path: join(root, 'shop'), vaultPath: join(root, 'shop', 'mem'), createdAt: '' }
  await fs.mkdir(ws.vaultPath, { recursive: true })
  skills = new SkillLibrary(join(paths.userData, 'skills'), resolve('resources/skill-catalog'), join(paths.userData, 'skill-sessions'))
  external = undefined
  openTask = undefined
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
    expect((await readStore()).firstTasks?.[a.id]).toBeUndefined()
    pty.onExit?.()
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
      expect(pty.args.slice(-2)).toEqual(['--', '-- sửa "giỏ hàng"\ndòng 2'])
      expect(pty.args.join(' ')).toContain('first message in this session is already their task')
      pty.onExit?.()
    }
    const claude = (await readStore()).agents.find((x) => x.name === 'claude')!
    await open(svc, claude.id, { task: 'việc khác', resume: true })
    expect(pty.args.join(' ')).not.toContain('việc khác')
    pty.onExit?.()
  })

  it('chỉ có khoảng trắng: phiên mới như thường', async () => {
    const svc = service()
    await svc.load()
    const a = await svc.create({ workspaceId: ws.id, kind: 'claude', name: 'Dev', role: '', permissionMode: 'default' })
    await open(svc, a.id, { task: ' \n ' })
    expect(pty.args.at(-1)).toBe('Start a new session.')
    pty.onExit?.()
  })

  it('việc quá dài đi qua file cạnh file phiên, phiên đóng thì xoá', async () => {
    const svc = service()
    await svc.load()
    const a = await svc.create({ workspaceId: ws.id, kind: 'claude', name: 'Dev', role: '', permissionMode: 'default' })
    const long = 'dòng log\n'.repeat(3000).trim()
    await open(svc, a.id, { task: long })
    expect(pty.args.at(-1)!.length).toBeLessThan(500)
    const file = (await sessionFiles()).find((f) => f.endsWith('.task.md'))!
    expect(pty.args.at(-1)).toContain(file)
    expect(await fs.readFile(join(ws.path, '.sessions', file), 'utf8')).toBe(long)
    pty.onExit?.()
    expect(await sessionFiles()).toEqual([])
  })

  it('thay việc điền lúc tạo agent (giữ phạm vi); việc agent khác giao thì để dành cho phiên sau', async () => {
    const svc = service()
    await svc.load()
    const a = await svc.create({ workspaceId: ws.id, kind: 'claude', name: 'Dev', role: '', permissionMode: 'default', firstTask: 'Việc cũ', scope: 'src/cart/' })
    await open(svc, a.id, { task: 'Việc mới' })
    expect(pty.args.join(' ')).toContain('src/cart/')
    expect(pty.args.join(' ')).not.toContain('Việc cũ')
    expect((await readStore()).firstTasks?.[a.id]).toBeUndefined()
    pty.onExit?.()

    openTask = { title: 'Checkout', scope: 'src/', status: 'open' }
    const handed = { from: 'Lead', task: 'Bàn giao', created: false, handoff: true }
    await (svc as unknown as { setFirstTask: (id: string, t: unknown) => Promise<void> }).setFirstTask(a.id, handed)
    await open(svc, a.id, { task: 'Việc gấp' })
    expect(pty.args.join(' ')).toContain('agent "Lead" handed it over and it has not been started')
    expect((await readStore()).firstTasks?.[a.id]).toMatchObject(handed)
    pty.onExit?.()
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
    pty.fail = true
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
    pty.onExit?.()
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
    await svc.start(owner, { agentId: a.id, resume: true, cols: 80, rows: 24 })
    expect(pty.args.slice(0, 2)).toEqual(['--resume', 'after-clear'])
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
