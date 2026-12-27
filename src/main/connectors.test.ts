import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { emptyConnector } from '@shared/connectors'
import type { Connector } from '@shared/types'
import {
  agyConnectorPermissions,
  agyConnectorServers,
  claudeConfigs,
  claudeServers,
  claudeSettingsExtra,
  codexConnectorArgs,
  codexServerNames,
  connectorEnv,
  inheritedConfig,
  parseAgyMcpConfig,
  parseClaudeMcpList,
  parseCodexMcpList,
  scanInherited,
  windowsCommand
} from './connectors'

const stdio = (id: string, patch: Partial<Connector> = {}): Connector => ({ ...emptyConnector(id), command: 'npx', args: ['-y', 'pkg'], ...patch })
const http = (id: string, patch: Partial<Connector> = {}): Connector => ({ ...emptyConnector(id), transport: 'http', url: 'https://x/mcp', ...patch })
const secrets: Record<string, string> = { GH: 'ghp_1', API: 'k-2', OTHER: 'o' }
const get = (n: string): string | undefined => secrets[n]

describe('Antigravity', () => {
  it('connector: bí mật viết thẳng (agy không thay biến), tool bị chặn → disabledTools', () => {
    const list = [
      stdio('gh', { env: { GITHUB_TOKEN: { secret: 'GH' }, LOG: { value: 'x' } }, toolPolicy: { drop: 'block', read: 'allow' } }),
      http('web', { bearerSecret: 'API', headers: { 'X-K': { secret: 'OTHER', prefix: 'p=' } } })
    ]
    expect(agyConnectorServers(list, {}, connectorEnv(list, get))).toEqual({
      gh: { command: 'npx', args: ['-y', 'pkg'], env: { GITHUB_TOKEN: 'ghp_1', LOG: 'x' }, disabledTools: ['drop'] },
      web: { serverUrl: 'https://x/mcp', headers: { 'X-K': 'p=o', Authorization: 'Bearer k-2' } }
    })
  })
  it('quyền tool connector', () => {
    expect(agyConnectorPermissions([stdio('a', { approval: 'allow', toolPolicy: { rm: 'ask', ls: 'allow', no: 'block' } }), http('b', { toolPolicy: { get: 'allow', put: 'ask' } })])).toEqual({
      allow: ['mcp(a/*)', 'mcp(b/get)'],
      ask: ['mcp(a/rm)']
    })
  })
  const config = `{
    // ghi chú
    "mcpServers": {
      "one": { "command": "node", "args": ["C:\\\\srv\\\\x.js", "--path", "C:\\\\data", "--api-key", "s3cret", "TOKEN=s3cret", "--header", "Authorization: Bearer s3cret", "ghp_s3cret"], "disabled": true, "env": { "KEY": "s3cret" } },
      "two": { "disabled": false, "headers": { "Authorization": "Bearer s3cret" }, "serverUrl": "https://u:s3cret@h.test/mcp?key=s3cret" },
      "three": { "url": "http://127.0.0.1:9/mcp" },
      "broken": {},
    },
  }`
  it('mcp_config.json: tắt / bật, url hoặc serverUrl, không lộ bí mật', () => {
    const list = parseAgyMcpConfig(config)
    expect(list.map((s) => [s.key, s.source, s.target, s.copyable])).toEqual([
      ['antigravity:one', 'antigravity', 'node C:\\srv\\x.js --path C:\\data --api-key ••• TOKEN=••• --header Authorization:••• •••', true],
      ['antigravity:two', 'antigravity', 'https://h.test/mcp?…', true],
      ['antigravity:three', 'antigravity', 'http://127.0.0.1:9/mcp', true]
    ])
    expect(JSON.stringify(list)).not.toContain('s3cret')
    expect(list[0].status).not.toBe(list[1].status)
  })
  it('quét / chép đọc thẳng file, không chạy agy', async () => {
    const home = mkdtempSync(join(tmpdir(), 'stag-agy-mcp-'))
    const env = { USERPROFILE: home }
    expect(await scanInherited('antigravity', '', home, env)).toMatchObject({ runtime: 'antigravity', servers: [], error: null })
    mkdirSync(join(home, '.gemini', 'config'), { recursive: true })
    const file = join(home, '.gemini', 'config', 'mcp_config.json')
    writeFileSync(file, '')
    expect(await scanInherited('antigravity', '', home, env)).toMatchObject({ servers: [], error: null })
    writeFileSync(file, config)
    expect((await scanInherited('antigravity', '', home, env)).servers).toHaveLength(3)
    expect(await inheritedConfig('antigravity', 'two', '', home, env)).toEqual({ type: 'http', url: 'https://u:s3cret@h.test/mcp?key=s3cret', headers: { Authorization: 'Bearer s3cret' } })
    expect(await inheritedConfig('antigravity', 'one', '', home, env)).toMatchObject({ command: 'node', env: { KEY: 's3cret' } })
    expect(await inheritedConfig('antigravity', 'toString', '', home, env)).toBeNull()
    writeFileSync(file, '{ nope')
    expect((await scanInherited('antigravity', '', home, env)).error).toContain('mcp_config.json')
  })
})

