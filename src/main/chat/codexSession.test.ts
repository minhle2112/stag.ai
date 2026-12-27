import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatEvent } from '@shared/chat'
import { CodexChatSession, codexModeOf, codexModels, codexOp, codexSkills, codexTurnPermission } from './codexSession'

describe('CodexChatSession.kill trong lúc chạy thử hook', () => {
  it('kết thúc phiên ngay và không mở app-server sau đó', async () => {
    let exits = 0
    // `node app-server` thoát ngay (không có module) → chạy thử hook lỗi → boot() chạy tiếp.
    const s = new CodexChatSession({
      command: process.execPath,
      args: [],
      cwd: tmpdir(),
      env: process.env,
      emit: () => {},
      onExit: () => exits++,
      thread: { cwd: tmpdir(), developerInstructions: '' },
      hookUrl: 'http://127.0.0.1:1/hook'
    })
    const spawned: unknown[] = []
    const real = (s as unknown as { spawnProcess: (a?: string[]) => void }).spawnProcess.bind(s)
    ;(s as unknown as { spawnProcess: (a?: string[]) => void }).spawnProcess = (a) => {
      spawned.push(a)
      real(a)
    }
    s.start([], 'sid')
    s.send('làm đi', { origin: 'app' })
    s.kill()
    expect(exits).toBe(1)
    expect(s.alive).toBe(false)
    // Chờ lần chạy thử hook xong (node thoát ngay).
    await new Promise((r) => setTimeout(r, 1500))
    expect(exits).toBe(1)
    expect((s as unknown as { proc: unknown }).proc).toBeNull()
    expect(spawned.length).toBe(0)
  })
})

describe('codexOp', () => {
  const skills = [{ name: 'pdf:pdf', path: 'C:/s/pdf/SKILL.md', description: '' }]

  it('/compact, /review thành yêu cầu riêng', () => {
    expect(codexOp(' /compact ')).toEqual({ kind: 'compact' })
    expect(codexOp('/review')).toEqual({ kind: 'review', target: { type: 'uncommittedChanges' } })
    expect(codexOp('/review soát phần\nđăng nhập')).toEqual({ kind: 'review', target: { type: 'custom', instructions: 'soát phần\nđăng nhập' } })
  })

  it('/skill và $skill kèm mục skill; lệnh lạ và đường dẫn là chữ', () => {
    const skill = { type: 'skill', name: 'pdf:pdf', path: 'C:/s/pdf/SKILL.md' }
    expect(codexOp('/pdf:pdf gộp a và b', [], skills)).toEqual({ kind: 'turn', input: [{ type: 'text', text: '$pdf:pdf gộp a và b', text_elements: [] }, skill] })
    expect(codexOp('dùng $pdf:pdf. nhé', [], skills)).toEqual({ kind: 'turn', input: [{ type: 'text', text: 'dùng $pdf:pdf. nhé', text_elements: [] }, skill] })
    expect(codexOp('/usr/bin là gì', [], skills)).toEqual({ kind: 'turn', input: [{ type: 'text', text: '/usr/bin là gì', text_elements: [] }] })
  })

  it('ảnh thành data URL, đứng trước chữ', () => {
    expect(codexOp('xem', [{ mediaType: 'image/png', data: 'AA' }])).toMatchObject({ input: [{ type: 'image', url: 'data:image/png;base64,AA' }, { type: 'text' }] })
  })
})

describe('danh sách model / skill', () => {
  it('bỏ model ẩn, lấy effort; bỏ skill đang tắt', () => {
    const models = codexModels([
      { model: 'gpt-a', displayName: 'GPT A', description: 'x', hidden: false, isDefault: true, defaultReasoningEffort: 'low', supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'high' }] },
      { model: 'gpt-b', displayName: 'B', hidden: true, supportedReasoningEfforts: [] }
    ])
    expect(models).toEqual([{ value: 'gpt-a', resolved: 'gpt-a', label: 'GPT A', description: 'x', efforts: ['low', 'high'], defaultEffort: 'low', isDefault: true }])
    const skills = codexSkills({ data: [{ cwd: 'c', skills: [{ name: 'a', path: 'p', description: 'dài', interface: { shortDescription: 'ngắn' }, enabled: true }, { name: 'b', path: 'q', description: '', enabled: false }] }] })
    expect(skills).toEqual([{ name: 'a', path: 'p', description: 'ngắn' }])
  })
})

