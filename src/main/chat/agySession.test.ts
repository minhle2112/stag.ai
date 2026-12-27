import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatItem } from '@shared/chat'
import { agyAcpUserArgs, AgyChatSession, AgyRpcError, isAgyAuthError, type AgyChatOptions } from './agySession'

describe('agyAcpUserArgs', () => {
  it('giữ cờ acp nhận, bỏ cờ của TUI; không để lọt cờ bỏ qua quyền', () => {
    expect(agyAcpUserArgs(['--add-dir', 'D:\\x y', '--sandbox', '--add-dir=E:\\z'])).toEqual({ args: ['--add-dir', 'D:\\x y', '--sandbox', '--add-dir=E:\\z'], dropped: [] })
    expect(agyAcpUserArgs(['--dangerously-skip-permissions', '--model', 'm', '--gemini-dir', 'x', '--agent', 'a'])).toEqual({ args: ['--agent', 'a'], dropped: ['--dangerously-skip-permissions', '--model', 'm', '--gemini-dir', 'x'] })
    expect(agyAcpUserArgs(['--dangerously-skip-permissions=true', '--add-dir'])).toEqual({ args: [], dropped: ['--dangerously-skip-permissions=true', '--add-dir'] })
  })
})

describe('isAgyAuthError', () => {
  it('mã auth_required hoặc câu báo của agy', () => {
    expect(isAgyAuthError(new AgyRpcError('x', -32000))).toBe(true)
    expect(isAgyAuthError(new Error('Authentication required'))).toBe(true)
    expect(isAgyAuthError(new Error("not signed in; run 'agy login' to sign in"))).toBe(true)
    expect(isAgyAuthError(new AgyRpcError('Unknown model ID: nope', -32602))).toBe(false)
  })
})

/**
 * `agy acp` giả, trả lời như bản 1.6.4 (không gọi model). Chữ trong tin quyết định lượt: HỎI:<lệnh> = xin quyền chạy lệnh,
 * STAG / MCP = xin quyền tool MCP, LÂU = chạy tới khi huỷ hoặc có tin gửi thêm, HỎNG = yêu cầu lỗi.
 */
