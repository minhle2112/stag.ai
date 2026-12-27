import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  AGY_HOOK_EVENTS,
  AGY_STAG_HOOK,
  AgyHomes,
  agyArgs,
  agyConfigModel,
  agyConfigModelId,
  agyHookCommand,
  agyHookPayload,
  agyHookReply,
  agyHooks,
  agyLogin,
  agyModelArgs,
  agyModelParts,
  agyPermissionArgs,
  agyServersFromClaude,
  fitAgyEffort,
  sessionManifest,
  sessionSettings,
  isAgyHookEvent,
  mergeHooks,
  mergeMcpConfig,
  nearestAgyEffort,
  parseAgyModels,
  parseJsonc,
  removeHome,
  resolveAntigravity,
  stripJsonc
} from './antigravity'
import { reply } from './scopeGuard'

describe('agyArgs', () => {
  it('phiên mới: quyền + tham số người dùng, lời mở qua -i ở cuối', () => {
    expect(agyArgs({ permissionMode: 'acceptEdits', prompt: 'Start a new session.', userArgs: ['--model', 'm1'] })).toEqual([
      '--mode',
      'accept-edits',
      '--model',
      'm1',
      '-i',
      'Start a new session.'
    ])
  })
  it('tiếp tục phiên: --conversation <id>, không có lời mở', () => {
    expect(agyArgs({ permissionMode: 'default', resumeId: 'c-1', prompt: 'x' })).toEqual(['--conversation', 'c-1'])
    expect(agyArgs({ permissionMode: 'plan', settingsFile: 'C:/h/s.json', prompt: 'x' })).toEqual(['--settings', 'C:/h/s.json', '--mode', 'plan', '-i', 'x'])
    // Cài đặt riêng của phiên: quyền của người dùng giữ nguyên, thêm mcp(stag/*) một lần.
    expect(JSON.parse(sessionSettings(undefined))).toEqual({ permissions: { allow: ['mcp(stag/*)'] } })
    expect(JSON.parse(sessionSettings('{ /* c */ "trustedWorkspaces": ["x"], "permissions": {"allow": ["command(git status)"], "deny": ["command(rm)"]} }'))).toEqual({
      permissions: { allow: ['command(git status)', 'mcp(stag/*)'], deny: ['command(rm)'] }
    })
    expect(JSON.parse(sessionSettings('{"permissions": {"allow": ["mcp(stag/*)"]}}')).permissions.allow).toEqual(['mcp(stag/*)'])
    expect(JSON.parse(sessionSettings('{broken'))).toEqual({ permissions: { allow: ['mcp(stag/*)'] } })
  })
  it('mức quyền của app → --mode', () => {
    expect(agyPermissionArgs('default')).toEqual([])
    expect(agyPermissionArgs('acceptEdits')).toEqual(['--mode', 'accept-edits'])
    expect(agyPermissionArgs('auto')).toEqual(['--mode', 'auto'])
    expect(agyPermissionArgs('plan')).toEqual(['--mode', 'plan'])
  })
  it('toàn quyền = turbo của agy, qua --settings của phiên', () => {
    expect(agyPermissionArgs('fullAccess')).toEqual([])
    expect(JSON.parse(sessionSettings('{"agentMode": "plan", "permissions": {"deny": ["command(rm)"]}}', 'fullAccess'))).toEqual({
      agentMode: '',
      toolPermission: 'always-proceed',
      permissions: { allow: ['mcp(stag/*)'], deny: ['command(rm)'] }
    })
    for (const m of ['default', 'acceptEdits', 'auto', 'plan'] as const) expect(JSON.parse(sessionSettings(null, m))).not.toHaveProperty('toolPermission')
  })
  it('model / effort: rỗng = không thêm cờ', () => {
    expect(agyModelArgs({ model: '', effort: '' })).toEqual([])
    expect(agyModelArgs({ model: 'gemini-3-pro', effort: 'high' })).toEqual(['--model', 'gemini-3-pro', '--effort', 'high'])
  })
  it('id kèm mức lưu từ trước + mức chọn riêng: agy từ chối hai mức khác nhau → gửi model gốc', () => {
    expect(agyModelParts('gemini-4-carbon-low')).toEqual({ base: 'gemini-4-carbon', effort: 'low' })
    expect(agyModelParts('gemini-pro-orchestrator')).toEqual({ base: 'gemini-pro-orchestrator', effort: '' })
    expect(agyModelArgs({ model: 'gemini-4-carbon-low', effort: '' })).toEqual(['--model', 'gemini-4-carbon-low'])
    expect(agyModelArgs({ model: 'gemini-4-carbon-low', effort: 'high' })).toEqual(['--model', 'gemini-4-carbon', '--effort', 'high'])
  })
  it('--settings: quyền connector thêm vào quyền của người dùng', () => {
    const s = sessionSettings('{"permissions": {"ask": ["command(git push)"], "deny": ["command(rm)"]}}', 'default', { allow: ['mcp(gh/*)'], ask: ['mcp(gh/delete_repo)'] })
    expect(JSON.parse(s)).toEqual({ permissions: { allow: ['mcp(stag/*)', 'mcp(gh/*)'], ask: ['command(git push)', 'mcp(gh/delete_repo)'], deny: ['command(rm)'] } })
  })
})

