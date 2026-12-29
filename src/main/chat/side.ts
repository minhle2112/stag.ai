// Side chat (/btw): một nhánh chỉ đọc tách từ hội thoại đang có của agent, chạy bằng tiến trình CLI riêng nên không ngắt lượt
// của agent chính và không để lại gì trong hội thoại đó. Tách nhánh (đã thử lúc agent chính đang chạy dở một lệnh):
//   Claude Code 2.1.358  --resume <id> --fork-session --no-session-persistence, chỉ đưa cho nó các tool đọc (--tools)
//   Codex 0.177.4        thread/fork với `ephemeral: true`, sandbox read-only, tắt mọi máy chủ MCP
//   Antigravity 1.6.4    session/fork; hook PreToolUse chặn mọi tool không phải đọc. Nhánh được agy lưu thành một hội
//                        thoại trên đĩa nên app tự xoá khi đóng.
import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import type { WebContents } from 'electron'
import { sideId, type ChatPermissionAnswer, type ChatSendRequest, type ChatSnapshot, type ChatState } from '@shared/chat'
import { t } from '@shared/i18n'
import type { Agent, ModelSettings } from '@shared/types'
import { claudePermissionArgs } from './control'
import { modelArgs } from '../adapters'
import type { HookPayload } from '../board'
import { AgyChatSession } from './agySession'
import { CodexChatSession } from './codexSession'
import { ChatSession, type ChatEventBody, type ChatSessionBase, type ChatSessionOptions } from './session'
import { spawnSpec } from '../externalAdapters'

/** Mọi tool Claude Code đưa cho side chat. */
export const SIDE_CLAUDE_TOOLS = 'Read,Grep,Glob,WebFetch,WebSearch'

/** Tool agy (tên sau agyTool / agyCard) side chat được dùng: chỉ các tool đọc và tìm. Tên lạ → chặn. */
export function sideAllowsTool(name: string): boolean {
  return /^(Read|Grep|Glob|LS|WebFetch|WebSearch|view_\w+|read_\w+|list_dir|list_directory|find_by_name|grep_search|codebase_search|search_web|search_in_file)$/.test(name)
}

export const sideRules = (agentName: string): string =>
  `You are in a side chat (/btw) that branched off the conversation of the agent "${agentName}" in stag.ai. That agent keeps working in its own session and does not see this chat.
- Answer the user's questions, using the conversation above and the project files. Be concise, in the language the user writes in.
- Do not continue the main task and do not pick up its open steps. Skip any start-of-session routine from project instructions (reading memory notes, greeting, task lists).
- This chat is read-only: you can read and search, but not change anything: no file edits, no commands that write, no stag tools (task_start, memory_*, …). If the user wants a change made, tell them to ask in the main chat.
- The branch was cut while the agent may have been mid-turn, so its last command can look interrupted or unanswered. It was not: it is still running in the main session.`

/** Lời dẫn trước câu hỏi đầu tiên: model vừa đọc xong một hội thoại đang làm việc, phải biết câu này không thuộc việc đó. */
export function sideQuestion(text: string, busy: boolean): string {
  // Lệnh `/` phải đứng đầu tin.
  if (text.startsWith('/')) return text
  return `[Side chat question, separate from the main task. The main agent is ${busy ? 'still working on its current turn in its own session: a last command that looks interrupted or has no result above is in fact still running there' : 'idle, waiting for the user'}. Answer only this question.]\n\n${text}`
}

export const sideClaudeArgs = (o: { parentId?: string; rules: string; agent: Pick<Agent, 'permissionMode'>; model: ModelSettings }): string[] => [
  '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--permission-prompt-tool', 'stdio',
  ...(o.parentId ? ['--resume', o.parentId, '--fork-session'] : []),
  '--no-session-persistence',
  '--tools', SIDE_CLAUDE_TOOLS,
  // Không máy chủ MCP nào (không có --mcp-config), không hook của người dùng: nhánh này không phải một phiên làm việc.
  '--strict-mcp-config',
  '--settings', '{"disableAllHooks":true}',
  '--append-system-prompt', o.rules,
  ...claudePermissionArgs(o.agent.permissionMode),
  ...modelArgs('claude', o.model)
]

