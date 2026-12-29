import { describe, expect, it } from 'vitest'
import { browserToolsOn, normalizeAdapters, normalizeBrowser, normalizeOrigin, normalizeScope, resolveScope, normalizeGeneral, normalizeCompact, normalizeMemory, normalizeOverrides, normalizeSettings, normalizeVoice, parseEnv, patchApp, patchOverrides, parseTokens, resolveCompact, resolveModel, splitArgs, tokensText } from './settings'
import { DEFAULT_ADAPTERS, DEFAULT_GENERAL, DEFAULT_SETTINGS, DEFAULT_VOICE, type Settings } from './types'

describe('normalizeCompact', () => {
  it('thiếu / sai kiểu → 400k; số kẹp trong khoảng, 0 giữ nguyên', () => {
    expect(normalizeCompact(undefined)).toEqual({ tokens: 400_000 })
    expect(normalizeCompact({ tokens: '200000' })).toEqual({ tokens: 400_000 })
    expect(normalizeCompact({ tokens: 0 })).toEqual({ tokens: 0 })
    expect(normalizeCompact({ tokens: 200_000 })).toEqual({ tokens: 200_000 })
    expect(normalizeCompact({ tokens: 5000 })).toEqual({ tokens: 100_000 })
    expect(normalizeCompact({ tokens: 9e9 })).toEqual({ tokens: 2_000_000 })
  })
})

describe('parseTokens / tokensText', () => {
  it('đọc các cách viết thường gặp', () => {
    for (const v of ['200k', '200K', ' 200 k ', '200000', '200.000', '200,000', '200', '0.2M', '0,2m']) expect(parseTokens(v), v).toBe(200_000)
    expect(parseTokens('1M')).toBe(1_000_000)
    expect(parseTokens('')).toBe(0)
  })
  it('sai / ngoài khoảng → null', () => {
    for (const v of ['abc', '50k', '99999', '3M', '-200k', '200kk', '0']) expect(parseTokens(v), v).toBeNull()
  })
  it('đi rồi về không đổi số', () => {
    for (const n of [0, 100_000, 150_500, 200_000, 1_000_000, 1_500_000, 1_250_000, 123_456]) expect(parseTokens(tokensText(n)), String(n)).toBe(n)
    expect(tokensText(200_000)).toBe('200k')
    expect(tokensText(1_000_000)).toBe('1M')
  })
})

describe('normalizeGeneral', () => {
  it('rỗng → mặc định', () => {
    expect(normalizeGeneral(undefined)).toEqual(DEFAULT_GENERAL)
  })

  it('kẹp số, bỏ giá trị lạ, cắt khoảng trắng đường dẫn', () => {
    const g = normalizeGeneral({
      zoom: 400,
      terminalFontSize: 3,
      closeAction: 'minimize',
      projectsDir: '  D:/code  ',
      notifySound: false
    })
    expect(g.zoom).toBe(150)
    expect(g.terminalFontSize).toBe(9)
    expect(g.closeAction).toBe('quit')
    expect(g.projectsDir).toBe('D:/code')
    expect(g.notifySound).toBe(false)
  })
})