describe('hook', () => {
  const url = 'http://127.0.0.1:4711/hook'
  it('lệnh curl: không có nháy (agy đổi nháy thành \\" qua cmd /c), token qua %VAR% của cmd, lỗi curl không chặn tool', () => {
    const c = agyHookCommand(url, 'PreToolUse')
    expect(c).toContain(` ${url}?agy=PreToolUse `)
    expect(c).not.toContain('"')
    expect(c).toContain('-H X-Stag-Token:%STAG_TOKEN%')
    expect(c).toContain('-H X-Stag-Agent:%STAG_AGENT_ID%')
    expect(c.endsWith('|| exit 0')).toBe(true)
    expect(() => agyHookCommand('http://h/a b', 'Stop')).toThrow()
    expect(() => agyHookCommand('http://h/hook?x=1&y=2', 'Stop')).toThrow()
    // Không tắt stdout: agy đọc câu trả lời JSON của hook.
    expect(c).not.toContain('-o NUL')
    expect(c).toContain('-m 300')
    expect(agyHookCommand(url, 'Stop')).toContain('-m 5')
  })
  it('hooks.json: PreToolUse / PostToolUse có matcher, sự kiện khác là danh sách phẳng', () => {
    const h = agyHooks(url) as Record<string, Array<Record<string, unknown>>>
    expect(Object.keys(h)).toEqual([...AGY_HOOK_EVENTS])
    expect(h.PreToolUse[0].matcher).toBe('*')
    expect((h.PreToolUse[0].hooks as Array<{ timeout: number }>)[0].timeout).toBe(310)
    expect(h.SessionStart[0].type).toBe('command')
    expect(h.SessionStart[0].matcher).toBeUndefined()
  })
  it('isAgyHookEvent', () => {
    expect(isAgyHookEvent('PreToolUse')).toBe(true)
    expect(isAgyHookEvent('Notification')).toBe(false)
    expect(isAgyHookEvent(null)).toBe(false)
  })

  const common = { conversationId: 'conv-1', workspacePaths: ['C:\\proj'], transcriptPath: 'C:\\x\\transcript.jsonl', modelName: 'auto' }
  it('sửa file → Write + file_path; id lần gọi = conversationId:stepIdx; transcriptPath → transcript_path', () => {
    const p = agyHookPayload('PreToolUse', { ...common, stepIdx: 7, toolCall: { name: 'write_to_file', args: { TargetFile: 'C:\\proj\\a.ts', CodeContent: 'x' } } })
    expect(p).toMatchObject({ hook_event_name: 'PreToolUse', session_id: 'conv-1', cwd: 'C:\\proj', tool_name: 'Write', tool_use_id: 'conv-1:7' })
    expect(p.tool_input?.file_path).toBe('C:\\proj\\a.ts')
    expect(p.transcript_path).toBe('C:\\x\\transcript.jsonl')
    expect(agyHookPayload('PostToolUse', { ...common, stepIdx: 2, toolCall: { name: 'replace_file_content', args: { AbsolutePath: 'file:///C:/proj/b.ts' } } }).tool_input?.file_path).toBe(
      'C:/proj/b.ts'
    )
  })
  it('run_command → Bash + command (+ cwd của lệnh)', () => {
    const p = agyHookPayload('PreToolUse', { ...common, stepIdx: 1, toolCall: { name: 'run_command', args: { CommandLine: 'rm a.ts', Cwd: 'C:\\proj\\sub' } } })
    expect(p).toMatchObject({ tool_name: 'Bash', cwd: 'C:\\proj\\sub' })
    expect(p.tool_input?.command).toBe('rm a.ts')
  })
  it('xem file → Read, ask_question → AskUserQuestion, tool khác giữ tên', () => {
    expect(agyHookPayload('PostToolUse', { ...common, toolCall: { name: 'view_file', args: { AbsolutePath: 'C:\\v\\n.md' } } })).toMatchObject({ tool_name: 'Read', tool_input: { file_path: 'C:\\v\\n.md' } })
    expect(agyHookPayload('PreToolUse', { ...common, toolCall: { name: 'ask_question', args: {} } }).tool_name).toBe('AskUserQuestion')
    // Tên thật của agy 1.5.2 (bắt được từ hook thật): write_file {Path}, call_mcp_tool {ServerName, ToolName, Arguments}.
    expect(agyHookPayload('PreToolUse', { ...common, stepIdx: 13, toolCall: { name: 'write_file', args: { Content: 'hi', Overwrite: true, Path: 'C:/proj/hello.txt' } } })).toMatchObject({
      tool_name: 'Write',
      tool_input: { file_path: 'C:/proj/hello.txt' }
    })
    expect(agyHookPayload('PreToolUse', { ...common, toolCall: { name: 'call_mcp_tool', args: { ServerName: 'stag', ToolName: 'task_start', Arguments: { title: 't' } } } })).toMatchObject({
      tool_name: 'mcp__stag__task_start',
      tool_input: { title: 't' }
    })
    expect(agyHookPayload('PreToolUse', { ...common, toolCall: { name: 'search_web', args: { q: 1 } } })).toMatchObject({ tool_name: 'search_web', tool_input: { q: 1 } })
  })
  it('PreInvocation → UserPromptSubmit; Stop vì người dùng huỷ → Interrupt', () => {
    expect(agyHookPayload('PreInvocation', { ...common, invocationNum: 1 }).hook_event_name).toBe('UserPromptSubmit')
    expect(agyHookPayload('Stop', { ...common, terminationReason: 'NO_TOOL_CALL' }).hook_event_name).toBe('Stop')
    expect(agyHookPayload('Stop', { ...common, terminationReason: 'USER_CANCELED' }).hook_event_name).toBe('Interrupt')
    expect(agyHookPayload('SessionStart', common)).toEqual({ hook_event_name: 'SessionStart', session_id: 'conv-1', transcript_path: 'C:\\x\\transcript.jsonl', cwd: 'C:\\proj' })
  })
  it('agent con (invoke_subagent): hội thoại chính giữ nguyên, Stop của nó không phải hết lượt', () => {
    // Hook thật của 1.6.4: agent con mang conversationId riêng + rootConversationId của hội thoại chính.
    const main = { conversationId: 'main-1', rootConversationId: 'main-1', workspacePaths: ['C:\\proj'], transcriptPath: 'C:\\x\\main-1.jsonl' }
    const sub = { ...main, conversationId: 'sub-1', transcriptPath: 'C:\\x\\sub-1.jsonl' }
    expect(agyHookPayload('Stop', { ...main, fullyIdle: false, terminationReason: 'NO_TOOL_CALL' })).toEqual({ hook_event_name: 'Stop', session_id: 'main-1', transcript_path: 'C:\\x\\main-1.jsonl', cwd: 'C:\\proj', fully_idle: false })
    expect(agyHookPayload('SessionStart', sub)).toEqual({ hook_event_name: 'SessionStart', session_id: 'main-1', agent_id: 'sub-1', cwd: 'C:\\proj' })
    expect(agyHookPayload('Stop', { ...sub, fullyIdle: true })).toMatchObject({ hook_event_name: 'SubagentStop', session_id: 'main-1', agent_id: 'sub-1' })
    expect(agyHookPayload('Stop', { ...sub, terminationReason: 'USER_CANCELED' }).hook_event_name).toBe('SubagentStop')
    // Khoá phạm vi vẫn xét; số bước đếm theo từng hội thoại nên id lần gọi lấy của agent con.
    expect(agyHookPayload('PreToolUse', { ...sub, stepIdx: 2, toolCall: { name: 'write_file', args: { Path: 'C:\\proj\\a.ts' } } })).toMatchObject({ session_id: 'main-1', tool_name: 'Write', tool_use_id: 'sub-1:2' })
  })
  it('tool MCP: tên máy chủ và tool tách riêng', () => {
    const p = agyHookPayload('PreToolUse', { ...common, toolCall: { name: 'call_mcp_tool', args: { ServerName: 'my__shop', ToolName: 'wipe', Arguments: {} } } })
    expect(p).toMatchObject({ tool_name: 'mcp__my__shop__wipe', mcp_call: { server: 'my__shop', tool: 'wipe' } })
    expect(agyHookPayload('PreToolUse', { ...common, toolCall: { name: 'run_command', args: { CommandLine: 'dir' } } })).not.toHaveProperty('mcp_call')
  })
  it('payload hỏng không ném', () => {
    expect(agyHookPayload('PreToolUse', null)).toMatchObject({ hook_event_name: 'PreToolUse', tool_name: '' })
    expect(agyHookPayload('PostToolUse', { toolCall: 'x' })).toMatchObject({ hook_event_name: 'PostToolUse', tool_name: '' })
  })
  it('câu trả lời của app → dạng agy', () => {
    expect(agyHookReply('PreToolUse', reply('ask', 'in scope of X'))).toEqual({ decision: 'ask', reason: 'in scope of X' })
    expect(agyHookReply('PreToolUse', reply('deny', 'no'))).toEqual({ decision: 'deny', reason: 'no' })
    // Không có ý kiến: null (hook không in gì) — agy coi {} là từ chối.
    expect(agyHookReply('PreToolUse', undefined)).toBeNull()
    expect(agyHookReply('PreToolUse', {})).toBeNull()
    expect(agyHookReply('Stop', reply('deny', 'no'))).toEqual({})
    // Cảnh báo cho model: chỉ PreInvocation nhận được.
    const note = { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: 'scope notice' } }
    expect(agyHookReply('PreInvocation', note)).toEqual({ injectSteps: [{ systemMessage: { systemMessage: 'scope notice' } }] })
    expect(agyHookReply('PreInvocation', undefined)).toEqual({})
    expect(agyHookReply('PreToolUse', note)).toBeNull()
  })
})