/** Những gì AgentService cho biết về agent lúc mở nhánh. */
export interface SideContext {
  agent: Agent
  kind: 'claude' | 'codex' | 'antigravity'
  cwd: string
  command: string
  env: NodeJS.ProcessEnv
  /** Hội thoại để tách nhánh; vắng = agent chưa có hội thoại nào, side chat bắt đầu trống. */
  parentId?: string
  model: ModelSettings
  /** Codex: tham số `-c` tắt mọi máy chủ MCP trong cấu hình của người dùng. */
  codexArgs?: string[]
}

export interface SideDeps {
  context: (agentId: string) => Promise<SideContext>
  /** Agent chính đang chạy một lượt. */
  busy: (agentId: string) => boolean
  emit: (owner: WebContents, agentId: string, e: ChatEventBody) => void
  /** Home riêng cho nhánh Antigravity (không máy chủ MCP nào, hook về app) → biến môi trường + hàm dọn. */
  agyHome: (id: string, sideAgentId: string, rules: string) => Promise<{ env: Record<string, string>; dispose: () => void }>
  /** Xoá hội thoại agy đã lưu cho nhánh. */
  forgetAgy: (conversationIds: string[]) => Promise<void>
  /** File nhớ các nhánh agy chưa xoá (app tắt giữa chừng thì lần mở sau xoá). */
  forksFile: () => string
}

interface Side {
  chat: ChatSessionBase
  /** Tiến trình đã thoát: tin sau mở nhánh mới, giữ những gì đang hiện. */
  dead: boolean
  asked: boolean
}

export class SideChats {
  private open = new Map<string, Side>()
  private starting = new Map<string, Promise<Side>>()
  /** Nhánh agy đang có trên đĩa. */
  private forks = new Set<string>()
  private saving: Promise<void> = Promise.resolve()

  constructor(private readonly deps: SideDeps) {}

  snapshot(agentId: string): ChatSnapshot {
    return this.open.get(agentId)?.chat.snapshot() ?? { items: [], state: { phase: 'off' } }
  }

  async send(agentId: string, owner: WebContents, req: Omit<ChatSendRequest, 'agentId'>): Promise<void> {
    const text = req.text.trim()
    if (!text && !req.images?.length && !req.docs?.length) return
    const side = await this.ensure(agentId, owner)
    const asked = text || (req.images?.length ? '(image)' : '(document)')
    side.chat.send(side.asked ? asked : sideQuestion(asked, this.deps.busy(agentId)), { origin: 'user', noKeywords: true, display: asked, images: req.images, docs: req.docs })
    side.asked = true
  }

  interrupt(agentId: string): void {
    this.open.get(agentId)?.chat.interrupt()
  }

  answer(agentId: string, a: ChatPermissionAnswer): void {
    this.open.get(agentId)?.chat.answer(a.requestId, a.behavior, !!a.remember, a.updatedInput)
  }

  /** Đóng nhánh và bỏ hội thoại của nó. */
  close(agentId: string, owner?: WebContents): void {
    const side = this.open.get(agentId)
    this.open.delete(agentId)
    this.starting.delete(agentId)
    side?.chat.kill()
    if (owner) this.deps.emit(owner, agentId, { type: 'reset', items: [], state: { phase: 'off' } })
  }

  /** Thoát app: chỉ dừng tiến trình; nhánh agy còn trên đĩa thì lần mở sau xoá (sweep). */
  shutdown(): void {
    for (const s of this.open.values()) s.chat.kill()
    this.open.clear()
    this.starting.clear()
  }

  /** Lúc mở app: xoá nhánh agy lần trước chưa kịp xoá. */
  async sweep(): Promise<void> {
    const ids = await fs.readFile(this.deps.forksFile(), 'utf8').then((s) => JSON.parse(s) as unknown, () => null)
    for (const id of Array.isArray(ids) ? ids : []) if (typeof id === 'string' && /^[A-Za-z0-9-]{8,80}$/.test(id)) this.forks.add(id)
    if (this.forks.size) await this.dropForks([...this.forks])
  }