describe('codexTurnPermission', () => {
  it('luôn ghi đủ ba phần, giữ vùng ghi thêm của người dùng', () => {
    const cfg = { sandbox_workspace_write: { writable_roots: ['D:/x'], network_access: true } }
    expect(codexTurnPermission('acceptEdits', cfg, 'C:/p')).toEqual({
      sandboxPolicy: { type: 'workspaceWrite', writableRoots: ['D:/x'], networkAccess: true, excludeTmpdirEnvVar: false, excludeSlashTmp: false },
      approvalPolicy: 'on-request',
      approvalsReviewer: 'user'
    })
    expect(codexTurnPermission('auto', {}, 'C:/p')).toMatchObject({ approvalsReviewer: 'auto_review' })
    expect(codexTurnPermission('plan', {}, 'C:/p')).toMatchObject({ sandboxPolicy: { type: 'readOnly' }, approvalPolicy: 'on-request' })
    expect(codexTurnPermission('fullAccess', {}, 'C:/p')).toMatchObject({ sandboxPolicy: { type: 'dangerFullAccess' }, approvalPolicy: 'never' })
  })

  it('mặc định: theo config.toml, không đặt gì thì chọn mức chặt', () => {
    expect(codexTurnPermission('default', {}, 'C:/p')).toEqual({ sandboxPolicy: { type: 'readOnly', networkAccess: false }, approvalPolicy: 'on-request', approvalsReviewer: 'user' })
    expect(codexTurnPermission('default', { projects: { 'c:\\p': { trust_level: 'trusted' } } }, 'C:/P')).toMatchObject({ sandboxPolicy: { type: 'workspaceWrite' } })
    expect(codexTurnPermission('default', { sandbox_mode: 'danger-full-access', approval_policy: 'never' }, 'C:/p')).toMatchObject({ sandboxPolicy: { type: 'dangerFullAccess' }, approvalPolicy: 'never' })
  })

  it('codexModeOf đọc ngược tham số mở thread', () => {
    expect(codexModeOf({})).toBe('default')
    expect(codexModeOf({ sandbox: 'workspace-write', approvalPolicy: 'on-request' })).toBe('acceptEdits')
    expect(codexModeOf({ sandbox: 'workspace-write', approvalPolicy: 'on-request', approvalsReviewer: 'auto_review' })).toBe('auto')
  })
})