const FAKE = `
const fs = require('fs')
const mode = process.env.FAKE || ''
const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\\n')
const opts = { model: 'gemini-4-neon', thought_level: 'high', mode: 'default' }
const levels = { 'gemini-4-neon': ['low', 'high', 'xhigh'], 'gemini-4-carbon': ['low', 'high'], orchestrator: [] }
const sel = (id, list) => ({ id, currentValue: opts[id], options: list.map((value) => ({ value, name: value })) })
const config = () => [sel('model', Object.keys(levels)), sel('thought_level', levels[opts.model]), sel('mode', ['default', 'accept-edits', 'auto', 'plan'])]
const update = (u) => out({ method: 'session/update', params: { sessionId: 'sid-1', update: u } })
const USE = { inputTokens: 1 }
let open = null, asking = null, askSeq = 0, cancelling = false
const end = (id, stopReason) => { open = null; out({ id, result: { stopReason, usage: USE } }) }
const say = (text) => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text }, messageId: 's' + Math.random() })
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l)
  fs.appendFileSync('log.jsonl', l + '\\n')
  if (!m.method) {
    const a = asking; asking = null
    const o = m.result.outcome
    if (!a || o.outcome === 'cancelled') return
    update({ sessionUpdate: 'tool_call_update', toolCallId: a.call, name: a.name, args: a.args, status: o.optionId === 'allow' ? 'completed' : 'failed', content: [{ type: 'content', content: { type: 'text', text: o.optionId === 'allow' ? 'ok' : 'user denied permission' } }] })
    return end(a.id, 'end_turn')
  }
  const p = m.params
  switch (m.method) {
    case 'initialize':
      if (mode === 'exit0') return process.stderr.write('agy: cannot read config\\n', () => process.exit(0))
      return out({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { promptCapabilities: { image: true, embeddedContext: true } } } })
    case 'session/new':
      if (mode === 'signedout') return out({ id: m.id, error: { code: -32000, message: 'Authentication required' } })
    case 'session/resume':
    case 'session/load':
      if (mode === 'noresume' && m.method !== 'session/new') return out({ id: m.id, error: { code: -32603, message: 'Session not found: ' + p.sessionId } })
      out({ id: m.id, result: { sessionId: m.method === 'session/new' ? 'sid-1' : p.sessionId, models: { availableModels: [{ modelId: 'gemini-4-carbon-low' }, { modelId: 'gemini-4-carbon-high' }] }, configOptions: config() } })
      return update({ sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'compact', description: 'Compact' }, { name: 'my-skill', description: 'x' }] })
    case 'session/set_config_option':
      if (mode === 'slow') return setTimeout(() => { opts[p.configId] = p.value; out({ id: m.id, result: { configOptions: config() } }) }, p.value === 'default' ? 150 : 10)
      if (p.configId === 'thought_level' && !levels[opts.model].includes(p.value)) return out({ id: m.id, error: { code: -32602, message: 'Thinking level "' + p.value + '" is not offered' } })
      opts[p.configId] = p.value
      return out({ id: m.id, result: { configOptions: config() } })
    case 'session/cancel':
      if (mode !== 'slowcancel') return open !== null && end(open, 'cancelled')
      cancelling = true
      return setTimeout(() => { cancelling = false; end(open, 'cancelled') }, 150)
    case 'session/prompt': {
      const text = p.prompt.map((x) => x.text || '').join('')
      if (asking || cancelling || (mode === 'nojoin' && open !== null)) return out({ id: m.id, error: { code: -32603, message: "Can't add this prompt" } })
      if (text.includes('HỎNG')) return out({ id: m.id, error: { code: -32603, message: 'hết hạn mức' } })
      if (open !== null) { out({ id: open, result: { stopReason: 'end_turn' } }); say('cả hai'); return end(m.id, 'end_turn') }
      open = m.id
      if (text.includes('LÂU')) return say('đang viết')
      const mcp = /STAG|MCP/.exec(text)
      const cmd = /HỎI:(.*)/.exec(text)
      if (!mcp && !cmd) { say('xong'); return end(m.id, 'end_turn') }
      const name = mcp ? 'call_mcp_tool' : 'run_command'
      const args = mcp ? { ServerName: mcp[0].toLowerCase(), ToolName: 'do', Arguments: {} } : { CommandLine: cmd[1] }
      asking = { id: m.id, call: 'call_' + ++askSeq, name, args }
      update({ sessionUpdate: 'tool_call', toolCallId: asking.call, name, args, status: 'pending' })
      return out({ id: String(askSeq), method: 'session/request_permission', params: { sessionId: 'sid-1', toolCall: { toolCallId: asking.call, name, args }, options: [{ optionId: 'allow', kind: 'allow_once' }, { optionId: 'deny', kind: 'reject_once' }] } })
    }
  }
})
`