describe('normalizeSettings', () => {
  it('file bản 1 (chỉ có bàn giao phiên, đã bỏ) → mặc định bản 2', () => {
    const s = normalizeSettings({ autoHandoff: false, handoffPercent: 70 })
    expect(s.version).toBe(2)
    expect(s.app.compact).toEqual({ tokens: 400_000 })
    expect(s.app).not.toHaveProperty('handoff')
    expect(s.app.general).toEqual(DEFAULT_GENERAL)
    expect(s.workspaces).toEqual({})
    expect(s.agents).toEqual({})
  })

  it('file rỗng / hỏng kiểu → mặc định', () => {
    expect(normalizeSettings(undefined)).toEqual(DEFAULT_SETTINGS)
    // Settings cũ (chưa có Antigravity) → mặc định; giá trị của nó được đọc và lọc như các CLI khác.
    expect(normalizeSettings({ version: 2, app: { adapters: { claude: {} } } }).app.adapters.antigravity).toEqual(DEFAULT_ADAPTERS.antigravity)
    expect(normalizeSettings({ version: 2, app: { adapters: { antigravity: { enabled: false, model: 'gemini-3-pro', effort: 'max' } } } }).app.adapters.antigravity).toMatchObject({
      enabled: false,
      model: 'gemini-3-pro',
      effort: 'max'
    })
    expect(normalizeSettings({ version: 2, app: 'x', workspaces: [1], agents: null })).toEqual(DEFAULT_SETTINGS)
  })

  it('bản 2: giữ ghi đè hợp lệ, bỏ ghi đè rỗng / sai', () => {
    const s = normalizeSettings({
      version: 2,
      app: { general: { zoom: 125 }, compact: { tokens: 300_000 }, handoff: { handoffPercent: 61 } },
      workspaces: { w1: { compact: { tokens: 200_000 } }, w2: { compact: {} }, w3: { handoff: { autoHandoff: false } } },
      agents: { a1: { compact: { tokens: 0, junk: 1 } } }
    })
    expect(s.app.general.zoom).toBe(125)
    expect(s.app.compact).toEqual({ tokens: 300_000 })
    expect(s.workspaces).toEqual({ w1: { compact: { tokens: 200_000 } } })
    expect(s.agents).toEqual({ a1: { compact: { tokens: 0 } } })
  })
})

describe('normalizeOverrides', () => {
  it('rỗng → null (theo cấp trên), số kẹp', () => {
    expect(normalizeOverrides(null)).toBeNull()
    expect(normalizeOverrides({ compact: {} })).toBeNull()
    expect(normalizeOverrides({ compact: { tokens: 5 } })).toEqual({ compact: { tokens: 100_000 } })
  })
})

describe('patchApp', () => {
  it('chỉ đổi trường có mặt, vẫn chuẩn hoá', () => {
    const app = patchApp(DEFAULT_SETTINGS.app, { general: { zoom: 10 }, compact: { tokens: 200_000 } })
    expect(app.general).toEqual({ ...DEFAULT_GENERAL, zoom: 70 })
    expect(app.compact).toEqual({ tokens: 200_000 })
  })
})

describe('tự nén mặc định 400k', () => {
  const file = (compact: unknown, rev?: number): unknown => ({ version: 2, scopeRev: 1, permRev: 1, ...(rev ? { compactRev: rev } : {}), app: { compact }, agents: { a: { compact: { tokens: 0 } }, b: { compact: { tokens: 600_000 } } } })
  it('0 của bản trước chuyển một lần; số đã chọn, ghi đè từng agent và 0 chọn lại sau đó thì giữ', () => {
    const s = normalizeSettings(file({ tokens: 0 }))
    expect(s.app.compact.tokens).toBe(400_000)
    expect(s.compactRev).toBe(1)
    expect([s.agents.a.compact?.tokens, s.agents.b.compact?.tokens]).toEqual([0, 600_000])
    expect(normalizeSettings(file({ tokens: 250_000 })).app.compact.tokens).toBe(250_000)
    expect(normalizeSettings(file({ tokens: 0 }, 1)).app.compact.tokens).toBe(0)
  })
})

describe('resolveCompact', () => {
  const s: Settings = {
    ...DEFAULT_SETTINGS,
    app: { ...DEFAULT_SETTINGS.app, compact: { tokens: 400_000 } },
    workspaces: { w1: { compact: { tokens: 300_000 } } },
    agents: { a1: { compact: { tokens: 0 } }, a2: { compact: { tokens: 150_000 } } }
  }

  it('app → workspace → agent, cấp sau thắng (0 = về mặc định của CLI)', () => {
    expect(resolveCompact(s, 'w2', 'a9')).toBe(400_000)
    expect(resolveCompact(s, 'w1', null)).toBe(300_000)
    expect(resolveCompact(s, 'w1', 'a1')).toBe(0)
    expect(resolveCompact(s, 'w1', 'a2')).toBe(150_000)
  })
})