/** app-server giả: ghi lại mọi yêu cầu, trả lời như codex 0.177 (không gọi model). */
const FAKE = `
const fs = require('fs')
const log = process.argv[2]
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
let turn = 0
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l)
  if (m.id === undefined || !m.method) return
  fs.appendFileSync(log, JSON.stringify({ method: m.method, params: m.params }) + '\\n')
  const reply = (result) => out({ id: m.id, result })
  const run = (item) => {
    const id = 'turn-' + ++turn
    // Lượt hỏng ngay: trả lời turn/start, turn/started và turn/completed nằm chung một khối stdout.
    if (JSON.stringify(m.params.input ?? '').includes('HỎNG'))
      return process.stdout.write([
        { id: m.id, result: { turn: { id } } },
        { method: 'turn/started', params: { threadId: 'th', turn: { id } } },
        { method: 'turn/completed', params: { threadId: 'th', turn: { id, status: 'failed', error: { message: 'hết hạn mức' } } } }
      ].map((o) => JSON.stringify(o) + '\\n').join(''))
    if (m.method !== 'thread/compact/start') reply({ turn: { id } })
    else reply({})
    out({ method: 'turn/started', params: { threadId: 'th', turn: { id } } })
    if (item) out({ method: 'item/completed', params: { threadId: 'th', turnId: id, item } })
    setTimeout(() => out({ method: 'turn/completed', params: { threadId: 'th', turn: { id, status: 'completed' } } }), 150)
  }
  switch (m.method) {
    case 'hooks/list': return reply({ data: [] })
    case 'thread/start': return reply({ thread: { id: 'th' }, model: 'gpt-a', reasoningEffort: 'high', sandbox: { type: 'readOnly', networkAccess: false }, approvalPolicy: 'on-request', approvalsReviewer: 'user' })
    case 'model/list': return reply({ data: [
      { model: 'gpt-a', displayName: 'A', isDefault: true, defaultReasoningEffort: 'low', supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'high' }] },
      { model: 'gpt-b', displayName: 'B', defaultReasoningEffort: 'medium', supportedReasoningEfforts: [{ reasoningEffort: 'medium' }] }
    ], nextCursor: null })
    case 'skills/list': return reply({ data: [{ cwd: '', skills: [{ name: 'pdf', path: 'P', description: 'd', enabled: true }], errors: [] }] })
    case 'config/read': return reply({ config: {}, layers: [{ name: { type: 'sessionFlags' }, config: { model_reasoning_effort: 'high' } }, { name: { type: 'user' }, config: { model: 'gpt-a', model_reasoning_effort: 'low' } }] })
    case 'turn/start': return run()
    case 'thread/compact/start': return run({ type: 'contextCompaction', id: 'cc' })
    default: return reply({})
  }
})
`

