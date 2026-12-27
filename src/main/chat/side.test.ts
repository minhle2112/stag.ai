import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatEventBody } from './session'

vi.mock('electron', () => ({ ipcMain: { handle: () => {} }, app: { getPath: () => '' } }))
const { SideChats, sideAllowsTool, sideClaudeArgs, sideModel, sideQuestion } = await import('./side')

describe('side chat: chỉ đọc', () => {
  it('cho tool đọc và tìm, chặn mọi thứ khác kể cả tên lạ', () => {
    for (const n of ['Read', 'view_file', 'view_code_item', 'list_dir', 'grep_search', 'search_web', 'read_url_content']) expect(sideAllowsTool(n), n).toBe(true)
    for (const n of ['Write', 'Bash', 'mcp__stag__task_start', 'invoke_subagent', 'memory_delete', 'generate_image', 'browser_click', '', 'Reader']) expect(sideAllowsTool(n), n).toBe(false)
  })

  it('Claude: tách nhánh không lưu, chỉ có tool đọc, không MCP', () => {
    const a = sideClaudeArgs({ parentId: 'p1', rules: 'R', agent: { permissionMode: 'fullAccess' }, model: { model: 'opus', effort: 'high' } })
    expect(a.join(' ')).toContain('--resume p1 --fork-session --no-session-persistence --tools Read,Grep,Glob,WebFetch,WebSearch --strict-mcp-config')
    expect(a).not.toContain('--mcp-config')
    expect(sideClaudeArgs({ rules: 'R', agent: { permissionMode: 'default' }, model: { model: '', effort: '' } })).not.toContain('--resume')
  })

  it('câu đầu có lời dẫn, lệnh / giữ nguyên; model theo phiên đang chạy', () => {
    expect(sideQuestion('tại sao?', true)).toMatch(/^\[Side chat question.*still working[\s\S]*\n\ntại sao\?$/)
    expect(sideQuestion('/compact', false)).toBe('/compact')
    expect(sideModel({ model: 'opus', effort: '' }, { model: 'claude-opus-5-6[1m]', effort: 'high' })).toEqual({ model: 'claude-opus-5-6[1m]', effort: 'high' })
    expect(sideModel({ model: 'opus', effort: 'low' }, { model: '<synthetic>' })).toEqual({ model: 'opus', effort: 'low' })
  })
})

// CLI giả nói stream-json: trả lời mỗi tin bằng chính chữ nhận được; "die" thì thoát.
const FAKE = `
let b='';const out=o=>process.stdout.write(JSON.stringify(o)+'\\n')
process.stdin.on('data',d=>{b+=d;let i;while((i=b.indexOf('\\n'))>=0){const m=JSON.parse(b.slice(0,i));b=b.slice(i+1)
if(m.type==='control_request')out({type:'control_response',response:{subtype:'success',request_id:m.request_id,response:{commands:[],models:[]}}})
if(m.type==='user'){const t=m.message.content.at(-1).text;if(t.endsWith('die'))process.exit(3);out({type:'assistant',message:{id:'m'+Math.random(),role:'assistant',content:[{type:'text',text:'echo:'+t}]}});out({type:'result',subtype:'success',num_turns:1})}}})
process.stdin.on('end',()=>process.exit(0))`

describe('SideChats', () => {
  let dir: string
  beforeEach(async () => void (dir = await mkdtemp(join(tmpdir(), 'stag-side-'))))
  afterEach(() => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  const owner = {} as never

  async function make() {
    const cli = join(dir, 'cli.js')
    await writeFile(cli, FAKE)
    // spawnSpec gọi thẳng file chạy: dùng .cmd để chạy script bằng node.
    const cmd = join(dir, 'claude.cmd')
    await writeFile(cmd, `@"${process.execPath}" "${cli}"\r\n`)
    const events: ChatEventBody[] = []
    const context = vi.fn(async () => ({ agent: { id: 'a', name: 'Lead', permissionMode: 'default' } as never, kind: 'claude' as const, cwd: dir, command: cmd, env: process.env, model: { model: '', effort: '' } }))
    const forgetAgy = vi.fn(async () => {})
    const side = new SideChats({ context, busy: () => false, emit: (_o, _id, e) => events.push(e), agyHome: async () => ({ env: {}, dispose: () => {} }), forgetAgy, forksFile: () => join(dir, 'forks.json') })
    return { side, events, context, forgetAgy }
  }
  const text = (side: InstanceType<typeof SideChats>): string => JSON.stringify(side.snapshot('a').items)

  it('hai câu liền nhau chung một nhánh; tin hiện đúng chữ đã gõ', async () => {
    const { side, context } = await make()
    await Promise.all([side.send('a', owner, { text: 'một' }), side.send('a', owner, { text: 'hai' })])
    await vi.waitFor(() => expect(text(side).match(/echo:/g)).toHaveLength(2), 8000)
    expect(context).toHaveBeenCalledTimes(1)
    expect(side.snapshot('a').items.filter((i) => i.kind === 'user').map((i) => (i as { text: string }).text)).toEqual(['một', 'hai'])
    side.close('a')
  })

  it('đóng rồi thì không còn gì, tiến trình cũ không ghi vào tab mới', async () => {
    const { side, events } = await make()
    await side.send('a', owner, { text: 'một' })
    side.close('a', owner)
    expect(events.at(-1)).toMatchObject({ type: 'reset', items: [] })
    const n = events.length
    await new Promise((r) => setTimeout(r, 700))
    expect(events).toHaveLength(n)
    expect(side.snapshot('a').items).toEqual([])
  })

  it('CLI chết: câu sau mở nhánh mới và giữ hội thoại đang hiện', async () => {
    const { side, context } = await make()
    await side.send('a', owner, { text: 'die' })
    await vi.waitFor(() => expect(side.snapshot('a').state.phase).toBe('off'), 8000)
    await side.send('a', owner, { text: 'lại' })
    await vi.waitFor(() => expect(text(side)).toContain('echo:'), 8000)
    expect(context).toHaveBeenCalledTimes(2)
    expect(text(side)).toContain('"die"')
    side.close('a')
  })

  it('mở app: xoá nhánh agy còn sót, lỗi thì để lần sau', async () => {
    const { side, forgetAgy } = await make()
    const file = join(dir, 'forks.json')
    await writeFile(file, JSON.stringify(['436173e7-2549-4292', '../x', 5]))
    forgetAgy.mockRejectedValueOnce(new Error('busy'))
    await side.sweep()
    expect(forgetAgy).toHaveBeenLastCalledWith(['436173e7-2549-4292'])
    expect(await readFile(file, 'utf8')).toContain('436173e7')
    await side.sweep()
    await vi.waitFor(() => expect(readFile(file, 'utf8')).rejects.toThrow())
  })

  it('hook agy: chỉ chặn trước khi chạy tool không phải đọc', async () => {
    const { side } = await make()
    expect(side.hook({ hook_event_name: 'PreToolUse', tool_name: 'Bash' } as never)).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny' } })
    expect(side.hook({ hook_event_name: 'PreToolUse', tool_name: 'Read' } as never)).toBeUndefined()
    expect(side.hook({ hook_event_name: 'Stop' } as never)).toBeUndefined()
  })
})