describe('adapters', () => {
  it('thiếu → mặc định; shell ô Terminal cũ (general.terminalShell của S0) được chuyển sang', () => {
    const s = normalizeSettings({ version: 2, app: { general: { terminalShell: 'gitbash' } } })
    expect(s.app.adapters.terminal).toEqual({ enabled: true, shell: 'gitbash' })
    expect(s.app.adapters.claude).toEqual(DEFAULT_ADAPTERS.claude)
    expect('terminalShell' in s.app.general).toBe(false)
    // Đã có shell ở adapter thì bỏ qua giá trị cũ.
    const t = normalizeSettings({ version: 2, app: { general: { terminalShell: 'gitbash' }, adapters: { terminal: { shell: 'cmd' } } } })
    expect(t.app.adapters.terminal.shell).toBe('cmd')
  })

  it('bỏ model / mức suy nghĩ / quyền sai dạng, tham số thêm thành một dòng', () => {
    const app = patchApp(DEFAULT_SETTINGS.app, {
      adapters: { claude: { model: 'claude-opus-5-5[1m]', effort: 'High!', defaultPermission: 'yolo' as never, extraArgs: '--a\n--b' } }
    })
    expect(app.adapters.claude.model).toBe('claude-opus-5-5[1m]')
    expect(app.adapters.claude.effort).toBe('')
    expect(app.adapters.claude.defaultPermission).toBe('fullAccess')
    expect(app.adapters.claude.extraArgs).toBe('--a --b')
    expect(patchApp(app, { adapters: { claude: { model: 'rm -rf /' } } }).adapters.claude.model).toBe('claude-opus-5-5[1m]')
    expect(app.adapters.codex).toEqual(DEFAULT_ADAPTERS.codex)
    // Toàn quyền chỉ có ở Codex và Antigravity.
    // Agent mới mặc định toàn quyền; mức người dùng đã lưu thì giữ.
    for (const id of ['claude', 'codex', 'antigravity'] as const) expect(normalizeAdapters({})[id].defaultPermission).toBe('fullAccess')
    expect(normalizeAdapters({ claude: { defaultPermission: 'auto' } }).claude.defaultPermission).toBe('auto')
    const full = patchApp(app, { adapters: { claude: { defaultPermission: 'fullAccess' }, codex: { defaultPermission: 'fullAccess' }, antigravity: { defaultPermission: 'fullAccess' } } })
    expect(full.adapters.claude.defaultPermission).toBe('fullAccess')
    expect(full.adapters.codex.defaultPermission).toBe('fullAccess')
    expect(full.adapters.antigravity.defaultPermission).toBe('fullAccess')
    expect(normalizeAdapters(full.adapters).antigravity.defaultPermission).toBe('fullAccess')
  })

  it('ghi đè model theo workspace / agent, chỉ CLI đã biết', () => {
    expect(normalizeOverrides({ models: { claude: { model: 'sonnet' }, gemini: { model: 'x' }, codex: { effort: 'BAD' } } })).toEqual({
      models: { claude: { model: 'sonnet' } }
    })
    const s: Settings = {
      ...DEFAULT_SETTINGS,
      app: { ...DEFAULT_SETTINGS.app, adapters: { ...DEFAULT_ADAPTERS, claude: { ...DEFAULT_ADAPTERS.claude, model: 'opus', effort: 'high' } } },
      workspaces: { w1: { models: { claude: { model: 'sonnet' } } } },
      agents: { a1: { models: { claude: { effort: 'low' } } } }
    }
    expect(resolveModel(s, 'claude', 'w2', null)).toEqual({ model: 'opus', effort: 'high' })
    expect(resolveModel(s, 'claude', 'w1', 'a1')).toEqual({ model: 'sonnet', effort: 'low' })
    expect(resolveModel(s, 'codex', 'w1', 'a1')).toEqual({ model: '', effort: '' })
  })

  it('patchOverrides: thay từng mục, null bỏ mục, không đụng mục khác', () => {
    const cur = { compact: { tokens: 200_000 }, models: { codex: { model: 'gpt-5.6-terra' } } }
    expect(patchOverrides(cur, { compact: null })).toEqual({ models: { codex: { model: 'gpt-5.6-terra' } } })
    expect(patchOverrides(cur, { models: { claude: { model: 'opus' } } })).toEqual({ compact: { tokens: 200_000 }, models: { claude: { model: 'opus' } } })
    expect(patchOverrides({ compact: { tokens: 200_000 } }, { compact: null })).toBeNull()
  })
})

