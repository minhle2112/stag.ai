import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { WebContents } from 'electron'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setLocale } from '@shared/i18n'
import { DEFAULT_SETTINGS, type Workspace } from '@shared/types'
import { taskPrompt } from '@shared/agentApi'
import { AgentService } from './agents'
import { conversationMarkdown, parseClaudeLog, parseCodexLog } from './sessionLog'
import { SkillLibrary } from './skills'
import { transcriptPath } from './transcript'

const paths = vi.hoisted(() => ({ userData: '' }))
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => process.cwd(), getPath: () => paths.userData, getPreferredSystemLanguages: () => ['en-US'], getLocale: () => 'en-US' },
  BrowserWindow: { getAllWindows: () => [] },
  shell: {}
}))

/** Phiên chat giả (Claude, Codex): chỉ cần mở và thoát được. */
const chat = vi.hoisted(() => ({ fail: false, exit: (): void => {} }))
const fakeChat = vi.hoisted(
  () => () =>
    class {
      model = { state: { phase: 'idle' }, items: [] }
      constructor(o: { onExit: (e: unknown) => void }) {
        chat.exit = () => o.onExit({ code: 0, stderr: '' })
      }
      start(): void {
        if (chat.fail) throw new Error('spawn')
      }
      send(): void {}
      kill(): void {}
      snapshot(): unknown {
        return { items: [], state: this.model.state }
      }
    }
)
vi.mock('./chat/session', async (orig) => ({ ...(await orig<object>()), ChatSession: fakeChat() }))
vi.mock('./chat/codexSession', async (orig) => ({ ...(await orig<object>()), CodexChatSession: fakeChat() }))

const stub = <T>(over: Record<string, unknown> = {}): T =>
  new Proxy(over, { get: (t, k) => (k in t ? t[k as string] : k === 'then' ? undefined : () => undefined) }) as T

let root: string
beforeEach(async () => {
  root = await fs.mkdtemp(join(tmpdir(), 'stag-export-'))
  paths.userData = join(root, 'userData')
  await fs.mkdir(paths.userData, { recursive: true })
})
afterEach(async () => {
  await new Promise((r) => setTimeout(r, 30))
  await fs.rm(root, { recursive: true, force: true })
})

const user = (content: unknown, more = {}): string => JSON.stringify({ type: 'user', message: { role: 'user', content }, ...more })
const agent = (...content: unknown[]): string => JSON.stringify({ type: 'assistant', message: { role: 'assistant', content } })
const said = (text: string): unknown => ({ type: 'text', text })

it('hội thoại Claude: cả phiên, lượt dài không cắt, bỏ tool / lời mở của app, gộp lượt liền nhau', async () => {
  const file = join(root, 's.jsonl')
  const long = 'dòng dài '.repeat(500).trim()
  await fs.writeFile(
    file,
    [
      user('Start a new session.'),
      agent(said('Chào bạn')),
      user(`Sửa lỗi\r\n\n\n\n    code\n${long}`),
      agent(said('Để tôi xem'), { type: 'tool_use', name: 'Bash', input: { command: 'ls' } }),
      user([{ type: 'tool_result', is_error: true, content: 'Exit code 1' }]),
      agent(said('Xong')),
      user('<system-reminder>x</system-reminder>'),
      user('phụ', { isSidechain: true }),
      user('[stag.ai] Message from agent "QA" (another AI agent):\n\nThử lại đi')
    ].join('\n')
  )
  expect(await conversationMarkdown(file, parseClaudeLog, { agent: 'Dev', user: 'Bạn' })).toBe(
    `# Dev\n\n## Dev\n\nChào bạn\n\n## Bạn\n\nSửa lỗi\n\n\n\n    code\n${long}\n\n## Dev\n\nĐể tôi xem\n\nXong\n\n## QA\n\nThử lại đi\n`
  )
})

