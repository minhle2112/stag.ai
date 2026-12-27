import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { AdapterService, claudeLogin, codexConfigModel, codexLogin, codexModels, compactArgs, compactEnv, independentSessionEnv, modelArgs, runCli } from './adapters'
import { codexArgs } from './codex'

describe('modelArgs', () => {
  it('trống → không thêm cờ', () => {
    expect(modelArgs('claude', { model: '', effort: '' })).toEqual([])
    expect(modelArgs('codex', { model: '', effort: '' })).toEqual([])
  })

  it('Claude: --model / --effort; Codex: -m / model_reasoning_effort (chuỗi TOML)', () => {
    expect(modelArgs('claude', { model: 'opus', effort: 'high' })).toEqual(['--model', 'opus', '--effort', 'high'])
    expect(modelArgs('codex', { model: 'gpt-5.6-terra', effort: 'xhigh' })).toEqual(['-m', 'gpt-5.6-terra', '-c', 'model_reasoning_effort="xhigh"'])
  })

  it('Antigravity: --model / --effort như agy --help', () => {
    expect(modelArgs('antigravity', { model: '', effort: '' })).toEqual([])
    expect(modelArgs('antigravity', { model: 'gemini-3-pro', effort: 'max' })).toEqual(['--model', 'gemini-3-pro', '--effort', 'max'])
  })
})

describe('codexArgs + tham số người dùng', () => {
  const base = { rules: 'r', mcpUrl: 'http://x/mcp', hookUrl: 'http://x/hook', permissionMode: 'default' as const }

  it('đứng trước lời mở (lời mở phải là tham số cuối)', () => {
    const args = codexArgs({ ...base, prompt: 'Start', userArgs: ['-m', 'gpt-5.6-terra'] })
    expect(args.slice(-4)).toEqual(['-m', 'gpt-5.6-terra', '--', 'Start'])
  })

  it('resume: vẫn có tham số người dùng, không có lời mở', () => {
    const args = codexArgs({ ...base, resumeId: 'abc', prompt: 'Start', userArgs: ['--foo'] })
    expect(args.slice(0, 2)).toEqual(['resume', 'abc'])
    expect(args.at(-1)).toBe('--foo')
  })
})

describe('trạng thái đăng nhập', () => {
  it('claude auth status --json', () => {
    expect(claudeLogin('{"loggedIn":true,"authMethod":"claude.ai","subscriptionType":"max","email":"a@b.c"}')).toEqual({
      state: 'in',
      detail: 'claude.ai · gói max · a@b.c'
    })
    expect(claudeLogin('{"loggedIn":false}')).toEqual({ state: 'out', detail: 'Chưa đăng nhập' })
    expect(claudeLogin('error: unknown command').state).toBe('unknown')
  })

  it('codex login status', () => {
    expect(codexLogin('Logged in using ChatGPT\n')).toEqual({ state: 'in', detail: 'ChatGPT' })
    expect(codexLogin('Logged in using an API key - sk-***\n')).toEqual({ state: 'in', detail: 'an API key - sk-***' })
    expect(codexLogin('\nNot logged in\n')).toEqual({ state: 'out', detail: 'Chưa đăng nhập' })
    expect(codexLogin('boom').state).toBe('unknown')
  })
})

describe('cấu hình Codex của người dùng', () => {
  it('model ở đầu config.toml, bỏ qua model trong bảng con', () => {
    expect(codexConfigModel('model = "gpt-5.6-terra"\n[profiles.x]\nmodel = "o3"')).toBe('gpt-5.6-terra')
    expect(codexConfigModel('[windows]\nsandbox = "x"\n[profiles.x]\nmodel = "o3"')).toBeNull()
    expect(codexConfigModel('')).toBeNull()
  })

  it('models_cache.json: chỉ model hiện trong danh sách, kèm mức suy nghĩ', () => {
    const json = JSON.stringify({
      models: [
        { slug: 'gpt-6-luna', display_name: 'GPT-6-Luna', visibility: 'list', supported_reasoning_levels: [{ effort: 'low' }, { effort: 'max' }] },
        { slug: 'gpt-reserve', display_name: 'Reserve', visibility: 'hide', supported_reasoning_levels: [] },
        { slug: 'x-mini', display_name: 'X Mini', visibility: 'list' }
      ]
    })
    expect(codexModels(json)).toEqual([
      { id: 'gpt-6-luna', label: 'GPT-6-Luna', efforts: ['low', 'max'] },
      { id: 'x-mini', label: 'X Mini (x-mini)', efforts: [] }
    ])
    expect(codexModels('not json')).toEqual([])
  })
})

describe('independentSessionEnv', () => {
  it('bỏ dấu phiên con, giữ cấu hình người dùng', () => {
    const env = independentSessionEnv({ CLAUDECODE: '1', CLAUDE_CODE_ENTRYPOINT: 'x', CLAUDE_CODE_USE_BEDROCK: '1', PATH: 'p' })
    expect(env).toEqual({ CLAUDE_CODE_USE_BEDROCK: '1', PATH: 'p' })
  })
})