describe('splitArgs', () => {
  it('tách theo khoảng trắng, giữ nội dung trong nháy', () => {
    expect(splitArgs('')).toEqual([])
    expect(splitArgs('  --verbose   --add-dir "C:\\My Docs\\x"  ')).toEqual(['--verbose', '--add-dir', 'C:\\My Docs\\x'])
    expect(splitArgs('-c model="o3" ""')).toEqual(['-c', 'model=o3', ''])
    expect(splitArgs('--say \\"hi\\"')).toEqual(['--say', '"hi"'])
  })
})

describe('parseEnv', () => {
  it('đọc TÊN=giá trị, bỏ ghi chú, báo dòng sai và biến của app', () => {
    const r = parseEnv('# ghi chú\nFOO=1\n\n BAR = a=b \nnot valid\nSTAG_TOKEN=x\n=1')
    expect(r.vars).toEqual({ FOO: '1', BAR: 'a=b' })
    expect(r.errors).toEqual(['Dòng 5: cần dạng TÊN=giá trị', 'Dòng 6: STAG_TOKEN do app tự đặt, không đổi được', 'Dòng 7: cần dạng TÊN=giá trị'])
  })
})

describe('khoá phạm vi + trình duyệt (S5)', () => {
  it('chuẩn hoá: mặc định, bỏ giá trị lạ, origin gọn', () => {
    expect(normalizeScope({})).toEqual({ mode: 'warn', guessShell: true, exempt: [] })
    expect(normalizeScope({ mode: 'nope', guessShell: 1, exempt: [' docs/** ', '', 'docs/**', 3] })).toEqual({ mode: 'warn', guessShell: true, exempt: ['docs/**'] })
    expect(normalizeBrowser({})).toEqual({ homePage: '', searchEngine: 'google', agentTools: true, externalPages: 'ask', allowedOrigins: [], keepCookies: false })
    const b = normalizeBrowser({ homePage: 'localhost:5173/app', searchEngine: 'bing', externalPages: 'deny', allowedOrigins: ['github.com', 'https://github.com/x', 'ftp://a', 'http://10.0.0.2:8080/'] })
    expect(b).toMatchObject({ homePage: 'https://localhost:5173/app', searchEngine: 'bing', externalPages: 'deny', allowedOrigins: ['https://github.com', 'http://10.0.0.2:8080'] })
    expect(normalizeBrowser({ homePage: 'javascript:alert(1)' }).homePage).toBe('')
    expect(normalizeBrowser({ homePage: 'http://127.0.0.1:3000' }).homePage).toBe('http://127.0.0.1:3000')
    expect(normalizeOrigin('  ')).toBeNull()
    expect(normalizeOrigin('https://bad host')).toBeNull()
    expect(normalizeOrigin('[::1]:8080')).toBe('https://[::1]:8080')
  })

  it('đọc file cũ không có scope / browser → mặc định; patchApp sửa từng trường', () => {
    const s = normalizeSettings({ version: 2, app: {} })
    expect(s.app.scope).toEqual(DEFAULT_SETTINGS.app.scope)
    expect(s.app.browser).toEqual(DEFAULT_SETTINGS.app.browser)
    const app = patchApp(s.app, { scope: { mode: 'block' }, browser: { keepCookies: true } })
    expect(app.scope).toEqual({ mode: 'block', guessShell: true, exempt: [] })
    expect(app.browser.keepCookies).toBe(true)
    expect(app.browser.agentTools).toBe(true)
  })

  it("file cũ có mode 'ask' (mặc định cũ) → chuyển một lần sang 'warn'; chọn lại 'ask' hay đang 'block' thì giữ", () => {
    const old = normalizeSettings({ version: 2, app: { scope: { mode: 'ask', exempt: ['docs/**'] } } })
    expect(old.app.scope).toEqual({ mode: 'warn', guessShell: true, exempt: ['docs/**'] })
    expect(normalizeSettings({ ...old, app: patchApp(old.app, { scope: { mode: 'ask' } }) }).app.scope.mode).toBe('ask')
    expect(normalizeSettings({ version: 2, app: { scope: { mode: 'block' } } }).app.scope.mode).toBe('block')
  })

  it("file cũ có quyền chọn sẵn 'default' (mặc định cũ) → chuyển một lần sang toàn quyền; mức tự chọn hay chọn lại 'default' thì giữ", () => {
    const old = normalizeSettings({ version: 2, app: { adapters: { claude: { defaultPermission: 'auto' }, codex: { defaultPermission: 'default' }, antigravity: {} } } })
    expect([old.app.adapters.claude, old.app.adapters.codex, old.app.adapters.antigravity].map((a) => a.defaultPermission)).toEqual(['auto', 'fullAccess', 'fullAccess'])
    const again = normalizeSettings({ ...old, app: patchApp(old.app, { adapters: { codex: { defaultPermission: 'default' } } }) })
    expect(again.app.adapters.codex.defaultPermission).toBe('default')
  })

  it('ghi đè theo cấp: mode agent → workspace → app, exempt cộng dồn; tool trình duyệt bật / tắt theo cấp', () => {
    const s = normalizeSettings({
      version: 2,
      scopeRev: 1,
      app: { scope: { mode: 'ask', exempt: ['*.lock'] }, browser: { agentTools: true } },
      workspaces: { w1: { scope: { mode: 'warn', exempt: ['docs/**'], bogus: 1 }, browser: { agentTools: false } } },
      agents: { a1: { scope: { mode: 'off' }, browser: { agentTools: true } } }
    })
    expect(s.workspaces.w1).toEqual({ scope: { mode: 'warn', exempt: ['docs/**'] }, browser: { agentTools: false } })
    expect(resolveScope(s, 'w1', 'a2')).toEqual({ mode: 'warn', guessShell: true, exempt: ['*.lock', 'docs/**'] })
    expect(resolveScope(s, 'w1', 'a1').mode).toBe('off')
    expect(resolveScope(s, null, null)).toEqual({ mode: 'ask', guessShell: true, exempt: ['*.lock'] })
    expect(browserToolsOn(s, 'w1', 'a2')).toBe(false)
    expect(browserToolsOn(s, 'w1', 'a1')).toBe(true)
    expect(browserToolsOn(s, 'w2', null)).toBe(true)
    expect(normalizeOverrides({ scope: { mode: 'zzz' }, browser: { agentTools: 'x' } })).toBeNull()
  })
})