it('hội thoại Codex; phiên chưa có lời nào', async () => {
  const file = join(root, 'r.jsonl')
  const msg = (role: string, text: string): string => JSON.stringify({ type: 'response_item', payload: { type: 'message', role, content: [{ text }] } })
  await fs.writeFile(file, [msg('user', '<environment_context>x'), msg('user', 'Chào'), msg('assistant', 'Vâng')].join('\n'))
  expect(await conversationMarkdown(file, parseCodexLog, { agent: 'Cô', user: 'You' })).toBe('# Cô\n\n## You\n\nChào\n\n## Cô\n\nVâng\n')
  await fs.writeFile(file, msg('user', 'Start a new session.'))
  expect(await conversationMarkdown(file, parseCodexLog, { agent: 'Cô', user: 'You' })).toBeNull()
})

it('exportChat: phiên gần nhất, che bí mật; chưa có phiên thì báo lỗi đã dịch', async () => {
  setLocale('en')
  const ws: Workspace = { id: 'w1', name: 'shop', path: join(root, 'shop'), vaultPath: join(root, 'shop', 'mem'), createdAt: '' }
  await fs.mkdir(ws.path, { recursive: true })
  const env = { CLAUDE_CONFIG_DIR: join(root, 'claude') }
  const base = { workspaceId: 'w1', kind: 'claude', role: '', permissionMode: 'default', createdAt: '' }
  const agents = [{ ...base, id: 'a1', name: 'Dev', lastSessionId: 's1' }, { ...base, id: 'a2', name: 'New' }, { ...base, id: 'a3', name: 'Shell', kind: 'terminal' }]
  await fs.writeFile(join(paths.userData, 'agents.json'), JSON.stringify({ agents, layouts: {} }))
  const log = transcriptPath(ws.path, 's1', root, env)
  await fs.mkdir(join(log, '..'), { recursive: true })
  await fs.writeFile(log, [user('khoá là hunter2-abc'), agent(said('Đã nhận hunter2-abc'))].join('\n'))

  const s = stub<never>
  const svc = new AgentService(
    s(),
    s({ get: (id: string) => (id === ws.id ? ws : undefined), list: () => [ws] }),
    s(),
    s(),
    s({ get: () => DEFAULT_SETTINGS }),
    s(),
    s(),
    s({ env: () => env }),
    s(),
    s({ list: () => ({ items: [{ name: 'K' }] }), get: () => 'hunter2-abc' }),
    s(),
    s(),
    s(),
    s({ writer: s() }),
    s()
  )
  await svc.load()
  expect(await svc.exportChat('a1')).toEqual({ name: 'Dev', text: '# Dev\n\n## You\n\nkhoá là [redacted]\n\n## Dev\n\nĐã nhận [redacted]\n' })
  for (const id of ['a2', 'a3']) await expect(svc.exportChat(id)).rejects.toThrow('No conversation to export yet')
  await expect(svc.exportChat('zz')).rejects.toThrow()
})