describe('AgyChatSession với agy acp giả', () => {
  let dir = ''
  let s: AgyChatSession | null = null
  afterEach(async () => {
    s?.kill()
    await new Promise((r) => setTimeout(r, 200))
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })

  interface Call {
    method?: string
    params: Record<string, unknown>
    result?: { outcome: { outcome: string; optionId?: string } }
  }
  const calls = (): Call[] => readFileSync(join(dir, 'log.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Call)
  const prompts = (): string[] =>
    calls()
      .filter((c) => c.method === 'session/prompt')
      .map((c) => (c.params.prompt as Array<{ text?: string }>).map((x) => x.text ?? '').join(''))
  const outcomes = (): Array<string | undefined> => calls().filter((c) => c.result).map((c) => c.result!.outcome.optionId ?? c.result!.outcome.outcome)
  const open = (o: Partial<AgyChatOptions> = {}, fake = ''): AgyChatSession => {
    dir = mkdtempSync(join(tmpdir(), 'agy-fake-'))
    // `node acp` chạy file tên "acp" trong thư mục làm việc.
    writeFileSync(join(dir, 'acp'), FAKE)
    writeFileSync(join(dir, 'log.jsonl'), '')
    s = new AgyChatSession({ command: process.execPath, args: [], cwd: dir, env: { ...process.env, FAKE: fake, USERPROFILE: dir }, emit: () => {}, onExit: () => {}, permissionMode: 'default', model: '', effort: '', ...o })
    s.start([], 'x', !!o.resumeId)
    return s
  }
  const until = (fn: () => void): Promise<unknown> => vi.waitFor(fn, { timeout: 8000, interval: 20 })
  const idle = (): Promise<unknown> => until(() => expect(s!.model.state.phase).toBe('idle'))
  const kinds = (): string[] => s!.model.items.map((i) => i.kind)
  const asked = (): Extract<ChatItem, { kind: 'ask' }> => s!.model.items.filter((i) => i.kind === 'ask').at(-1) as Extract<ChatItem, { kind: 'ask' }>

  it('model có đuôi mức, quyền đặt trước lượt đầu; catalog; đổi giữa phiên; "mặc định" quay về cài đặt của người dùng', async () => {
    let sid = ''
    const s = open({ model: 'gemini-4-carbon-low', permissionMode: 'acceptEdits', onSessionId: (id) => (sid = id) })
    s.send('Start a new session.', { origin: 'app' })
    await until(() => expect(kinds()).toContain('turn'))
    expect(calls().map((c) => c.method)).toEqual(['initialize', 'session/new', 'session/set_config_option', 'session/set_config_option', 'session/set_config_option', 'session/prompt'])
    expect(sid).toBe('sid-1')
    expect(s.model.state).toMatchObject({ phase: 'idle', sessionId: 'sid-1', model: 'gemini-4-carbon', effort: 'low', permissionMode: 'acceptEdits' })
    expect(s.catalog).toMatchObject({
      commands: [{ name: 'compact', builtin: true }, { name: 'my-skill' }],
      models: [{ value: 'gemini-4-neon' }, { value: 'gemini-4-carbon', efforts: ['low', 'high'] }, { value: 'orchestrator' }],
      permissionModes: ['default', 'acceptEdits', 'auto', 'plan', 'fullAccess'],
      canAddFolder: true
    })
    expect(s.catalog).not.toHaveProperty('canStopTask')

    await s.control({ type: 'effort', effort: 'high' })
    await expect(s.control({ type: 'effort', effort: 'xhigh' })).rejects.toThrow('not offered')
    await s.control({ type: 'permission', mode: 'fullAccess' })
    expect(s.model.state).toMatchObject({ effort: 'high', permissionMode: 'fullAccess' })
    await s.control({ type: 'model', model: 'default' })
    await s.control({ type: 'permission', mode: 'default' })
    expect(s.model.state).toMatchObject({ model: 'gemini-4-neon', effort: 'high', permissionMode: 'default' })
  }, 20_000)

  it('không chọn gì thì không đặt gì', async () => {
    open()
    await idle()
    expect(calls().map((c) => c.method)).toEqual(['initialize', 'session/new'])
    expect(s!.model.state).toMatchObject({ model: 'gemini-4-neon', effort: 'high', permissionMode: 'default' })
  }, 20_000)

  it('thẻ xin quyền: cho phép, từ chối, "luôn cho phép" chỉ đúng lệnh đó', async () => {
    const s = open()
    s.send('HỎI:npm test')
    await until(() => expect(s.model.state.phase).toBe('waiting'))
    expect(asked()).toMatchObject({ tool: 'Bash', input: { command: 'npm test' }, canRemember: true, state: 'pending', toolUseId: 'call_1' })
    s.answer(asked().requestId, 'allow', true)
    await idle()
    s.send('HỎI:npm test')
    await until(() => expect(outcomes()).toEqual(['allow', 'allow']))
    await idle()
    expect(kinds().filter((k) => k === 'ask')).toHaveLength(1)
    s.send('HỎI:npm test && del x')
    await until(() => expect(s.model.state.phase).toBe('waiting'))
    s.answer(asked().requestId, 'deny')
    await idle()
    expect(asked().state).toBe('denied')
    expect(s.model.items.filter((i) => i.kind === 'assistant').at(-1)).toMatchObject({ blocks: [{ name: 'Bash', state: 'denied' }] })
  }, 20_000)

  it('tool của app luôn cho phép; tool MCP khác theo mức của connector; toàn quyền không hỏi nhưng vẫn chặn tool bị cấm', async () => {
    let policy: 'allow' | 'deny' | undefined
    const s = open({ toolPolicy: (server, tool) => (server === 'mcp' && tool === 'do' ? policy : undefined) })
    const go = async (text: string, n: number): Promise<void> => {
      s.send(text)
      await until(() => expect(outcomes()).toHaveLength(n))
      await idle()
    }
    await go('STAG', 1)
    policy = 'allow'
    await go('MCP', 2)
    policy = 'deny'
    await go('MCP', 3)
    await s.control({ type: 'permission', mode: 'fullAccess' })
    await go('HỎI:echo 1', 4)
    await go('MCP', 5)
    expect(outcomes()).toEqual(['allow', 'allow', 'deny', 'allow', 'deny'])
    expect(kinds()).not.toContain('ask')
    // Thôi toàn quyền: hỏi lại như thường.
    await s.control({ type: 'permission', mode: 'default' })
    s.send('HỎI:echo 1')
    await until(() => expect(s.model.state.phase).toBe('waiting'))
  }, 20_000)

  it('tin gửi giữa lượt ghép vào lượt đó: một dòng tổng kết; lệnh `/` thì chờ hết lượt', async () => {
    const s = open()
    s.send('LÂU')
    await until(() => expect(prompts()).toHaveLength(1))
    s.send('/compact')
    await new Promise((r) => setTimeout(r, 150))
    expect(prompts()).toEqual(['LÂU'])
    s.interrupt()
    await until(() => expect(prompts()).toEqual(['LÂU', '/compact']))
    await idle()
    expect(s.model.items.filter((i) => i.kind === 'turn')).toMatchObject([{ outcome: 'interrupted' }, { outcome: 'success' }])
    expect(kinds()).toContain('compact')
    s.send('LÂU')
    await until(() => expect(prompts()).toHaveLength(3))
    s.send('thêm')
    await idle()
    expect(prompts().at(-1)).toBe('thêm')
    expect(kinds().filter((k) => k === 'turn')).toHaveLength(3)
  }, 20_000)

  it('đang hỏi quyền: tin mới chờ, trả lời xong mới gửi', async () => {
    const s = open()
    s.send('HỎI:a')
    await until(() => expect(s.model.state.phase).toBe('waiting'))
    s.send('nữa')
    await new Promise((r) => setTimeout(r, 150))
    expect(s.model.state.phase).toBe('waiting')
    expect(prompts()).toEqual(['HỎI:a'])
    s.answer(asked().requestId, 'allow')
    await until(() => expect(prompts()).toContain('nữa'))
    await idle()
    expect(s.model.items.some((i) => i.kind === 'notice' && i.level === 'error')).toBe(false)
  }, 20_000)

  it('ngắt lúc đang hỏi quyền: huỷ thẻ, huỷ lượt', async () => {
    const s = open()
    s.send('HỎI:a')
    await until(() => expect(s.model.state.phase).toBe('waiting'))
    s.interrupt()
    await idle()
    expect(asked().state).toBe('cancelled')
    expect(outcomes()).toEqual(['cancelled'])
    expect(s.model.items.at(-1)).toMatchObject({ kind: 'turn', outcome: 'interrupted' })
    // Rảnh rồi thì ngắt không làm gì.
    s.interrupt()
    expect(calls().filter((c) => c.method === 'session/cancel')).toHaveLength(1)
  }, 20_000)

  it('lượt lỗi: báo lỗi, tin sau vẫn chạy; ảnh và PDF gửi đúng dạng', async () => {
    const s = open()
    s.send('HỎNG')
    await until(() => expect(kinds()).toContain('turn'))
    expect(s.model.items.filter((i) => i.kind === 'notice')).toMatchObject([{ level: 'error', text: expect.stringContaining('hết hạn mức') }])
    s.send('xem', { images: [{ mediaType: 'image/png', data: 'AA' }], docs: [{ name: 'a b.pdf', mediaType: 'application/pdf', data: 'BB' }] })
    await until(() => expect(s.model.items.at(-1)).toMatchObject({ kind: 'turn', outcome: 'success' }))
    expect(calls().filter((c) => c.method === 'session/prompt').at(-1)!.params.prompt).toEqual([
      { type: 'resource', resource: { uri: 'file:///a%20b.pdf', mimeType: 'application/pdf', blob: 'BB' } },
      { type: 'image', mimeType: 'image/png', data: 'AA' },
      { type: 'text', text: 'xem' }
    ])
  }, 20_000)

  it('đổi quyền hai lần liền nhau: lựa chọn cuối thắng', async () => {
    const s = open({ permissionMode: 'plan' }, 'slow')
    await idle()
    // Lúc đang mở phiên hay đã mở xong đều vậy: Turbo phải chờ agy đổi chế độ, Plan bấm sau không được xong trước.
    await Promise.all([s.control({ type: 'permission', mode: 'fullAccess' }), s.control({ type: 'permission', mode: 'plan' })])
    expect(s.model.state.permissionMode).toBe('plan')
    await Promise.all([s.control({ type: 'permission', mode: 'plan' }), s.control({ type: 'permission', mode: 'fullAccess' })])
    expect(s.model.state.permissionMode).toBe('fullAccess')
  }, 20_000)

  it('mức suy nghĩ của cấp trên không hợp model: lấy mức gần nhất, model không có mức thì bỏ qua, không cảnh báo', async () => {
    const s = open({ model: 'gemini-4-carbon', effort: 'max' })
    await idle()
    expect(s.model.state).toMatchObject({ model: 'gemini-4-carbon', effort: 'high' })
    expect(kinds()).toEqual([])
    s.kill()
    await new Promise((r) => setTimeout(r, 200))
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    open({ model: 'orchestrator', effort: 'high' })
    await idle()
    expect(calls().filter((c) => c.method === 'session/set_config_option').map((c) => c.params.configId)).toEqual(['model'])
    expect(kinds()).toEqual([])
  }, 20_000)

  it('gửi hai tin ngay sau khi bấm Dừng: chờ huỷ xong, đúng thứ tự', async () => {
    const s = open({}, 'slowcancel')
    s.send('LÂU')
    await until(() => expect(prompts()).toHaveLength(1))
    s.interrupt()
    s.send('MOT')
    s.send('HAI')
    await until(() => expect(prompts()).toHaveLength(3))
    await idle()
    expect(prompts()).toEqual(['LÂU', 'MOT', 'HAI'])
    expect(kinds()).not.toContain('notice')
  }, 20_000)

  it('agy từ chối nhiều tin gửi giữa lượt: gửi lại đúng thứ tự, không mất tin', async () => {
    const s = open({}, 'nojoin')
    s.send('LÂU')
    await until(() => expect(prompts()).toHaveLength(1))
    s.send('MOT')
    s.send('HAI')
    s.send('BA')
    await until(() => expect(prompts()).toHaveLength(4))
    await new Promise((r) => setTimeout(r, 100))
    s.interrupt()
    await until(() => expect(prompts().at(-1)).toBe('BA'))
    await idle()
    const sent = prompts().slice(4)
    expect(sent.filter((p, i) => sent.indexOf(p) === i)).toEqual(['MOT', 'HAI', 'BA'])
    expect(kinds()).not.toContain('notice')
  }, 20_000)

  it('agy thoát êm lúc đang mở phiên: hiện lý do nó in ra', async () => {
    let exits = 0
    const s = open({ onExit: () => exits++ }, 'exit0')
    await until(() => expect(exits).toBe(1))
    expect(s.model.items).toMatchObject([{ kind: 'notice', level: 'error', text: expect.stringContaining('cannot read config') }])
  }, 20_000)

  it('thêm thư mục: gửi cả danh sách, kèm --add-dir của dòng lệnh; giữa lượt thì không', async () => {
    const s = open({ args: ['--add-dir', 'D:\\cli'] })
    await idle()
    await s.addFolder('D:\\a')
    await s.addFolder('D:\\b')
    expect(calls().filter((c) => c.method === 'session/resume').map((c) => c.params.additionalDirectories)).toEqual([['D:\\cli', 'D:\\a'], ['D:\\cli', 'D:\\a', 'D:\\b']])
    s.send('LÂU')
    await expect(s.addFolder('D:\\c')).rejects.toThrow()
  }, 20_000)

  it('tiếp tục phiên; không được thì mở phiên mới kèm cảnh báo', async () => {
    open({ resumeId: 'cu-1' })
    await idle()
    expect(calls().map((c) => c.method)).toEqual(['initialize', 'session/resume'])
    expect(s!.model.state.sessionId).toBe('cu-1')
    s!.kill()
    await new Promise((r) => setTimeout(r, 200))
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    open({ resumeId: 'cu-2' }, 'noresume')
    await until(() => expect(s!.model.state.sessionId).toBe('sid-1'))
    expect(calls().map((c) => c.method)).toEqual(['initialize', 'session/resume', 'session/load', 'session/new'])
    expect(s!.model.items).toMatchObject([{ kind: 'notice', level: 'warn', text: expect.stringContaining('cu-2') }])
  }, 20_000)

  it('chưa đăng nhập: báo cách đăng nhập một lần, kết thúc phiên', async () => {
    let exits = 0
    const s = open({ onExit: () => exits++ }, 'signedout')
    s.send('hi')
    await until(() => expect(exits).toBe(1))
    expect(s.model.items.filter((i) => i.kind === 'notice')).toMatchObject([{ level: 'error', text: expect.stringContaining('agy login') }])
    expect(s.model.state.phase).toBe('off')
    expect(() => s.send('nữa')).toThrow()
    await expect(s.control({ type: 'permission', mode: 'plan' })).rejects.toThrow()
  }, 20_000)
})