describe('connectorEnv', () => {
  it('stdio: biến KEY; http: STAG_SECRET_<TÊN> (bearer) và STAG_HDR_<ID>_<HEADER> (cả tiền tố)', () => {
    const env = connectorEnv(
      [
        stdio('a', { env: { GITHUB_TOKEN: { secret: 'GH' }, LOG: { value: 'x' } } }),
        http('b', { bearerSecret: 'API', headers: { 'X-K': { secret: 'OTHER' }, Authorization: { secret: 'GH', prefix: 'Token token=' } } })
      ],
      get
    )
    expect(env).toEqual({ GITHUB_TOKEN: 'ghp_1', STAG_SECRET_API: 'k-2', STAG_HDR_B_X_K: 'o', STAG_HDR_B_AUTHORIZATION: 'Token token=ghp_1' })
  })
  it('thiếu bí mật / trùng biến khác giá trị → lỗi', () => {
    expect(() => connectorEnv([http('b', { bearerSecret: 'NOPE' })], get)).toThrow(/cần bí mật NOPE/)
    expect(() => connectorEnv([stdio('a', { env: { T: { secret: 'GH' } } }), stdio('c', { env: { T: { secret: 'API' } } })], get)).toThrow(/cùng đặt biến T/)
    // Cùng biến, cùng giá trị: được.
    expect(connectorEnv([stdio('a', { env: { T: { secret: 'GH' } } }), stdio('c', { env: { T: { secret: 'GH' } } })], get)).toEqual({ T: 'ghp_1' })
  })
})

describe('claudeServers', () => {
  it('bí mật thành ${…}, lệnh đã bọc cmd /c', () => {
    const out = claudeServers(
      [stdio('a', { env: { GITHUB_TOKEN: { secret: 'GH' }, LOG: { value: 'x' } } }), http('b', { bearerSecret: 'API', headers: { 'X-T': { value: 't' } } })],
      { a: { command: 'cmd', args: ['/c', 'npx', '-y', 'pkg'] } }
    )
    expect(out).toEqual({
      a: { type: 'stdio', command: 'cmd', args: ['/c', 'npx', '-y', 'pkg'], env: { GITHUB_TOKEN: '${GITHUB_TOKEN}', LOG: 'x' } },
      b: { type: 'http', url: 'https://x/mcp', headers: { 'X-T': 't', Authorization: 'Bearer ${STAG_SECRET_API}' } }
    })
    expect(JSON.stringify(out)).not.toContain('ghp_1')
  })
})