describe('JSONC + gộp cấu hình', () => {
  it('bỏ ghi chú và dấu phẩy thừa, giữ chuỗi có // và /*', () => {
    const text = '\uFEFF{\n // c\n "a": "http://x/*y*/", /* b */ "b": [1, 2,],\n}'
    expect(parseJsonc(text)).toEqual({ a: 'http://x/*y*/', b: [1, 2] })
    expect(stripJsonc('{"s": "a\\"//b"}')).toBe('{"s": "a\\"//b"}')
  })
  it('máy chủ dạng Claude → dạng agy (serverUrl)', () => {
    expect(
      agyServersFromClaude({
        web: { type: 'http', url: 'https://x/mcp', headers: { Authorization: 'Bearer ${T}' } },
        fs: { type: 'stdio', command: 'cmd', args: ['/c', 'npx', 'srv'], env: { K: '${K}' } }
      })
    ).toEqual({ web: { serverUrl: 'https://x/mcp', headers: { Authorization: 'Bearer ${T}' } }, fs: { command: 'cmd', args: ['/c', 'npx', 'srv'], env: { K: '${K}' } } })
  })
  it('máy chủ dạng Claude: thay ${TÊN} bằng giá trị thật (agy không tự thay), tên lạ giữ nguyên, không thay lồng', () => {
    const claude = {
      web: { type: 'http', url: '${U}', headers: { Authorization: 'Bearer ${T}', 'X-A': '${NOPE}', 'X-P': '${toString}' } },
      fs: { type: 'stdio', command: 'srv', args: ['--home', '${HOME_X}'], env: { K: '${K}', LOG: 'x' } }
    }
    expect(agyServersFromClaude(claude, { U: 'https://x/mcp?k=1', T: 'a$&b${K}', K: 'v' })).toEqual({
      web: { serverUrl: 'https://x/mcp?k=1', headers: { Authorization: 'Bearer a$&b${K}', 'X-A': '${NOPE}', 'X-P': '${toString}' } },
      fs: { command: 'srv', args: ['--home', '${HOME_X}'], env: { K: 'v', LOG: 'x' } }
    })
    // Bản truyền vào không bị sửa.
    expect(claude.fs.env.K).toBe('${K}')
  })
  it('skills.json của phiên: thêm exclude, đổi ~/ thành home thật, giữ phần của người dùng', () => {
    const user = '{ "entries": [{ "path": "~/my-skills", "exclude": ["x"] }, { "path": "tools/skills" }], "exclude": ["old"], }'
    expect(JSON.parse(sessionManifest(user, 'C:\\Users\\me', ['a', 'old']).json!)).toEqual({
      entries: [{ path: 'C:/Users/me/my-skills', exclude: ['x'] }, { path: 'tools/skills' }],
      exclude: ['old', 'a']
    })
    expect(sessionManifest(null, 'C:/Users/me')).toEqual({ json: null, error: null })
    expect(JSON.parse(sessionManifest(null, 'C:/Users/me', ['a']).json!)).toEqual({ exclude: ['a'] })
    const bad = sessionManifest('{ nope', 'C:/Users/me', ['a'])
    expect(bad.error).toBeTruthy()
    expect(JSON.parse(bad.json!)).toEqual({ exclude: ['a'] })
  })
  it('mcp_config.json: giữ máy chủ + khoá khác của người dùng, bỏ máy chủ bị tắt, bản của app thắng khi trùng tên', () => {
    const user = '{ "mcpServers": { "gh": {"command":"gh"}, "off": {"command":"x"}, "stag": {"command":"old"} }, // note\n "x": 1, }'
    const m = mergeMcpConfig(user, { stag: { serverUrl: 'http://h/mcp' } }, ['off'])
    expect(m.error).toBeNull()
    expect(m.userServers).toEqual(['gh'])
    expect(JSON.parse(m.json)).toEqual({ x: 1, mcpServers: { gh: { command: 'gh' }, stag: { serverUrl: 'http://h/mcp' } } })
  })
  it('mcp_config.json hỏng / không có: chỉ máy chủ của app, báo lỗi', () => {
    expect(JSON.parse(mergeMcpConfig(null, { stag: {} }).json)).toEqual({ mcpServers: { stag: {} } })
    const bad = mergeMcpConfig('{ nope', { stag: {} })
    expect(bad.error).toBeTruthy()
    expect(JSON.parse(bad.json)).toEqual({ mcpServers: { stag: {} } })
  })
  it('hooks.json: giữ hook của người dùng, thêm hook tên riêng của app', () => {
    const h = mergeHooks('{"mine": {"Stop": [{"command": "a"}]}}', { Stop: [] })
    expect(JSON.parse(h.json)).toEqual({ mine: { Stop: [{ command: 'a' }] }, [AGY_STAG_HOOK]: { Stop: [] } })
  })
})