describe('runCli (nút Kiểm tra)', () => {
  it.runIf(process.platform === 'win32')('đường dẫn .cmd chạy được qua cmd.exe (không còn spawn EINVAL)', async () => {
    const dir = await fs.mkdtemp(join(tmpdir(), 'stag cli '))
    const cmd = join(dir, 'fake cli.cmd')
    await fs.writeFile(cmd, '@echo fake 1.2.3 %*\r\n')
    const r = await runCli(cmd, ['--version'], process.env)
    expect(r.ok).toBe(true)
    expect(r.out.trim()).toBe('fake 1.2.3 "--version"')
    await fs.rm(dir, { recursive: true, force: true })
  })
})

describe('supportsFlag', () => {
  it.runIf(process.platform === 'win32')('theo --help, đúng cả tên cờ; hỏi một lần cho mỗi bản của file chạy', async () => {
    const dir = await fs.mkdtemp(join(tmpdir(), 'stag-help-'))
    const cmd = join(dir, 'cli.cmd')
    const svc = new AdapterService({} as never)
    await fs.writeFile(cmd, '@echo   --forward-subagent-text-old, --print\r\n')
    expect(await svc.supportsFlag(cmd, '--forward-subagent-text', process.env)).toBe(false)
    expect(await svc.supportsFlag(cmd, '--print', process.env)).toBe(true)
    // CLI cập nhật (giờ sửa file đổi): hỏi lại.
    await fs.writeFile(cmd, '@echo   --forward-subagent-text  Forward\r\n')
    await fs.utimes(cmd, new Date(), new Date(Date.now() + 5000))
    expect(await svc.supportsFlag(cmd, '--forward-subagent-text', process.env)).toBe(true)
    expect(await svc.supportsFlag(join(dir, 'khong-co.exe'), '--print', process.env)).toBe(false)
    await fs.rm(dir, { recursive: true, force: true })
  })
})

describe('Antigravity: mức suy nghĩ hợp với model', () => {
  it.runIf(process.platform === 'win32')('không chọn model: theo model trong cài đặt agy của người dùng', async () => {
    const dir = await fs.mkdtemp(join(tmpdir(), 'stag-agy-check-'))
    vi.stubEnv('USERPROFILE', dir)
    try {
      await fs.mkdir(join(dir, '.gemini', 'antigravity-cli'), { recursive: true })
      await fs.writeFile(join(dir, '.gemini', 'antigravity-cli', 'settings.json'), '{"model": "Gemini 4 Carbon (Medium)"}')
      await fs.writeFile(join(dir, 'models.txt'), 'gemini-4-neon-xhigh\tGemini Neon (XHigh)\r\ngemini-4-carbon-low\tGemini Carbon (Low)\r\ngemini-4-carbon-high\tGemini Carbon (High)\r\n')
      const cmd = join(dir, 'agy.cmd')
      await fs.writeFile(cmd, `@echo %* | findstr models >nul && type "${join(dir, 'models.txt')}" || echo 1.6.4\r\n`)
      const svc = new AdapterService({
        get: () => ({ app: { adapters: { antigravity: { path: cmd, env: '', extraArgs: '' } } } }),
        modelFor: () => ({ model: '', effort: 'xhigh' }),
        compactFor: () => 0
      } as never)
      const agent = { id: 'a', workspaceId: 'w' }
      expect(svc.launchArgs('antigravity', agent)).toEqual(['--effort', 'xhigh'])
      expect(await svc.check('antigravity')).toMatchObject({ configModel: 'Gemini 4 Carbon (Medium)', configModelId: 'gemini-4-carbon', login: { state: 'in' } })
      expect(svc.launchArgs('antigravity', agent)).toEqual(['--effort', 'high'])
    } finally {
      vi.unstubAllEnvs()
      await fs.rm(dir, { recursive: true, force: true })
    }
  })
})

describe('tự nén: compactArgs / compactEnv', () => {
  it('mỗi CLI một cách; 0 = không truyền gì', () => {
    expect(compactArgs('codex', 200_000)).toEqual(['-c', 'model_auto_compact_token_limit=200000'])
    expect(compactEnv('claude', 200_000)).toEqual({ CLAUDE_CODE_AUTO_COMPACT_WINDOW: '200000' })
    expect(compactEnv('antigravity', 200_000)).toEqual({ AGY_CLI_AUTO_COMPACT_OVERRIDE: '200000' })
    expect(compactArgs('claude', 200_000)).toEqual([])
    expect(compactEnv('codex', 200_000)).toEqual({})
    for (const id of ['claude', 'codex', 'antigravity'] as const) {
      expect(compactArgs(id, 0)).toEqual([])
      expect(compactEnv(id, 0)).toEqual({})
    }
  })
})