describe('claudeSettingsExtra', () => {
  it('quyền tool + tắt máy chủ có sẵn', () => {
    const extra = claudeSettingsExtra({
      servers: [
        stdio('a', { approval: 'allow', toolPolicy: { del: 'block', send: 'ask' } }),
        stdio('b', { toolPolicy: { read: 'allow', write: 'ask' } })
      ],
      denied: { claude: ['claude.ai Canva'], codex: ['x'], antigravity: [] }
    })
    expect(extra).toEqual({
      allow: ['mcp__a', 'mcp__b__read'],
      ask: ['mcp__a__send'],
      deny: ['mcp__a__del'],
      deniedMcpServers: [{ serverName: 'claude.ai Canva' }]
    })
  })
})

describe('codexConnectorArgs', () => {
  it('stdio + http + tắt máy chủ có sẵn, không lộ bí mật', () => {
    const args = codexConnectorArgs(
      {
        servers: [
          stdio('a', { env: { GITHUB_TOKEN: { secret: 'GH' }, LOG: { value: 'x' } }, approval: 'allow', toolPolicy: { del: 'block', send: 'ask', 'we.ird': 'ask' } }),
          http('b', { bearerSecret: 'API', headers: { 'X-K': { secret: 'OTHER' }, 'X-T': { value: 't' } }, toolPolicy: { read: 'allow' } })
        ],
        denied: { claude: [], codex: ['old', 'bad name'], antigravity: [] }
      },
      { a: { command: 'cmd', args: ['/c', 'npx', '-y', 'pkg'] } },
      new Set(['old', 'bad name'])
    )
    const c = args.filter((_, i) => i % 2 === 1)
    expect(args.filter((_, i) => i % 2 === 0).every((x) => x === '-c')).toBe(true)
    expect(c).toEqual([
      'mcp_servers.a.command="cmd"',
      'mcp_servers.a.args=["/c","npx","-y","pkg"]',
      'mcp_servers.a.env={"LOG"="x"}',
      'mcp_servers.a.env_vars=["GITHUB_TOKEN"]',
      'mcp_servers.a.default_tools_approval_mode="approve"',
      'mcp_servers.a.disabled_tools=["del"]',
      'mcp_servers.a.tools.send.approval_mode="prompt"',
      'mcp_servers.b.url="https://x/mcp"',
      'mcp_servers.b.bearer_token_env_var="STAG_SECRET_API"',
      'mcp_servers.b.http_headers={"X-T"="t"}',
      'mcp_servers.b.env_http_headers={"X-K"="STAG_HDR_B_X_K"}',
      'mcp_servers.b.tools.read.approval_mode="approve"',
      'mcp_servers.old.enabled=false'
    ])
  })

  it('biến mang bí mật: lệnh shell của Codex nhận rỗng (shell_environment_policy.set), giá trị không lên dòng lệnh', () => {
    const servers = [stdio('a', { env: { GITHUB_TOKEN: { secret: 'GH' } } }), http('b', { bearerSecret: 'API' })]
    const env = connectorEnv(servers, get)
    const args = codexConnectorArgs({ servers, denied: { claude: [], codex: [], antigravity: [] } }, {}, new Set(), env)
    expect(args).toContain('shell_environment_policy.set.GITHUB_TOKEN=""')
    expect(args).toContain('shell_environment_policy.set.STAG_SECRET_API=""')
    expect(args.join(' ')).not.toMatch(/ghp_1|k-2/)
  })
})

describe('codexServerNames', () => {
  it('đọc tên bảng mcp_servers', () => {
    const toml = ['model = "x"', '[mcp_servers.alpha]', 'command = "a"', '[mcp_servers.alpha.env]', 'K = "v"', '[mcp_servers."with.dot"]', "[ mcp_servers . 'q' ]", '[other]'].join('\n')
    expect(codexServerNames(toml)).toEqual(['alpha', 'with.dot', 'q'])
  })
  it('không tắt máy chủ không có trong config.toml', () => {
    expect(codexConnectorArgs({ servers: [], denied: { claude: [], codex: ['ghost', 'real'], antigravity: [] } }, {}, new Set(['real']))).toEqual(['-c', 'mcp_servers.real.enabled=false'])
  })
})