describe('kiểm tra CLI', () => {
  it('agy models chưa đăng nhập', () => {
    const out = 'Fetching available models...\nError: Please sign in to view available models. Launch the CLI without arguments to sign in.'
    expect(agyLogin(out, false).state).toBe('out')
  })
  it('agy models có danh sách → đã đăng nhập', () => {
    expect(agyLogin('Fetching available models...\ngemini-3-pro  Gemini 3 Pro\n', true).state).toBe('in')
    expect(agyLogin('Fetching available models...\n', true).state).toBe('unknown')
  })
  it('đọc danh sách model: bảng, gạch đầu dòng, JSON, bỏ tiêu đề / dòng thông báo', () => {
    const table = 'Fetching available models...\nNAME            DESCRIPTION\ngemini-3-pro    Gemini 3 Pro (default)\nclaude-sonnet-4.5  Claude Sonnet 4.5\n'
    expect(parseAgyModels(table).map((m) => [m.id, m.label])).toEqual([
      ['gemini-3-pro', 'Gemini 3 Pro'],
      ['claude-sonnet-4.5', 'Claude Sonnet 4.5']
    ])
    expect(parseAgyModels('* gemini-3-flash\n- gpt-oss-120b\n').map((m) => m.id)).toEqual(['gemini-3-flash', 'gpt-oss-120b'])
    expect(parseAgyModels('gemini-3-pro Gemini 3 Pro').map((m) => m.id)).toEqual(['gemini-3-pro'])
    expect(parseAgyModels('[{"id":"g1","displayName":"G One"},"g2"]').map((m) => [m.id, m.label])).toEqual([
      ['g1', 'G One (g1)'],
      ['g2', 'g2']
    ])
    expect(parseAgyModels('Error: Please sign in')).toEqual([])
    expect(parseAgyModels('gemini-3-pro')[0].efforts).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
  })
  // Đầu ra thật của `agy models` 1.6.4 (rút gọn).
  const real = [
    'Fetching available models...',
    'gemini-4-neon-high\tGemini Neon (High)',
    'gemini-4-neon-xhigh\tGemini Neon (XHigh)',
    'gemini-4-neon-low\tGemini Neon (Low)',
    'gemini-4-carbon-medium\tGemini Carbon (Medium)',
    'gemini-4-carbon-high\tGemini Carbon (High)',
    'gemini-4-carbon-low\tGemini Carbon (Low)',
    'gemini-pro-orchestrator-neon\tOrchestrator (Neon)',
    'gemini-pro-orchestrator\tOrchestrator (Carbon)'
  ].join('\n')
  it('agy 1.6: gộp các mức suy nghĩ của một model, model không nhận mức nào thì đánh dấu', () => {
    expect(parseAgyModels(real)).toEqual([
      { id: 'gemini-4-neon', label: 'Gemini Neon', efforts: ['low', 'high', 'xhigh'] },
      { id: 'gemini-4-carbon', label: 'Gemini Carbon', efforts: ['low', 'medium', 'high'] },
      { id: 'gemini-pro-orchestrator-neon', label: 'Orchestrator (Neon)', efforts: [], noEffort: true },
      { id: 'gemini-pro-orchestrator', label: 'Orchestrator (Carbon) (gemini-pro-orchestrator)', efforts: [], noEffort: true }
    ])
  })
  it('mức suy nghĩ model không nhận: hạ xuống mức gần nhất thay vì để agy thoát', () => {
    const models = parseAgyModels(real)
    expect(fitAgyEffort({ model: 'gemini-4-carbon', effort: 'max' }, models)).toBe('high')
    expect(fitAgyEffort({ model: 'gemini-4-carbon-low', effort: 'xhigh' }, models)).toBe('high')
    expect(fitAgyEffort({ model: 'gemini-4-neon', effort: 'xhigh' }, models)).toBe('xhigh')
    expect(fitAgyEffort({ model: 'gemini-pro-orchestrator', effort: 'low' }, models)).toBe('')
    expect(fitAgyEffort({ model: '', effort: 'max' }, models)).toBe('xhigh')
    // Không chọn model: phiên chạy bằng model trong cài đặt agy của người dùng.
    expect(fitAgyEffort({ model: '', effort: 'xhigh' }, models, 'gemini-4-carbon')).toBe('high')
    expect(fitAgyEffort({ model: '', effort: 'high' }, models, 'gemini-pro-orchestrator')).toBe('')
    expect(fitAgyEffort({ model: 'gemini-4-neon', effort: 'xhigh' }, models, 'gemini-4-carbon')).toBe('xhigh')
    // Model lạ / chưa có danh sách: giữ nguyên.
    expect(fitAgyEffort({ model: 'my-custom', effort: 'max' }, models)).toBe('max')
    expect(fitAgyEffort({ model: 'gemini-4-carbon', effort: 'max' }, [])).toBe('max')
  })
  it('mức gần nhất: không cần danh sách theo thứ tự, thấp hơn hết thì lấy mức thấp nhất', () => {
    expect(nearestAgyEffort('xhigh', ['high', 'low'])).toBe('high')
    expect(nearestAgyEffort('low', ['high', 'medium'])).toBe('medium')
    expect(nearestAgyEffort('la', ['high'])).toBe('la')
  })
  it('settings.json ghi tên hiển thị của model → id', () => {
    const models = parseAgyModels(real)
    const id = (n: string | null) => agyConfigModelId(n, models)
    expect(id('Gemini 4 Carbon (Medium)')).toBe('gemini-4-carbon')
    expect(id('Gemini Neon (XHigh)')).toBe('gemini-4-neon')
    expect(id('gemini-4-neon-high')).toBe('gemini-4-neon')
    expect(id('Orchestrator (Carbon)')).toBe('gemini-pro-orchestrator')
    expect(id('Orchestrator (Neon)')).toBe('gemini-pro-orchestrator-neon')
    expect(id('Gemini 5 Krypton')).toBeNull()
    expect(id(null)).toBeNull()
    // Hai phiên bản cùng dòng: tên thiếu số thì không đoán.
    expect(agyConfigModelId('Gemini Neon', parseAgyModels('gemini-4-neon-low\tN4\ngemini-5-neon-low\tN5'))).toBeNull()
  })
  it('model trong settings.json của người dùng', () => {
    expect(agyConfigModel('{"model": "gemini-3-pro"}')).toBe('gemini-3-pro')
    expect(agyConfigModel('{"model": {"name": "m2"}, // c\n}')).toBe('m2')
    expect(agyConfigModel('{}')).toBeNull()
    expect(agyConfigModel(null)).toBeNull()
    expect(agyConfigModel('{bad')).toBeNull()
  })
})