describe('CodexChatSession với app-server giả', () => {
  let dir = ''
  let s: CodexChatSession | null = null
  afterEach(async () => {
    s?.kill()
    await new Promise((r) => setTimeout(r, 200))
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })

  const open = async (): Promise<{ s: CodexChatSession; events: Array<Record<string, unknown>>; calls: () => Array<{ method: string; params: Record<string, unknown> }> }> => {
    dir = mkdtempSync(join(tmpdir(), 'codex-fake-'))
    const script = join(dir, 'fake.cjs')
    const log = join(dir, 'log.jsonl')
    writeFileSync(script, FAKE)
    writeFileSync(log, '')
    const events: Array<Record<string, unknown>> = []
    s = new CodexChatSession({
      command: process.execPath,
      args: [script, log],
      cwd: dir,
      env: process.env,
      emit: (e: Omit<ChatEvent, 'agentId'>) => events.push(e as unknown as Record<string, unknown>),
      onExit: () => {},
      thread: { cwd: dir, developerInstructions: '' },
      hookUrl: 'http://127.0.0.1:1/hook'
    } as unknown as ConstructorParameters<typeof CodexChatSession>[0])
    s.start([], 'sid')
    await vi.waitFor(() => expect(s!.catalog?.models?.length && s!.catalog.commands!.length > 2).toBeTruthy(), { timeout: 8000 })
    return { s, events, calls: () => readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { method: string; params: Record<string, unknown> }) }
  }
  const idle = (): Promise<unknown> => vi.waitFor(() => expect(s!.model.state.phase).toBe('idle'), { timeout: 8000 })

  it('catalog, đổi model / quyền đi kèm lượt kế tiếp một lần, /compact có yêu cầu riêng', async () => {
    const { s, calls } = await open()
    expect(s.catalog).toMatchObject({ canStopTask: true, models: [{ value: 'gpt-a' }, { value: 'gpt-b', efforts: ['medium'] }] })
    expect(s.catalog!.commands!.map((c) => c.name)).toEqual(['compact', 'review', 'pdf'])
    expect(s.model.state).toMatchObject({ model: 'gpt-a', effort: 'high', permissionMode: 'default' })

    // Model mới không có mức "high" → về mức mặc định của nó.
    await s.control({ type: 'model', model: 'gpt-b' })
    await s.control({ type: 'permission', mode: 'plan' })
    expect(s.model.state).toMatchObject({ model: 'gpt-b', effort: 'medium', permissionMode: 'plan' })
    s.send('một')
    await idle()
    s.send('hai')
    await idle()
    const turns = calls().filter((c) => c.method === 'turn/start')
    expect(turns[0].params).toMatchObject({ model: 'gpt-b', effort: 'medium', sandboxPolicy: { type: 'readOnly' }, approvalPolicy: 'on-request' })
    expect(Object.keys(turns[1].params).sort()).toEqual(['input', 'threadId'])

    // "default" = theo config.toml của người dùng, không phải cờ -c của phiên.
    await s.control({ type: 'model', model: 'default' })
    await s.control({ type: 'effort', effort: 'default' })
    expect(s.model.state).toMatchObject({ model: 'gpt-a', effort: 'low' })

    // Về "mặc định": đúng quyền thread/start đã báo.
    await s.control({ type: 'permission', mode: 'default' })
    s.send('/compact')
    // Gõ tiếp lúc đang nén: chờ nén xong rồi mới gửi, không chen vào lượt nén.
    s.send('ba')
    await vi.waitFor(() => expect(calls().filter((c) => c.method === 'turn/start').length).toBe(3), { timeout: 8000 })
    await idle()
    const seq = calls().map((c) => c.method).filter((m) => /^(turn|thread\/(compact|settings))/.test(m))
    expect(seq).toEqual(['turn/start', 'turn/start', 'thread/settings/update', 'thread/compact/start', 'turn/start'])
    expect(calls().find((c) => c.method === 'thread/settings/update')!.params).toMatchObject({ sandboxPolicy: { type: 'readOnly' }, approvalsReviewer: 'user' })
    expect(s.model.items.filter((i) => i.kind === 'compact')).toMatchObject([{ trigger: 'manual' }])
  }, 20_000)

  it('lượt hỏng ngay (mọi thông báo chung một khối): không giữ id lượt cũ, /compact và tin sau vẫn đi', async () => {
    const { s, calls } = await open()
    s.send('HỎNG')
    await vi.waitFor(() => expect(s.model.items.some((i) => i.kind === 'turn')).toBe(true), { timeout: 8000 })
    await idle()
    expect(s.model.turnId).toBeUndefined()
    s.send('/compact')
    s.send('tiếp')
    await vi.waitFor(() => expect(calls().map((c) => c.method).filter((x) => /^(turn|thread\/compact)/.test(x))).toEqual(['turn/start', 'thread/compact/start', 'turn/start']), { timeout: 8000 })
    await idle()
  }, 20_000)

  it('đổi quyền giữa lượt: báo áp dụng từ lượt sau, tin mới chờ lượt đó xong chứ không chen vào', async () => {
    const { s, calls } = await open()
    s.send('dài')
    await vi.waitFor(() => expect(s.model.turnId).toBe('turn-1'), { timeout: 8000 })
    await s.control({ type: 'permission', mode: 'plan' })
    expect(s.model.items.some((i) => i.kind === 'notice' && i.level === 'info')).toBe(true)
    s.send('đừng sửa gì')
    await vi.waitFor(() => expect(calls().filter((c) => c.method === 'turn/start').length).toBe(2), { timeout: 8000 })
    await idle()
    expect(calls().some((c) => c.method === 'turn/steer')).toBe(false)
    expect(calls().filter((c) => c.method === 'turn/start')[1].params).toMatchObject({ sandboxPolicy: { type: 'readOnly' }, approvalPolicy: 'on-request' })
  }, 20_000)

  it('PDF bị từ chối trước khi gửi; ảnh giữ để hiện', async () => {
    const { s, calls } = await open()
    expect(() => s.send('đọc', { docs: [{ name: 'a.pdf', mediaType: 'application/pdf', data: 'AA' }] })).toThrow()
    expect(s.model.items.some((i) => i.kind === 'user')).toBe(false)
    s.send('xem', { images: [{ mediaType: 'image/png', data: 'AA' }] })
    await idle()
    expect(s.model.items.find((i) => i.kind === 'user')).toMatchObject({ images: 1, imageData: [{ data: 'AA' }] })
    expect(calls().filter((c) => c.method === 'turn/start').length).toBe(1)
  }, 20_000)
})