describe('windowsCommand', () => {
  it('.cmd / .bat trong PATH → cmd /c; .exe giữ nguyên; ngoài Windows giữ nguyên', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stag-conn-'))
    writeFileSync(join(dir, 'tool.cmd'), '@echo off')
    writeFileSync(join(dir, 'real.exe'), '')
    const env = { PATH: dir }
    expect(await windowsCommand('tool', ['-x'], dir, env, 'win32')).toEqual({ command: 'cmd', args: ['/c', 'tool', '-x'] })
    expect(await windowsCommand('real', ['-x'], dir, env, 'win32')).toEqual({ command: 'real', args: ['-x'] })
    expect(await windowsCommand('C:\\a\\b.bat', [], dir, env, 'win32')).toEqual({ command: 'cmd', args: ['/c', 'C:\\a\\b.bat'] })
    expect(await windowsCommand('tool', [], dir, env, 'linux')).toEqual({ command: 'tool', args: [] })
  })
})

describe('máy chủ có sẵn', () => {
  it('đọc claude mcp list', () => {
    const out = [
      'Checking MCP server health…',
      '',
      'claude.ai Canva: https://mcp.canva.com/mcp - ✔ Connected',
      'claude.ai Supermetrics: https://mcp.supermetrics.com/mcp - ! Needs authentication',
      'plugin:expo:expo: npx -y expo-mcp - ✗ Failed to connect',
      'tiled: node C:/x/tiled - mcp.js - ✔ Connected',
      'dummy: node -e 1 - ⏸ Pending approval (run `claude` to approve)'
    ].join('\n')
    const list = parseClaudeMcpList(out, { user: {}, local: { tiled: {} }, project: { dummy: {} } })
    expect(list.map((s) => [s.name, s.source, s.target, s.status, s.copyable])).toEqual([
      ['claude.ai Canva', 'claude.ai', 'https://mcp.canva.com/mcp', 'Connected', false],
      ['claude.ai Supermetrics', 'claude.ai', 'https://mcp.supermetrics.com/mcp', 'Needs authentication', false],
      ['plugin:expo:expo', 'plugin', 'npx -y expo-mcp', 'Failed to connect', false],
      ['tiled', 'local', 'node C:/x/tiled - mcp.js', 'Connected', true],
      ['dummy', 'project', 'node -e 1', 'Pending approval (run `claude` to approve)', true]
    ])
    expect(list[0].key).toBe('claude:claude.ai Canva')
  })
  it('đọc codex mcp list --json', () => {
    const list = parseCodexMcpList(
      JSON.stringify([
        { name: 'h', enabled: true, transport: { type: 'streamable_http', url: 'https://e/mcp' } },
        { name: 't', enabled: false, transport: { type: 'stdio', command: 'node', args: ['x.js'] } }
      ])
    )
    expect(list.map((s) => [s.key, s.target, s.status])).toEqual([
      ['codex:h', 'https://e/mcp', 'Bật trong config.toml'],
      ['codex:t', 'node x.js', 'Đã tắt trong config.toml']
    ])
    expect(parseCodexMcpList('not json')).toEqual([])
  })
  it('claudeConfigs: user / local (theo thư mục) / .mcp.json', async () => {
    const home = mkdtempSync(join(tmpdir(), 'stag-home-'))
    const proj = mkdtempSync(join(tmpdir(), 'stag-proj-'))
    writeFileSync(
      join(home, '.claude.json'),
      JSON.stringify({ mcpServers: { u: { command: 'a' } }, projects: { [proj.replace(/\\/g, '/').toUpperCase()]: { mcpServers: { l: { command: 'b' } } } } })
    )
    writeFileSync(join(proj, '.mcp.json'), JSON.stringify({ mcpServers: { p: { command: 'c' } } }))
    const c = await claudeConfigs(proj, home)
    expect(Object.keys(c.user)).toEqual(['u'])
    expect(Object.keys(c.local)).toEqual(['l'])
    expect(Object.keys(c.project)).toEqual(['p'])
  })
})