describe('trên đĩa', () => {
  let dir: string
  beforeEach(async () => {
    dir = await fs.mkdtemp(join(tmpdir(), 'stag-agy-'))
  })
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('resolveAntigravity: PATH trước, rồi %LOCALAPPDATA%\\agy\\bin (bộ cài chỉ sửa PATH của User)', async () => {
    const local = join(dir, 'local')
    await fs.mkdir(join(local, 'agy', 'bin'), { recursive: true })
    await fs.writeFile(join(local, 'agy', 'bin', 'agy.exe'), '')
    expect(await resolveAntigravity({ PATH: join(dir, 'nothing'), LOCALAPPDATA: local })).toBe(join(local, 'agy', 'bin', 'agy.exe'))
    const onPath = join(dir, 'p')
    await fs.mkdir(onPath)
    await fs.writeFile(join(onPath, 'agy.exe'), '')
    expect(await resolveAntigravity({ PATH: onPath, LOCALAPPDATA: local })).toBe(join(onPath, 'agy.exe'))
    await expect(resolveAntigravity({ PATH: '', LOCALAPPDATA: join(dir, 'none') })).rejects.toThrow()
  })

  it('AgyHomes: dựng home của phiên (luật, MCP, hook ghép), junction về bản thật, dọn không đụng bản thật', async () => {
    const real = join(dir, 'real', '.gemini')
    await fs.mkdir(join(real, 'antigravity', 'conversations'), { recursive: true })
    await fs.writeFile(join(real, 'antigravity', 'conversations', 'c1.pb'), 'keep')
    await fs.mkdir(join(real, 'antigravity-cli'), { recursive: true })
    await fs.writeFile(join(real, 'antigravity-cli', 'settings.json'), '{}')
    await fs.mkdir(join(real, 'config', 'projects'), { recursive: true })
    await fs.writeFile(join(real, 'config', 'projects', 'p.json'), 'keep')
    await fs.writeFile(join(real, 'config', 'mcp_config.json'), '{"mcpServers": {"gh": {"command": "gh"}, "off": {"command": "x"}}}')
    await fs.writeFile(join(real, 'config', 'hooks.json'), '{"mine": {"Stop": [{"command": "a"}]}}')
    await fs.writeFile(join(real, 'config', 'skills.json'), '[]')
    await fs.writeFile(join(real, 'GEMINI.md'), 'USER RULES')
    await fs.mkdir(join(real, 'other-app'))
    await fs.writeFile(join(real, 'other-app', 'f'), 'keep')

    const homes = new AgyHomes(join(dir, 'sessions'), () => real, () => join(dir, 'real'))
    const h = await homes.prepare('s-1', { rules: 'STAG RULES', servers: { stag: { serverUrl: 'http://h/mcp' } }, deniedServers: ['off'], hookUrl: 'http://h/hook' })
    const gem = join(h.home, '.gemini')
    expect(h.env.USERPROFILE).toBe(h.home)
    expect(h.warnings).toEqual([])
    const rules = await fs.readFile(join(gem, 'GEMINI.md'), 'utf8')
    expect(rules.startsWith('STAG RULES')).toBe(true)
    expect(rules).toContain('USER RULES')
    expect(JSON.parse(await fs.readFile(join(gem, 'config', 'mcp_config.json'), 'utf8')).mcpServers).toEqual({ gh: { command: 'gh' }, stag: { serverUrl: 'http://h/mcp' } })
    const hooks = JSON.parse(await fs.readFile(join(gem, 'config', 'hooks.json'), 'utf8'))
    expect(Object.keys(hooks)).toEqual(['mine', AGY_STAG_HOOK])
    // Hội thoại, thư mục con của config, thư mục khác: junction (đọc / ghi vào bản thật).
    expect((await fs.lstat(join(gem, 'antigravity'))).isSymbolicLink()).toBe(true)
    expect(await fs.readFile(join(gem, 'antigravity', 'conversations', 'c1.pb'), 'utf8')).toBe('keep')
    expect((await fs.lstat(join(gem, 'antigravity-cli'))).isSymbolicLink()).toBe(true)
    expect(await fs.readFile(join(gem, 'antigravity-cli', 'settings.json'), 'utf8')).toBe('{}')
    expect((await fs.lstat(join(gem, 'config', 'projects'))).isSymbolicLink()).toBe(true)
    expect((await fs.lstat(join(gem, 'other-app'))).isSymbolicLink()).toBe(true)
    // File của config: bản chép.
    expect((await fs.lstat(join(gem, 'config', 'skills.json'))).isFile()).toBe(true)

    await homes.clean('s-1')
    await expect(fs.stat(h.home)).rejects.toThrow()
    expect(await fs.readFile(join(real, 'antigravity', 'conversations', 'c1.pb'), 'utf8')).toBe('keep')
    expect(await fs.readFile(join(real, 'antigravity-cli', 'settings.json'), 'utf8')).toBe('{}')
    expect(await fs.readFile(join(real, 'config', 'projects', 'p.json'), 'utf8')).toBe('keep')
    expect(await fs.readFile(join(real, 'other-app', 'f'), 'utf8')).toBe('keep')
    expect(await fs.readFile(join(real, 'config', 'mcp_config.json'), 'utf8')).toContain('"off"')
  })

  it('AgyHomes: chưa có ~/.gemini → tạo antigravity + antigravity-cli thật, cấu hình chỉ có của app', async () => {
    const real = join(dir, 'fresh', '.gemini')
    const homes = new AgyHomes(join(dir, 'sessions'), () => real, () => join(dir, 'fresh'))
    const h = await homes.prepare('s-2', { rules: 'R', servers: { stag: {} }, hookUrl: 'http://h/hook' })
    expect((await fs.stat(join(real, 'antigravity-cli'))).isDirectory()).toBe(true)
    expect((await fs.stat(join(real, 'antigravity'))).isDirectory()).toBe(true)
    expect(await fs.readFile(join(h.home, '.gemini', 'GEMINI.md'), 'utf8')).toBe('R')
    await homes.cleanAll()
    await expect(fs.stat(h.home)).rejects.toThrow()
    expect((await fs.stat(join(real, 'antigravity-cli'))).isDirectory()).toBe(true)
  })

  it('AgyHomes: skill bị tắt không vào phiên, thư mục thật và junction của người dùng giữ nguyên', async () => {
    const home = join(dir, 'u')
    const real = join(home, '.gemini')
    const skill = async (p: string): Promise<void> => {
      await fs.mkdir(p, { recursive: true })
      await fs.writeFile(join(p, 'SKILL.md'), 'keep')
    }
    await skill(join(real, 'skills', 'one'))
    await skill(join(real, 'skills', 'two'))
    await skill(join(real, 'config', 'skills', 'two'))
    await skill(join(real, 'antigravity-cli', 'skills', 'two'))
    await skill(join(home, '.agents', 'skills', 'linked'))
    await fs.symlink(join(home, '.agents', 'skills', 'linked'), join(real, 'skills', 'linked'), 'junction')

    const homes = new AgyHomes(join(dir, 'sessions'), () => real, () => home)
    const base = { rules: 'R', servers: {}, hookUrl: 'http://h/hook' }
    const plain = await homes.prepare('s-3', base)
    expect((await fs.lstat(join(plain.home, '.gemini', 'skills'))).isSymbolicLink()).toBe(true)
    expect(await fs.readFile(join(plain.home, '.agents', 'skills', 'linked', 'SKILL.md'), 'utf8')).toBe('keep')
    await expect(fs.stat(join(plain.home, '.gemini', 'config', 'skills.json'))).rejects.toThrow()

    const h = await homes.prepare('s-3', { ...base, deniedSkills: ['two'] })
    const gem = join(h.home, '.gemini')
    expect((await fs.readdir(join(gem, 'skills'))).sort()).toEqual(['linked', 'one'])
    expect(await fs.readFile(join(gem, 'skills', 'linked', 'SKILL.md'), 'utf8')).toBe('keep')
    expect(JSON.parse(await fs.readFile(join(gem, 'config', 'skills.json'), 'utf8'))).toEqual({ exclude: ['two'] })
    // antigravity-cli trỏ nguyên về bản thật nên agy vẫn thấy skill này: dặn trong luật phiên.
    expect(await fs.readFile(join(gem, 'GEMINI.md'), 'utf8')).toContain('turned off these skills for you: two.')

    await homes.clean('s-3')
    await expect(fs.stat(h.home)).rejects.toThrow()
    for (const p of [join(real, 'skills', 'one'), join(real, 'skills', 'two'), join(real, 'skills', 'linked'), join(real, 'config', 'skills', 'two'), join(home, '.agents', 'skills', 'linked')])
      expect(await fs.readFile(join(p, 'SKILL.md'), 'utf8')).toBe('keep')
    await expect(fs.stat(join(real, 'config', 'skills.json'))).rejects.toThrow()
  })

  it('AgyHomes: id phiên lạ bị từ chối', async () => {
    const homes = new AgyHomes(join(dir, 'sessions'), () => join(dir, 'g'))
    expect(() => homes.dir('..\\x')).toThrow()
  })

  it('removeHome: gỡ junction, không xoá gì trong đích', async () => {
    const target = join(dir, 'target')
    await fs.mkdir(join(target, 'sub'), { recursive: true })
    await fs.writeFile(join(target, 'sub', 'f.txt'), 'keep')
    const box = join(dir, 'box', 'deep')
    await fs.mkdir(box, { recursive: true })
    await fs.symlink(target, join(box, 'link'), 'junction')
    await removeHome(join(dir, 'box'))
    await expect(fs.stat(join(dir, 'box'))).rejects.toThrow()
    expect(await fs.readFile(join(target, 'sub', 'f.txt'), 'utf8')).toBe('keep')
    await removeHome(join(dir, 'missing'))
  })
})