  /** Hook của nhánh Antigravity: chặn mọi tool không phải đọc. Có tác dụng cả khi người dùng cho agy tự chạy mọi thứ. */
  hook(p: HookPayload): unknown {
    if (p.hook_event_name !== 'PreToolUse' || sideAllowsTool(p.tool_name ?? '')) return undefined
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: 'This side chat is read-only. Answer from what you can read; for changes, tell the user to ask in the main chat.'
      }
    }
  }

  private async ensure(agentId: string, owner: WebContents): Promise<Side> {
    const cur = this.open.get(agentId)
    if (cur && !cur.dead) return cur
    // Hai câu hỏi liền nhau lúc nhánh đang mở: chung một nhánh.
    const running = this.starting.get(agentId)
    if (running) return running
    const p = this.start(agentId, owner, cur)
    this.starting.set(agentId, p)
    try {
      const side = await p
      // Đóng tab trong lúc đang mở.
      if (this.starting.get(agentId) !== p) {
        if (this.open.get(agentId) === side) this.open.delete(agentId)
        side.chat.kill()
        throw new Error(t('chat.side.closed'))
      }
      return side
    } finally {
      if (this.starting.get(agentId) === p) this.starting.delete(agentId)
    }
  }

  private async start(agentId: string, owner: WebContents, prev: Side | undefined): Promise<Side> {
    const c = await this.deps.context(agentId)
    const rules = sideRules(c.agent.name)
    const id = randomUUID()
    const home = c.kind === 'antigravity' ? await this.deps.agyHome(id, sideId(agentId), rules) : null
    let forked = ''
    let side: Side | null = null
    const base: ChatSessionOptions = {
      command: c.command,
      args: [],
      cwd: c.cwd,
      env: { ...c.env, ...home?.env },
      // Nhánh đã đóng: tiến trình thoát trễ không được ghi gì vào tab mới.
      emit: (e) => {
        if (side && this.open.get(agentId) === side) this.deps.emit(owner, agentId, e)
      },
      onExit: () => {
        if (side) side.dead = true
        home?.dispose()
        if (forked) void this.dropForks([forked])
      }
    }
    let chat: ChatSessionBase
    if (c.kind === 'codex') {
      chat = new CodexChatSession({
        ...base,
        args: c.codexArgs ?? [],
        thread: { cwd: c.cwd, developerInstructions: rules, sandbox: 'read-only', approvalPolicy: 'never' },
        hookUrl: '',
        side: { from: c.parentId }
      })
    } else if (c.kind === 'antigravity') {
      chat = new AgyChatSession({
        ...base,
        args: [],
        permissionMode: 'default',
        model: c.model.model,
        effort: c.model.effort,
        side: { from: c.parentId, allows: sideAllowsTool },
        onSessionId: (sid) => {
          if (sid === c.parentId) return
          forked = sid
          this.forks.add(sid)
          this.remember()
        }
      })
    } else {
      const spec = spawnSpec(c.command, sideClaudeArgs({ parentId: c.parentId, rules, agent: c.agent, model: c.model }))
      chat = new ChatSession({ ...base, command: spec.command, args: spec.args })
    }
    side = { chat, dead: false, asked: false }
    this.open.set(agentId, side)
    // Nhánh trước đã chết (CLI thoát vì lỗi): giữ những gì đang hiện, có dòng ngăn cách.
    const kept = prev?.chat.snapshot().items ?? []
    chat.start(kept, '', !kept.length)
    return side
  }

  private async dropForks(ids: string[]): Promise<void> {
    try {
      await this.deps.forgetAgy(ids)
      for (const id of ids) this.forks.delete(id)
      this.remember()
    } catch (e) {
      // Để trong danh sách: lần mở app sau thử lại.
      console.error('[side-chat] clean', (e as Error).message)
    }
  }

  private remember(): void {
    const write = async (): Promise<void> => {
      if (this.forks.size) await fs.writeFile(this.deps.forksFile(), JSON.stringify([...this.forks]), 'utf8')
      else await fs.rm(this.deps.forksFile(), { force: true })
    }
    this.saving = this.saving.then(write).catch((e) => console.error('[side-chat] save', (e as Error).message))
  }
}

/** Trạng thái model / mức suy nghĩ đang dùng của agent chính → của nhánh (model CLI báo có thể là nhãn lạ, vd. "<synthetic>"). */
export function sideModel(cfg: ModelSettings, live: Pick<ChatState, 'model' | 'effort'> | undefined): ModelSettings {
  const model = live?.model && /^[\w.:[\]/-]+$/.test(live.model) ? live.model : cfg.model
  return { ...cfg, model, effort: live?.effort || cfg.effort }
}
