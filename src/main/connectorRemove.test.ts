import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { goneInherited, removalOf, removeInherited } from './connectors'

let dir: string
let cwd: string
let env: NodeJS.ProcessEnv
const put = (rel: string, data: unknown): void => {
  mkdirSync(join(dir, rel, '..'), { recursive: true })
  writeFileSync(join(dir, rel), typeof data === 'string' ? data : JSON.stringify(data, null, 2))
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stag-rm-'))
  cwd = join(dir, 'shop')
  mkdirSync(cwd)
  env = { CLAUDE_CONFIG_DIR: join(dir, 'claude'), CODEX_HOME: join(dir, 'codex') }
})
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }))

describe('gỡ máy chủ MCP khỏi máy: gỡ bằng cách nào', () => {
  it('Claude: phạm vi đang dùng, plugin, tài khoản; máy chủ CLI tự kèm thì không', async () => {
    put('claude/.claude.json', { mcpServers: { a: {}, b: {} }, projects: { [cwd]: { mcpServers: { b: {} } } } })
    put('shop/.mcp.json', { mcpServers: { c: {} } })
    put('claude/plugins/installed_plugins.json', {
      plugins: { 'chat@one': [{ scope: 'user' }], 'dup@one': [{ scope: 'user' }], 'dup@two': [{ scope: 'user' }], 'other@one': [{ scope: 'project', projectPath: 'C:/khac' }] }
    })
    const how = (n: string): ReturnType<typeof removalOf> => removalOf('claude', n, cwd, env)
    expect(await how('a')).toEqual({ type: 'config', scope: 'user' })
    expect(await how('b')).toEqual({ type: 'config', scope: 'local' })
    expect(await how('c')).toEqual({ type: 'config', scope: 'project' })
    expect(await how('plugin:chat:srv')).toMatchObject({ type: 'plugin', id: 'chat@one', scope: 'user' })
    // Hai kho cùng có, hoặc cài cho dự án khác: không đoán.
    expect(await how('plugin:dup:srv')).toBeNull()
    expect(await how('plugin:other:srv')).toBeNull()
    expect(await how('claude.ai Gmail')).toEqual({ type: 'account' })
    expect(await how('claude-in-chrome')).toBeNull()
    await expect(removeInherited('claude', 'claude.ai Gmail', 'x', cwd, env)).rejects.toThrow('claude.ai Gmail')
  })

  it('Codex: chỉ máy chủ trong config.toml của người dùng', async () => {
    put('codex/config.toml', '[mcp_servers.mine]\ncommand = "x"\n')
    put('shop/.codex/config.toml', '[mcp_servers.proj]\ncommand = "x"\n')
    expect(await removalOf('codex', 'mine', cwd, env)).toEqual({ type: 'config' })
    expect(await removalOf('codex', 'proj', cwd, env)).toBeNull()
  })

  it('lệnh gỡ hỏng → báo lỗi, cấu hình còn nguyên', async () => {
    put('claude/.claude.json', { mcpServers: { a: {} } })
    await expect(removeInherited('claude', 'a', join(dir, 'khong-co.exe'), cwd, env)).rejects.toThrow('claude mcp remove')
    expect(await removalOf('claude', 'a', cwd, env)).not.toBeNull()
  })
})

describe('máy chủ đã gỡ ngoài app: chỉ kết luận khi chắc chắn', () => {
  const gone = (names: string[], listed: string[] | null): Promise<string[]> => goneInherited('claude', names, listed, [cwd], env)

  it('Claude: không còn ở phạm vi nào → đã gỡ; còn ở thư mục khác / tự kèm → giữ', async () => {
    put('claude/.claude.json', { mcpServers: { u: {} }, projects: { 'C:/khac': { mcpServers: { l: {} } } } })
    put('shop/.mcp.json', { mcpServers: { p: {} } })
    put('claude/plugins/installed_plugins.json', { plugins: { 'chat@one': [{ scope: 'project', projectPath: 'C:/khac' }] } })
    const names = ['blender', 'u', 'l', 'p', 'claude-in-chrome', 'plugin:chat:srv', 'plugin:old:srv', 'claude.ai Canva', 'claude.ai Gmail']
    expect(await gone(names, ['claude.ai Gmail'])).toEqual(['blender', 'plugin:old:srv', 'claude.ai Canva'])
    // Không thấy connector claude.ai nào (mất mạng), hoặc chưa quét: không kết luận về chúng.
    expect(await gone(names, ['u'])).toEqual(['blender', 'plugin:old:srv'])
    expect(await gone(names, null)).toEqual(['blender', 'plugin:old:srv'])
  })

  it('file cấu hình thiếu / hỏng, thư mục không mở được → không bỏ gì', async () => {
    expect(await gone(['blender'], [])).toEqual([])
    put('claude/.claude.json', '{ hong')
    expect(await gone(['blender'], [])).toEqual([])
    put('claude/.claude.json', {})
    expect(await gone(['blender'], [])).toEqual(['blender'])
    expect(await goneInherited('claude', ['blender'], [], [cwd, join(dir, 'o-mang')], env)).toEqual([])
    put('shop/.mcp.json', '{ hong')
    expect(await gone(['blender'], [])).toEqual([])
  })

  it('Codex: còn trong config.toml của dự án → giữ', async () => {
    put('shop/.codex/config.toml', '[mcp_servers.proj]\ncommand = "x"\n')
    expect(await goneInherited('codex', ['proj', 'cu', 'plug'], ['plug'], [cwd], env)).toEqual(['cu'])
  })
})

describe('gỡ máy chủ của Antigravity', () => {
  const file = (): string => join(dir, '.gemini/config/mcp_config.json')
  beforeEach(() => (env = { ...env, USERPROFILE: dir, HOME: dir, GEMINI_DIR: join(dir, '.gemini') }))

  it('chỉ bỏ đúng mục đó; có ghi chú thì không sửa', async () => {
    put('.gemini/config/mcp_config.json', { mcpServers: { a: { command: 'x' }, b: { command: 'y' } }, other: 1 })
    await removeInherited('antigravity', 'a', '', cwd, env)
    expect(JSON.parse(readFileSync(file(), 'utf8'))).toEqual({ mcpServers: { b: { command: 'y' } }, other: 1 })
    const noted = '{\n  // ghi chú\n  "mcpServers": { "b": { "command": "y" } }\n}'
    writeFileSync(file(), noted)
    await expect(removeInherited('antigravity', 'b', '', cwd, env)).rejects.toThrow('mcp_config.json')
    expect(readFileSync(file(), 'utf8')).toBe(noted)
  })
})