describe('giọng nói (V1)', () => {
  it('mặc định, kẹp số phút, bỏ phím tắt lạ', () => {
    expect(normalizeVoice(undefined)).toEqual(DEFAULT_VOICE)
    const v = normalizeVoice({ enabled: false, hotkey: 'alt+x', unloadMinutes: 999, micId: 7, preview: 'no' })
    expect(v).toMatchObject({ enabled: false, hotkey: 'ctrl+space', unloadMinutes: 120, micId: '', preview: true })
    expect(normalizeVoice({ unloadMinutes: -3 }).unloadMinutes).toBe(0)
    // V3: máy nhận dạng, mặc định trên máy.
    expect(normalizeVoice({ engine: 'soniox' }).engine).toBe('soniox')
    expect(normalizeVoice({ engine: 'whisper' }).engine).toBe('local')
    // V4: mọi thứ tắt sẵn, phím toàn hệ thống lạ → mặc định.
    expect(normalizeVoice({})).toMatchObject({ aiFix: false, sendCommand: false, global: false, globalHotkey: 'ctrl+shift+space' })
    expect(normalizeVoice({ aiFix: true, global: true, globalHotkey: 'f8' })).toMatchObject({ aiFix: true, global: true, globalHotkey: 'f8' })
    expect(normalizeVoice({ globalHotkey: 'ctrl+alt+space' }).globalHotkey).toBe('ctrl+shift+space')
  })

  it('từ gợi ý: bỏ dấu phẩy (Qwen3 nhận CSV), trùng, mục rỗng', () => {
    expect(normalizeVoice({ hotwords: ['handleClick', 'a, b', '', 'handleClick', 5] }).hotwords).toEqual(['handleClick', 'a b'])
  })

  it('V2: luật thay từ bỏ mục hỏng / trùng vế trái, gộp khoảng trắng; tự gợi ý + lệnh nói mặc định bật', () => {
    const v = normalizeVoice({
      replacements: [{ from: ' hen  đồ click ', to: 'handleClick' }, { from: 'HEN ĐỒ CLICK', to: 'x' }, { from: '', to: 'y' }, { from: 'a' }, 'rác', { from: 'b', to: 'dòng 1\ndòng 2' }]
    })
    expect(v.replacements).toEqual([
      { from: 'hen đồ click', to: 'handleClick' },
      { from: 'b', to: 'dòng 1 dòng 2' }
    ])
    expect(v).toMatchObject({ workspaceVocab: true, commands: true })
    expect(normalizeVoice({ workspaceVocab: false, commands: 0 })).toMatchObject({ workspaceVocab: false, commands: true })
  })

  it('settings.json cũ không có voice → mặc định; patchApp chỉ đổi trường có mặt', () => {
    expect(normalizeSettings({ version: 2, app: {} }).app.voice).toEqual(DEFAULT_VOICE)
    const app = patchApp(DEFAULT_SETTINGS.app, { voice: { hotkey: 'f9' } })
    expect(app.voice).toEqual({ ...DEFAULT_VOICE, hotkey: 'f9' })
  })
})