it('việc dài từ thời ô CLI: xuất ra nguyên văn từ bản giữ; phiên mới / xoá agent thì bỏ bản giữ', async () => {
  setLocale('en')
  const ws: Workspace = { id: 'w1', name: 'shop', path: join(root, 'shop'), vaultPath: join(root, 'shop', 'mem'), createdAt: '', trusted: true }
  await fs.mkdir(ws.vaultPath, { recursive: true })
  vi.stubEnv('CODEX_HOME', join(root, 'codex'))
  const env = { CLAUDE_CONFIG_DIR: join(root, 'claude') }
  const s = stub<never>
  const svc = new AgentService(
    s(),
    s({ get: (id: string) => (id === ws.id ? ws : undefined), list: () => [ws] }),
    s({ openTask: async () => undefined, dropAgentTasks: async () => {} }),
    s(),
    s({ get: () => DEFAULT_SETTINGS, modelFor: () => ({ model: '', effort: '' }) }),
    s(),
    s(),
    s({ exe: async () => ({ path: 'cli' }), env: () => env, launchArgs: () => [], sessionEnv: () => ({}), supportsFlag: async () => false }),
    s(),
    s({ list: () => ({ items: [] }) }),
    s({ fresh: async () => new Map() }),
    s(),
    new SkillLibrary(join(paths.userData, 'skills'), resolve('resources/skill-catalog'), join(paths.userData, 'skill-sessions')),
    s({ writer: s(), compactIndex: async () => null, compact: async () => null }),
    s()
  )
  ;(svc as unknown as { hub: unknown }).hub = s({
    writeSessionConfigs: async () => ({}),
    claudeArgs: () => [],
    issueToken: () => ({ token: 't', env: {} }),
    endpoints: () => ({ hookUrl: 'http://127.0.0.1:1/hook', mcpUrl: 'http://127.0.0.1:1/mcp' })
  })
  await svc.load()
  const owner = s({ isDestroyed: () => false }) as WebContents
  const open = (agentId: string, o: { task?: string; resume?: boolean } = {}) => svc.start(owner, { agentId, resume: false, cols: 80, rows: 24, ...o })
  const copies = async (): Promise<string[]> => (await fs.readdir(join(paths.userData, 'tasks'), { recursive: true })).filter((f) => f.endsWith('.md'))
  const long = `Bản mô tả dài\n${'chi tiết '.repeat(900)}hết`

  for (const kind of ['claude', 'codex'] as const) {
    const a = await svc.create({ workspaceId: ws.id, kind, name: kind, role: '', permissionMode: 'default' })
    const old = randomUUID()
    const keep = async (): Promise<void> => {
      await fs.mkdir(join(paths.userData, 'tasks', a.id), { recursive: true })
      await fs.writeFile(join(paths.userData, 'tasks', a.id, `${old}.md`), long)
    }
    await keep()
    const said = taskPrompt('', join(ws.path, '.sessions', `${old}.task.md`))
    let log: string
    if (kind === 'claude') {
      a.lastSessionId = old
      log = transcriptPath(ws.path, old, root, env)
      await fs.mkdir(join(log, '..'), { recursive: true })
      await fs.writeFile(log, user(said))
    } else {
      // Id thread của Codex khác id phiên của app.
      a.lastSessionId = '0199aaaa-bbbb-7ccc-8ddd-eeeeffff0000'
      const day = new Date()
      const dir = join(root, 'codex', 'sessions', String(day.getFullYear()), String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0'))
      await fs.mkdir(dir, { recursive: true })
      log = join(dir, `rollout-2026-01-01T00-00-00-${a.lastSessionId}.jsonl`)
      await fs.writeFile(log, JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ text: said }] } }))
    }
    expect((await svc.exportChat(a.id)).text).toBe(`# ${kind}\n\n## You\n\n${long}\n`)
    if (kind === 'claude') {
      // Không đúng nguyên câu của app, hoặc phiên không có bản giữ: để nguyên, không mở đường dẫn trong tin.
      const others = [`${said} Nhé`, said.replace(/[^/\\]+\.task\.md/, 'khac.task.md')]
      await fs.writeFile(log, others.map((x) => user(x)).join('\n'))
      expect((await svc.exportChat(a.id)).text).toBe(`# ${kind}\n\n## You\n\n${others.join('\n\n')}\n`)
    }

    // Mở phiên lỗi, tiếp tục phiên cũ: hội thoại vẫn là phiên đó, bản giữ còn.
    chat.fail = true
    await expect(open(a.id)).rejects.toThrow('spawn')
    chat.fail = false
    await open(a.id, { resume: true })
    chat.exit()
    expect(await copies()).toHaveLength(1)

    await open(a.id)
    chat.exit()
    expect(await copies()).toEqual([])

    await keep()
    await svc.remove(a.id, { keepNote: true })
    expect(await copies()).toEqual([])
  }
  vi.unstubAllEnvs()
})

it('conversationMarkdown: chỉ hỏi lời gốc cho tin của người dùng', async () => {
  const file = join(root, 's.jsonl')
  const seen: string[] = []
  const original = async (text: string): Promise<string | null> => {
    seen.push(text)
    return text === 'trỏ' ? 'nguyên\r\nvăn' : null
  }
  await fs.writeFile(file, [user('trỏ'), agent(said('trỏ')), user('thường')].join('\n'))
  expect(await conversationMarkdown(file, parseClaudeLog, { agent: 'Dev', user: 'You' }, original)).toBe('# Dev\n\n## You\n\nnguyên\nvăn\n\n## Dev\n\ntrỏ\n\n## You\n\nthường\n')
  expect(seen).toEqual(['trỏ', 'thường'])
})