describe('normalizeMemory: dọn _INDEX', () => {
  it('mặc định bật, 12 KB, 3 ngày; số kẹp trong khoảng; ghi đè workspace chỉ giữ khoá có mặt', () => {
    expect(normalizeMemory(undefined)).toMatchObject({ indexArchive: true, indexBudgetKb: 12, indexKeepDays: 3 })
    expect(normalizeMemory({ indexArchive: false, indexBudgetKb: 1, indexKeepDays: 500 })).toMatchObject({ indexArchive: false, indexBudgetKb: 4, indexKeepDays: 90 })
    expect(normalizeOverrides({ memory: { indexKeepDays: 7 } })?.memory).toEqual({ indexKeepDays: 7 })
  })
})

describe('computer settings', () => {
  it('is off by default, normalizes values and resolves agent → workspace → app', async () => {
    const { computerToolsOn, normalizeComputer } = await import('./settings')
    const d = normalizeSettings({ version: 2, app: {} })
    expect(d.app.computer).toMatchObject({ agentTools: false, stopHotkey: 'ctrl+alt+q', minimizeApp: true, pauseOnUser: true, screenshotAfter: true, tiers: {} })
    expect(normalizeComputer({ agentTools: true, stopHotkey: 'bogus', tiers: { 'CapCut.EXE': 'click', 'x.dll': 'full', 'a.exe': 'nope', 'c:\\a\\b.exe': 'full' } })).toMatchObject({
      agentTools: true,
      stopHotkey: 'ctrl+alt+q',
      tiers: { 'capcut.exe': 'click' }
    })
    const s = normalizeSettings({ version: 2, app: { computer: { agentTools: false } }, workspaces: { w1: { computer: { agentTools: true } } }, agents: { a2: { computer: { agentTools: false } } } })
    expect(computerToolsOn(s, 'w1', 'a1')).toBe(true)
    expect(computerToolsOn(s, 'w1', 'a2')).toBe(false)
    expect(computerToolsOn(s, 'w2', null)).toBe(false)
    expect(patchApp(s.app, { computer: { pauseOnUser: false } }).computer).toMatchObject({ agentTools: false, pauseOnUser: false })
  })
})
