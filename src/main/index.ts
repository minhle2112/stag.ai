import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, net, Notification, powerMonitor, protocol, safeStorage, screen, session, shell, Tray, utilityProcess } from 'electron'
import { IPC, type PaneDrag, type PaneOpen } from '@shared/ipc'
import { AdapterService } from './adapters'
import { AgentService } from './agents'
import { ExternalAdapterStore } from './externalAdapters'
import { serveProjectFile, serveStagFile, type OnTouched } from './projectFiles'
import { InspectService } from './inspect'
import { CredentialStore } from './credentialStore'
import { CredentialService } from './credentials'
import { CRED_IPC } from '@shared/credentials'
import { detectSetup, installSetup, removeWordpress, setupMessage } from './inspectSetup'
import { Board } from './board'
import { initSafeWrite } from './safeWrite'
import { BrowserService } from './browser'
import { DevServerService } from './devServer'
import { StatusHub } from './hub'
import { ComputerService } from './computer/service'
import { AlwaysGrants, registerComputerIpc } from './computer/ipc'
import { computerToolsOn } from '@shared/settings'
import { registerIpc, registerVoiceIpc, registerVoiceSystemIpc } from './ipc'
import { VoiceService } from './voice'
import { Notifier } from './notifier'
import { PtyManager } from './pty'
import { SecretStore } from './secrets'
import { OAuthService } from './oauth'
import { ApprovalQueue } from './approvals'
import { SkillLibrary } from './skills'
import { KeyedThrottle, PluginHost, PluginWebhookServer, type SpawnWorker } from './plugins'
import pluginUiCss from './inject/pluginUi.css?raw'
import pluginUiJs from './inject/pluginUi.js?raw'
import { independentSessionEnv } from './adapters'
import { onUserNoteWrite, putNote, readNote } from './vault'
import { agentKind } from '@shared/types'
import type { PluginEvent } from '@shared/plugins'
import { agentFolder, joinRoot } from '@shared/projects'
import { PAGE_IPC, type InspectAction, type SourceKind } from '@shared/inspect'
import { SettingsStore } from './settings'
import { VaultActivityLog } from './vaultActivity'
import { VaultIndexer } from './vaultIndex'
import { WorkspaceStore } from './workspace'
import { VocabCache } from './voiceVocab'
import { CloudUsage, VoiceCloud } from './voiceCloud'
import { GlobalVoice, KeySender, VoiceOverlay } from './voiceSystem'
import { SONIOX_SECRET } from '@shared/voice'
import { samePath } from './fsutil'
import { jsonRecoveries } from './jsonFile'
import type { GeneralSettings, Workspace } from '@shared/types'
import { MemoryKeeper } from './workLog'
import { resolveMemory } from '@shared/settings'
import { ClaudeUsageService, registerClaudeUsageIpc } from './claudeUsage'
import { CliUsageService, readAgyUsage, readCodexUsage, registerCliUsageIpc } from './cliUsage'
import { CLI_USAGE_IDS, type CliUsageId } from '@shared/cliUsage'
import { CliLoginService, registerCliLoginIpc } from './cliLogin'
import { autoUpdater } from 'electron-updater'
import { registerUpdaterIpc, Updater } from './updater'
import { RELEASES_API } from '@shared/update'
import { registerThemeIpc, ThemeService } from './theme'
import { WINDOW_BG } from '@shared/theme'
import { homedir } from 'node:os'
import { GRAB, TabDrag } from './tabDrag'
import { addPaneWindow, mainWindow, paneKey, paneWindow, paneWindows, setMainWindow } from './appWindows'
import { AppContents, guardAppSession, guardIpc, guardOtherSession, isAppFrame, type AppPage } from './appSecurity'
import { getLocale, localeFromSystem, setLocale, t, type Locale, type PlainKey } from '@shared/i18n'

// Chạy bản thử với dữ liệu riêng (không đụng workspace/agent của bản người dùng đang mở).
// Phải đặt trước khi tạo các service vì chúng đọc đường dẫn userData lúc khởi tạo.
if (process.env.STAG_USER_DATA) app.setPath('userData', process.env.STAG_USER_DATA)
// Thử gõ bằng giọng nói không cần nói: Chromium lấy âm thanh micro từ file WAV (lặp lại), không hỏi quyền.
if (process.env.STAG_FAKE_MIC) {
  app.commandLine.appendSwitch('use-fake-device-for-media-stream')
  app.commandLine.appendSwitch('use-fake-ui-for-media-stream')
  app.commandLine.appendSwitch('use-file-for-fake-audio-capture', process.env.STAG_FAKE_MIC)
}

// Một bản chạy cho mỗi thư mục dữ liệu (khoá theo userData nên phải sau setPath): mở stag.ai lần nữa (vd. lúc
// đang nằm dưới khay) thì hiện cửa sổ đang có, không chạy bản thứ hai ghi chồng lên workspaces.json / agents.json.
const primary = app.requestSingleInstanceLock()

/** Trang của app (bản build: file renderer; bản dev: dev server của electron-vite). */
const appPage: AppPage = { file: pathToFileURL(join(__dirname, '../renderer/index.html')).href, dev: process.env.ELECTRON_RENDERER_URL }
/** WebContents của cửa sổ app: chỉ chúng được gọi IPC của app. */
const appContents = new AppContents()
// Một chốt cho mọi IPC (đăng ký sau dòng này): chỉ khung chính của cửa sổ app, không phải tab của ô Browser hay iframe
// plugin / xem trước. Kênh của lớp Soi trong tab Browser (PAGE_IPC) tự kiểm tra tab gửi nên để nguyên.
guardIpc(ipcMain, (e) => appContents.has(e.sender) && isAppFrame(e.senderFrame, appPage), new Set<string>([...Object.values(PAGE_IPC), ...Object.values(CRED_IPC)]))

// Ảnh / video của dự án (khung bên): `stag-file://<workspaceId>/<đường dẫn trong dự án>`. Phải đăng ký trước khi app sẵn sàng.
// Trang của plugin (iframe cách ly): `stag-plugin://<id plugin>/<file trong entrypoints.ui>`.
protocol.registerSchemesAsPrivileged([
  // corsEnabled: để thẻ video của app xin đọc điểm ảnh được; ai không có khoá thì vẫn bị CORS chặn (serveStagFile).
  { scheme: 'stag-file', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  { scheme: 'stag-plugin', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }
])

const ptys = new PtyManager()
const workspaces = new WorkspaceStore()
const board = new Board(
  (workspaceId) => send(IPC.boardChanged, workspaceId),
  (e) => {
    notifier.onBoardEvent(e)
    // Agent hết lượt → hỏi lại usage tài khoản của loại đó (thanh trạng thái).
    if (e.kind === 'waiting' && e.reason === 'turn') {
      const a = agents.pluginView().find((v) => v.agent.id === e.agentId)?.agent
      const kind = a && agentKind(a)
      if (kind === 'claude') claudeUsage.poke()
      else if (kind === 'codex' || kind === 'antigravity') cliUsage[kind].poke()
    }
    plugins.emit(
      e.kind === 'waiting'
        ? { type: 'agent.waiting', at: new Date().toISOString(), workspaceId: e.workspaceId, agentId: e.agentId, agentName: e.agentName, data: { reason: e.reason } }
        : {
            type: e.kind === 'taskDone' ? 'task.done' : 'task.started',
            at: new Date().toISOString(),
            workspaceId: e.workspaceId,
            agentId: e.agentId,
            agentName: e.agentName,
            data: e.kind === 'taskStarted' ? { title: e.title, scope: e.scope } : { title: e.title }
          }
    )
  },
  // Việc đóng → nhật ký việc trong vault + mục "Work done" của note agent (workLog.ts).
  (ws, c) => void memory.taskClosed(ws, c).catch((e) => console.error('[memory]', e))
)
/** Chỉ mục vault dùng chung: Vault Viewer + tool memory_* của agent. */
const vaultIndexer = new VaultIndexer()
const memory = new MemoryKeeper((ws, agentId) => resolveMemory(settings.get(), ws.id, agentId))
const send = (channel: string, ...args: unknown[]): void => {
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send(channel, ...args)
}
const browser = new BrowserService(
  {
    changed: (workspaceId, state) => send(IPC.browserChanged, workspaceId, state),
    reveal: (workspaceId, tabId) => send(IPC.browserReveal, workspaceId, tabId),
    ask: (ask) => send(IPC.browserAsk, ask),
    askClosed: (askId) => send(IPC.browserAskClosed, askId)
  },
  // Lớp Soi của trang (chế độ Soi): preload riêng, chạy trong thế giới cô lập của mỗi tab.
  join(__dirname, '../preload/inspect.js')
)
const settings = new SettingsStore(join(app.getPath('userData'), 'settings.json'), (s) => {
  setLocale(s.app.general.language)
  send(IPC.settingsChanged, s)
  applyGeneral(s.app.general)
  theme.apply()
  browser.setSettings(s.app.browser)
  void plugins.applySettings(s)
  // Đổi "giải phóng sau N phút": hẹn lại giờ tắt tiến trình nhận dạng.
  voice.touch()
  globalVoice.sync()
  claudeUsage.sync()
  for (const id of CLI_USAGE_IDS) cliUsage[id].sync()
})
/** Màu app (Cài đặt → Giao diện): nativeTheme, nền cửa sổ, ô Trình duyệt, theme của Claude Code. */
const theme = new ThemeService({
  general: () => settings.general(),
  setPref: (pref) => settings.setApp({ general: { theme: pref } }),
  changed: (s) => {
    send(IPC.themeChanged, s)
    for (const w of BrowserWindow.getAllWindows()) w.setBackgroundColor(WINDOW_BG[s.theme])
    browser.setTheme(s)
  },
  // Như Claude Code: CLAUDE_CONFIG_DIR (nếu đặt) chứa .claude.json thay cho thư mục nhà.
  claudeConfig: join(process.env.CLAUDE_CONFIG_DIR || homedir(), '.claude.json'),
  claudeBackup: join(app.getPath('userData'), 'claude-theme.json')
})
/** Usage tài khoản Claude ở thanh trạng thái (bật / tắt ở Cài đặt → Chung). */
const claudeUsage = new ClaudeUsageService({
  enabled: () => settings.general().claudeUsage,
  changed: (s) => send(IPC.claudeUsageChanged, s),
  version: app.getVersion()
})
/** Hạn mức Codex / Antigravity ở thanh trạng thái: hỏi chính CLI bằng đường dẫn + biến môi trường của adapter. */
const cliUsageOf = (id: CliUsageId): CliUsageService =>
  new CliUsageService({
    enabled: () => settings.general()[`${id}Usage`] && settings.get().app.adapters[id].enabled,
    changed: (s) => send(IPC.cliUsageChanged, id, s),
    read: async () => {
      const exe = await adapters.exe(id).catch(() => null)
      if (!exe) return { status: 'hidden' }
      const env = { ...independentSessionEnv(process.env), ...adapters.env(id) }
      return id === 'codex' ? readCodexUsage(exe.path, env) : readAgyUsage(exe.path, env)
    }
  })
const cliUsage: Record<CliUsageId, CliUsageService> = { codex: cliUsageOf('codex'), antigravity: cliUsageOf('antigravity') }
/** Nút Đăng nhập / Đăng xuất trong bảng usage: chạy ngầm lệnh của chính CLI. */
const cliLogin = new CliLoginService({
  launch: async (id) => ({ exe: (await adapters.exe(id)).path, env: { ...independentSessionEnv(process.env), ...adapters.env(id) } }),
  open: (url) => shell.openExternal(url),
  reload: (id) => (id === 'claude' ? claudeUsage : cliUsage[id]).reload(),
  changed: (id, s) => send(IPC.cliLoginChanged, id, s)
})
const updater = new Updater({
  current: () => app.getVersion(),
  releases: async () => {
    const r = await net.fetch(RELEASES_API, { headers: { accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15_000) })
    if (!r.ok) throw new Error(`GitHub ${r.status}`)
    return r.json()
  },
  source: () => autoUpdater,
  changed: (s) => send(IPC.updateChanged, s),
  quit: (install) => requestQuit(install)
})
const notifier = new Notifier(
  () => settings.general(),
  (id) => workspaces.get(id)?.name,
  (workspaceId, agentId) => {
    showWindow()
    send(IPC.revealAgent, workspaceId, agentId)
  }
)
/** Sự kiện plugin từ nguồn dày (agent ghi một file liên tục): mỗi file / note một sự kiện mỗi 5 giây. */
const eventGate = new KeyedThrottle(5000)
const activity = new VaultActivityLog(
  (workspaceId) => send(IPC.vaultActivityChanged, workspaceId),
  (ws, a, rels) => {
    for (const rel of rels)
      if (eventGate.pass(`vault|${ws.id}|${a.id}|${rel.toLowerCase()}`)) plugins.emit(pluginEvent('vault.note.changed', a, { path: rel, by: 'agent' }))
  }
)
/** File agent vừa tạo / sửa trong dự án → sự kiện plugin (file bị xoá không phải "written"). */
const onTouched: OnTouched = (ws, a, files) => {
  for (const f of files)
    if (f.kind !== 'delete' && eventGate.pass(`artifact|${ws.id}|${a.id}|${f.rel.toLowerCase()}`))
      plugins.emit(pluginEvent('artifact.written', a, { path: f.rel, kind: f.kind }))
}
// Người dùng lưu / tạo note trong app (Vault).
onUserNoteWrite((vaultPath, rel) => {
  const ws = workspaces.list().find((w) => samePath(w.vaultPath, vaultPath))
  if (ws && eventGate.pass(`vault-user|${ws.id}|${rel.toLowerCase()}`))
    plugins.emit({ type: 'vault.note.changed', at: new Date().toISOString(), workspaceId: ws.id, data: { path: rel, by: 'user' } })
})
const adapters = new AdapterService(settings)
const external = new ExternalAdapterStore(join(app.getPath('userData'), 'adapters'), (list) => send(IPC.adapterExtChanged, list))
const secrets = new SecretStore(
  join(app.getPath('userData'), 'secrets.json'),
  {
    available: () => safeStorage.isEncryptionAvailable(),
    encrypt: (s) => safeStorage.encryptString(s),
    decrypt: (b) => safeStorage.decryptString(b)
  },
  (list) => send(IPC.secretsChanged, list)
)
const oauth = new OAuthService(secrets, (url) => shell.openExternal(url))
const approvals = new ApprovalQueue((list) => send(IPC.approvalsChanged, list))
// Danh mục skill kèm app: resources/skill-catalog (đóng gói qua extraResources).
const skills = new SkillLibrary(
  join(app.getPath('userData'), 'skills'),
  app.isPackaged ? join(process.resourcesPath, 'skill-catalog') : join(app.getAppPath(), 'resources', 'skill-catalog'),
  join(app.getPath('userData'), 'skill-sessions')
)
/** Worker plugin chạy trong utilityProcess của Electron (tiến trình Node riêng, không có quyền của tiến trình chính). */
const spawnUtility: SpawnWorker = (script, o) => {
  // Tên hiện trong Task Manager: "stag.ai plugin: <tên>"; tiến trình của chính app đặt tên đầy đủ (vd. "stag.ai giọng nói").
  const serviceName = o.name.startsWith('stag.ai ') ? o.name : `stag.ai plugin: ${o.name}`
  const c = utilityProcess.fork(script, [], { cwd: o.cwd, env: o.env, serviceName, stdio: 'pipe' })
  let alive = true
  c.on('exit', () => (alive = false))
  return {
    get pid() {
      return c.pid
    },
    send: (m) => {
      if (alive) c.postMessage(m)
    },
    onMessage: (fn) => c.on('message', fn),
    onExit: (fn) => c.on('exit', (code) => fn(code)),
    onOutput: (fn) => {
      c.stdout?.on('data', (d) => fn(String(d), false))
      c.stderr?.on('data', (d) => fn(String(d), true))
    },
    kill: () => {
      if (alive) c.kill()
    }
  }
}
const plugins = new PluginHost(join(app.getPath('userData'), 'plugins'), {
  spawn: spawnUtility,
  env: independentSessionEnv(process.env),
  onChange: (list) => send(IPC.pluginsChanged, list),
  onStream: (id, channel, data) => send(IPC.pluginsStream, id, channel, data),
  // Plugin kèm app + SDK chép vào plugin mới (đóng gói qua extraResources).
  catalogDir: app.isPackaged ? join(process.resourcesPath, 'plugin-catalog') : join(app.getAppPath(), 'resources', 'plugin-catalog'),
  sdkFile: join(app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources'), 'plugin-sdk', 'stag-plugin-sdk.mjs'),
  api: {
    agents: () => ({
      workspaces: workspaces.list().map((w) => ({ id: w.id, name: w.name, path: w.path })),
      agents: agents.pluginView().map(({ agent: a, running, activity }) => ({
        id: a.id,
        name: a.name,
        role: a.role,
        kind: agentKind(a),
        workspaceId: a.workspaceId,
        running,
        activity
      }))
    }),
    sendToAgent: async (agentId, text) => agents.typeInto(agentId, text),
    board: async (workspaceId) => {
      const ws = workspaces.get(workspaceId)
      if (!ws) throw new Error('No such workspace.')
      return (await board.snapshot(ws)).tasks
    },
    vaultRead: async (workspaceId, rel) => {
      const ws = workspaces.get(workspaceId)
      if (!ws) throw new Error('No such workspace.')
      return readNote(ws.vaultPath, rel).catch(() => null)
    },
    vaultWrite: async (workspaceId, rel, content) => {
      const ws = workspaces.get(workspaceId)
      if (!ws) throw new Error('No such workspace.')
      await putNote(ws.vaultPath, rel, content)
    },
    workspacePaths: (workspaceId) => {
      const ws = workspaces.get(workspaceId)
      return ws ? { path: ws.path, vaultPath: ws.vaultPath } : null
    },
    notify: (title, body) => new Notification({ title, body }).show(),
    askAgent: (agentId, text, from) => agents.askFromPlugin(agentId, text, from),
    browserCookies: (workspaceId, domain) => browser.cookieFile(workspaceId, domain)
  }
})
const webhooks = new PluginWebhookServer(plugins)
/** Gõ bằng giọng nói: model ở userData/voice, nhận dạng trong utilityProcess riêng (chỉ chạy khi đang dùng). */
const voice = new VoiceService({
  dir: join(app.getPath('userData'), 'voice'),
  spawn: (script, o) => spawnUtility(script, { ...o, name: t('app.process.voice') }),
  workerScript: join(__dirname, 'voiceWorker.js'),
  env: process.env,
  settings: () => settings.get().app.voice,
  onStatus: (s) => send(IPC.voiceChanged, s)
})
/**
 * Máy đám mây Soniox (V3): key trong kho bí mật. STAG_SONIOX_URL (chỉ địa chỉ máy này) để thử với máy chủ giả,
 * không cho trỏ ra máy khác để key không bị gửi nhầm chỗ.
 */
const cloudUsage = new CloudUsage(join(app.getPath('userData'), 'voice', 'cloud-usage.json'))
const voiceCloud = new VoiceCloud({
  key: () => secrets.get(SONIOX_SECRET),
  url: /^wss?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(process.env.STAG_SONIOX_URL ?? '') ? process.env.STAG_SONIOX_URL : undefined,
  onUsage: (s) => void cloudUsage.add(s)
})
/** V4 (tuỳ chọn): gõ bằng giọng nói vào ứng dụng khác — phím tắt toàn hệ thống, ô nổi, dán bằng Ctrl+V giả. */
const keySender = new KeySender()
const overlay = new VoiceOverlay()
const globalVoice = new GlobalVoice({
  settings: () => settings.get().app.voice,
  appFocused: () => BrowserWindow.getFocusedWindow() !== null,
  onToggle: () => send(IPC.voiceGlobal, 'toggle'),
  onCancel: () => send(IPC.voiceGlobal, 'cancel')
})
// Focus chuyển giữa các cửa sổ của app thì blur rồi focus: xét sau khi cả hai sự kiện xong.
const syncGlobal = (): void => void setTimeout(() => globalVoice.sync(), 50)
app.on('browser-window-focus', syncGlobal)
app.on('browser-window-blur', syncGlobal)
const pluginEvent = (type: PluginEvent['type'], a: { id: string; name: string; workspaceId: string }, data: Record<string, unknown> = {}): PluginEvent => ({
  type,
  at: new Date().toISOString(),
  workspaceId: a.workspaceId,
  agentId: a.id,
  agentName: a.name,
  data
})
const agents = new AgentService(ptys, workspaces, board, browser, settings, activity, onTouched, adapters, external, secrets, oauth, approvals, skills, memory, vaultIndexer)
/** Dev server của dự án: Tab mới của browser + tool preview_* của agent. */
const devServers = new DevServerService(workspaces, agents, browser)
agents.attachDevServers(devServers)
/** Chế độ Soi của ô Browser: bình luận ghim lên phần tử trang → agent sửa (tool inspect_reply). */
const inspect = new InspectService(browser, (id) => workspaces.get(id), {
  changed: (workspaceId) => send(IPC.inspectChanged, workspaceId),
  queued: (agentId) => agents.kickComments(agentId),
  focus: (workspaceId, tabId, id) => send(IPC.inspectFocus, workspaceId, tabId, id)
})
inspect.attachTeam((wsId) => agents.inspectTeam(wsId))
agents.attachInspect(inspect)
/** Kho mật khẩu cho agent: app tự điền trang trong ô Browser, agent không thấy giá trị (credential_list / credential_fill). */
const credentialStore = new CredentialStore(
  join(app.getPath('userData'), 'credentials.json'),
  join(app.getPath('userData'), 'credentials-log.jsonl'),
  {
    available: () => safeStorage.isEncryptionAvailable(),
    encrypt: (s) => safeStorage.encryptString(s),
    decrypt: (b) => safeStorage.decryptString(b)
  },
  (s) => send(IPC.credChanged, s)
)
const credentials = new CredentialService({
  store: credentialStore,
  browser,
  ask: (agent, req) => agents.askCredential(agent, req),
  team: (wsId) => agents.inspectTeam(wsId).map((a) => ({ id: a.id, name: a.name })),
  tell: (agentId, text) => agents.tellApp(agentId, text),
  notice: (n) => send(IPC.credNotice, n)
})
browser.attachCredentials(credentials)
agents.attachCredentials(credentials)
/** Computer use (giống Claude Desktop): agent Claude điều khiển chuột / bàn phím qua máy chủ MCP `computer`. */
const computerGrants = new AlwaysGrants(join(app.getPath('userData'), 'computer-grants.json'))
const computer = new ComputerService({
  settings: () => settings.get().app.computer,
  enabledFor: (wsId, agentId) => computerToolsOn(settings.get(), wsId, agentId),
  // Cửa sổ app thường (bỏ viền / thanh nổi / ô giọng nói: luôn trên cùng, không thu nhỏ được).
  mainWindows: () => BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && w.isMinimizable() && !w.isAlwaysOnTop()),
  alwaysApps: (agentId) => computerGrants.get(agentId),
  saveAlwaysApps: (agentId, keys) => computerGrants.set(agentId, keys),
  onDriving: (who) => showDriving(who)
})

/** Agent đang điều khiển máy: chấm màu trên nút stag.ai ở thanh tác vụ (thấy được cả khi app bị thu nhỏ) + tooltip khay. */
function showDriving(who: { agentName: string; paused: boolean } | null): void {
  const dot = who ? drivingDot(who.paused ? [245, 165, 36] : [45, 226, 192]) : null
  const text = who ? t(who.paused ? 'computer.pill.paused' : 'computer.title.driving', { name: who.agentName }) : ''
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed() && w.isMinimizable() && !w.isAlwaysOnTop()) w.setOverlayIcon(dot, text)
  tray?.setToolTip(who ? `stag.ai — ${text}` : 'stag.ai')
}

/** Chấm tròn 16×16 cho setOverlayIcon. */
function drivingDot([r, g, b]: [number, number, number]): Electron.NativeImage {
  const size = 16
  const buf = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - 7.5, y - 7.5)
      if (d > 7.5) continue
      const o = (y * size + x) * 4
      const edge = d > 6
      buf[o] = edge ? 20 : b
      buf[o + 1] = edge ? 20 : g
      buf[o + 2] = edge ? 20 : r
      buf[o + 3] = 255
    }
  return nativeImage.createFromBitmap(buf, { width: size, height: size })
}
agents.attachComputer(computer)
const hub = new StatusHub({
  hook: (agentId, payload) => agents.onHook(agentId, payload),
  mcp: (agentId) => agents.mcpFor(agentId),
  computerMcp: (agentId) => agents.computerMcpFor(agentId),
  status: (agentId, body) => agents.onStatusLine(agentId, body)
})

/** Đang thoát thật (không chỉ ẩn cửa sổ xuống khay). */
let quitting = false
let tray: Tray | null = null
/** Đã báo "app vẫn chạy dưới khay" một lần trong lần chạy này. */
let toldTray = false
/** Ngôn ngữ của menu khay đang hiện: đổi ngôn ngữ thì dựng lại menu. */
let trayLocale: Locale | null = null

function trayIconPath(): string {
  return app.isPackaged ? join(process.resourcesPath, 'icons', 'tray.png') : join(app.getAppPath(), 'resources', 'icons', 'tray.png')
}

function showWindow(): void {
  const win = mainWindow()
  // Mở app lần nữa trong lúc đang khởi động: cửa sổ sẽ được tạo khi xong (tạo sớm thì IPC chưa đăng ký).
  if (!win) {
    if (initDone) createWindow()
    return
  }
  if (win.isMinimized()) win.restore()
  // Cửa sổ riêng ẩn cùng cửa sổ chính khi thu xuống khay.
  for (const w of paneWindows()) if (!w.isVisible()) w.showInactive()
  win.show()
  win.focus()
}

/** Áp các cài đặt "Chung" cần main làm: thu phóng, chạy cùng Windows, icon khay. */
function applyGeneral(g: GeneralSettings): void {
  const factor = g.zoom / 100
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.setZoomFactor(factor)
  }
  browser.setZoom(factor)
  // Bản dev là electron.exe trần: đăng ký chạy cùng Windows sẽ mở Electron trống, nên chỉ làm ở bản cài.
  if (app.isPackaged && app.getLoginItemSettings().openAtLogin !== g.openAtLogin) app.setLoginItemSettings({ openAtLogin: g.openAtLogin })
  if (g.closeAction === 'tray' && !tray) {
    tray = new Tray(nativeImage.createFromPath(trayIconPath()))
    tray.setToolTip('stag.ai')
    tray.on('click', showWindow)
  } else if (g.closeAction === 'quit' && tray) {
    tray.destroy()
    tray = null
    trayLocale = null
    // Cửa sổ đang ẩn dưới khay mà bỏ khay thì phải hiện lại, không thì không còn đường mở.
    const win = mainWindow()
    if (win && !win.isVisible()) showWindow()
  }
  if (tray && trayLocale !== getLocale()) {
    trayLocale = getLocale()
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: t('app.tray.open'), click: showWindow },
        { type: 'separator' },
        { label: t('app.tray.quit'), click: () => void requestQuit() }
      ])
    )
  }
}

/** Đã khởi động xong (IPC đã đăng ký, cửa sổ chính đã tạo). */
let initDone = false
// Promise bị từ chối mà không ai bắt (lưu file lỗi vì ổ đầy / trình diệt virus giữ file…): ghi log, không làm sập main.
process.on('unhandledRejection', (e) => console.error('[main] unhandledRejection', e))
/** Bước khởi động bị lỗi: app vẫn mở cửa sổ (không thì tiến trình chạy ngầm giữ khoá một-phiên-bản), báo người dùng. */
const startupErrors: { step: PlainKey; message: string }[] = []

async function step(name: PlainKey, fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn()
  } catch (e) {
    console.error(`[startup] ${name}`, e)
    startupErrors.push({ step: name, message: (e as Error).message })
  }
}

function warnStartupErrors(): void {
  if (!startupErrors.length) return
  const opts = {
    type: 'error' as const,
    title: 'stag.ai',
    message: t('app.startup.title'),
    detail: [...startupErrors.map((e) => `• ${t(e.step)}: ${e.message}`), '', t('app.startup.detail')].join('\n')
  }
  const win = mainWindow()
  void (win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts))
}

/** File dữ liệu của app hỏng lúc mở (mất điện giữa lúc ghi, BOM…): báo một lần, không để người dùng tưởng cài đặt tự mất. */
function warnRecoveredFiles(): void {
  if (!jsonRecoveries.length) return
  const lines = jsonRecoveries.map((r) => `• ${r.file}: ${r.fromBackup ? t('app.recovered.fromBackup') : t('app.recovered.defaults')}`)
  const opts = {
    type: 'warning' as const,
    title: 'stag.ai',
    message: t('app.recovered.title'),
    detail: [...lines, '', t('app.recovered.detail')].join('\n')
  }
  const win = mainWindow()
  void (win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts))
}

/** Thoát để cài bản mới: chạy bộ cài sau khi đã dọn xong, không để nó tắt app giữa lúc đang ghi dữ liệu. */
let installOnQuit: (() => void) | null = null

/** Thoát hẳn; còn agent / terminal đang chạy thì hỏi lại trước (nếu bật trong Settings). `install`: cài bản mới lúc thoát. */
async function requestQuit(install?: () => void): Promise<void> {
  const n = agents.runningCount()
  if (n > 0 && settings.general().confirmQuitRunning) {
    const win = mainWindow()
    if (win && !win.isVisible()) showWindow()
    const opts = {
      type: 'question' as const,
      buttons: [t('app.tray.quit'), t('common.cancel')],
      defaultId: 1,
      cancelId: 1,
      title: 'stag.ai',
      message: t('app.quit.title', { count: n }),
      detail: t('app.quit.detail'),
      checkboxLabel: t('app.quit.dontAsk')
    }
    const r = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)
    if (r.response !== 0) return
    if (r.checkboxChecked) await settings.setApp({ general: { confirmQuitRunning: false } })
  }
  quitting = true
  installOnQuit = install ?? null
  app.quit()
}

/** Cài đặt chung của cửa sổ chính và cửa sổ riêng. */
function appWindow(size: Electron.BrowserWindowConstructorOptions, hash = ''): BrowserWindow {
  const win = new BrowserWindow({
    ...size,
    show: false,
    backgroundColor: WINDOW_BG[theme.get().theme],
    title: 'stag.ai',
    autoHideMenuBar: true,
    // Thanh tiêu đề do giao diện tự vẽ, cả ba nút thu nhỏ / phóng to / đóng (lớp phủ gốc của Windows gần như không đổi màu khi rê chuột).
    titleBarStyle: 'hidden',
    // Bản cài lấy icon của stag.ai.exe (build/icon.ico); bản dev chạy bằng electron.exe nên phải chỉ rõ.
    ...(app.isPackaged ? {} : { icon: join(app.getAppPath(), 'build', 'icon.png') }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true
    }
  })

  appContents.add(win.webContents)
  win.once('ready-to-show', () => win.show())
  win.webContents.on('did-finish-load', () => win.webContents.setZoomFactor(settings.general().zoom / 100))
  // Ctrl + cuộn khi con trỏ ở trên iframe: trang app không nhận được sự kiện, chỉ có báo hiệu này.
  // Kèm chỗ con trỏ: trang app cũng không biết chuột đang ở đâu trong iframe.
  win.webContents.on('zoom-changed', (_e, dir) => {
    const at = screen.getCursorScreenPoint()
    const b = win.getContentBounds()
    win.webContents.send(IPC.winZoomWheel, dir === 'in' ? 1 : -1, { x: at.x - b.x, y: at.y - b.y })
  })
  // Nút phóng to / thu về ở thanh tiêu đề đổi biểu tượng theo trạng thái cửa sổ.
  win.on('maximize', () => win.webContents.send(IPC.winMaximized, true))
  win.on('unmaximize', () => win.webContents.send(IPC.winMaximized, false))

  // Link ngoài mở bằng trình duyệt hệ thống, không mở cửa sổ Electron mới.
  // Chỉ http(s)/mailto: link trong note của vault có thể là `file:` hay giao thức lạ.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?|mailto):/i.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  // Không để cửa sổ app tự điều hướng sang trang khác (vd. bấm link trong note mà quên chặn).
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win.webContents.getURL()) {
      e.preventDefault()
      if (/^(https?|mailto):/i.test(url)) shell.openExternal(url)
    }
  })

  // Khung con trong cửa sổ app (trang plugin, xem trước HTML) không được tự điều hướng ra ngoài: chỉ trang của plugin
  // (stag-plugin:) và nội dung nhúng (about:srcdoc / about:blank). CSP frame-src của trang app không chặn việc này.
  win.webContents.on('will-frame-navigate', (e) => {
    if (e.isMainFrame) return
    if (!/^(stag-plugin:|about:(srcdoc|blank))/i.test(e.url)) e.preventDefault()
  })
  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(`${process.env.ELECTRON_RENDERER_URL}${hash && `#${hash}`}`)
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'), hash ? { hash } : undefined)
  }
  return win
}

function createWindow(): void {
  const win = appWindow({ width: 1440, height: 900, minWidth: 960, minHeight: 600 })
  setMainWindow(win)
  browser.attachWindow(win)
  // Renderer tải lại / chết giữa lúc đang nói: không còn ai báo "xong" → gỡ Esc toàn hệ thống, ẩn ô nổi, bỏ chạy nền.
  const resetVoice = (): void => {
    globalVoice.setActive(false)
    void overlay.update({ phase: 'idle' })
    for (const w of BrowserWindow.getAllWindows()) w.webContents.setBackgroundThrottling(true)
  }
  win.webContents.on('did-start-loading', resetVoice)
  win.webContents.on('render-process-gone', resetVoice)
  // Người dùng vừa đổi sáng / tối trong Cài đặt của Windows rồi quay lại app.
  win.on('focus', () => theme.refreshWindows())

  // Bấm ×: thu xuống khay (agent vẫn chạy) hoặc thoát hẳn (hỏi lại nếu còn phiên chạy).
  win.on('close', (e) => {
    if (quitting) return
    e.preventDefault()
    if (settings.general().closeAction === 'tray' && tray) {
      win.hide()
      for (const w of paneWindows()) w.hide()
      if (!toldTray) {
        toldTray = true
        notifier.info(t('app.notify.trayTitle'), t('app.notify.trayBody'))
      }
      return
    }
    void requestQuit()
  })
  // Windows đăng xuất / tắt máy: không chặn đóng cửa sổ; ghi nốt dữ liệu, dừng phiên.
  win.on('session-end', onSessionEnd)
}

/** Cỡ nhỏ nhất của cửa sổ riêng. */
const PANE_MIN = { width: 420, height: 320 }
/** Cửa sổ riêng treo thì đóng luôn sau chừng này kể từ lúc bấm ×. */
const PANE_CLOSE_MS = 2000

/** Góc cửa sổ riêng sao cho tab nằm dưới con trỏ `at`, không ra khỏi màn hình đó. */
function paneAt(at: { x: number; y: number }, width: number, height: number): { x: number; y: number } {
  const area = screen.getDisplayNearestPoint(at).workArea
  const near = (v: number, lo: number, room: number): number => Math.round(Math.max(lo, Math.min(v, lo + Math.max(0, room))))
  return { x: near(at.x - GRAB.x, area.x, area.width - width), y: near(at.y - GRAB.y, area.y, area.height - height) }
}

/** Cửa sổ riêng cho tab khung bên, mở ngay cạnh chỗ tab vừa đứng, hoặc dưới con trỏ nếu tab được kéo ra. Đóng nó là đóng các tab trong đó. */
function openPaneWindow({ wsId, id, rect, at: drop }: PaneOpen): void {
  const main = mainWindow()
  if (!main || !/^[\w-]+$/.test(wsId) || !/^[\w-]+$/.test(id) || paneWindow(paneKey(wsId, id))) return
  const z = settings.general().zoom / 100
  const at = main.getContentBounds()
  const area = (drop ? screen.getDisplayNearestPoint(drop) : screen.getDisplayMatching(at)).workArea
  const width = Math.min(area.width, Math.max(PANE_MIN.width, Math.round(rect.width * z)))
  const height = Math.min(area.height, Math.max(PANE_MIN.height, Math.round(rect.height * z)))
  const near = (v: number, lo: number, room: number): number => Math.round(Math.max(lo, Math.min(v, lo + room)))
  const win = appWindow(
    { width, height, minWidth: PANE_MIN.width, minHeight: PANE_MIN.height, ...(drop ? paneAt(drop, width, height) : { x: near(at.x + rect.x * z - 48, area.x, area.width - width), y: near(at.y + rect.y * z + 48, area.y, area.height - height) }) },
    `pane=${wsId}|${id}`
  )
  addPaneWindow(paneKey(wsId, id), win)
  browser.watchWindow(win)
  const end = (): void => {
    if (win.isDestroyed()) return
    browser.leaveWindow(win)
    win.destroy()
  }
  let closing = false
  let force: NodeJS.Timeout | undefined
  paneAnswers.set(win, (answer) => {
    clearTimeout(force)
    if (answer === 'stay') closing = false
    else if (answer !== 'wait') end()
  })
  win.on('close', (e) => {
    if (quitting) return
    e.preventDefault()
    if (closing) return
    closing = true
    // Giao diện của nó hỏi nếu còn terminal chạy, đóng các tab, lưu nốt chữ đang sửa rồi mới gọi paneClose.
    win.webContents.send(IPC.paneClosing)
    force = setTimeout(end, PANE_CLOSE_MS)
  })
  win.webContents.on('render-process-gone', end)
  win.on('closed', () => {
    if (!quitting) mainWindow()?.webContents.send(IPC.paneClosed, wsId, id)
  })
}

const paneAnswers = new WeakMap<BrowserWindow, (answer?: 'wait' | 'stay') => void>()
const tabDrag = new TabDrag(() => theme.get().theme)

function registerPaneIpc(): void {
  ipcMain.handle(IPC.paneOpen, (_e, p: PaneOpen) => openPaneWindow(p))
  ipcMain.on(IPC.paneFocus, (_e, wsId: string, id: string | null) => {
    const win = id === null ? mainWindow() : paneWindow(paneKey(wsId, id))
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  })
  ipcMain.on(IPC.paneClose, (e, answer?: 'wait' | 'stay') => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (win) paneAnswers.get(win)?.(answer)
  })
  ipcMain.on(IPC.paneDrag, (e, d: PaneDrag | null) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (win) tabDrag.move(win, d)
  })
  ipcMain.handle(IPC.paneDrop, () => tabDrag.drop())
  ipcMain.on(IPC.paneMove, (e, at: { x: number; y: number }) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win || win === mainWindow()) return
    if (win.isMaximized()) win.unmaximize()
    const { width, height } = win.getBounds()
    const { x, y } = paneAt(at, width, height)
    win.setBounds({ x, y, width, height })
  })
}

app.whenReady().then(async () => {
  if (!primary) return
  // Quyền trình duyệt: Electron mặc định cho tất cả. Cửa sổ app chỉ được micro / ghi clipboard / toàn màn hình;
  // session khác (ô Browser…) từ chối hết (xem appSecurity.ts).
  guardAppSession(session.defaultSession, appPage)
  app.on('session-created', (ses) => {
    if (ses !== session.defaultSession) guardOtherSession(ses)
  })
  // Linux / macOS tắt máy (Windows dùng 'session-end' của cửa sổ, xem createWindow).
  powerMonitor.on('shutdown', () => {
    onSessionEnd()
    app.quit()
  })
  // Trước khi đọc note / tasks.json nào: ghi nốt file đang ghi dở lúc app tắt lần trước.
  await initSafeWrite(join(app.getPath('userData'), 'write-journal')).catch((e) => console.error('[startup] write journal', e))
  await step('app.startup.step.workspaces', () => workspaces.load())
  await step('app.startup.step.settings', () => settings.load())
  // Bản cài mới (chưa có cài đặt lẫn workspace): ngôn ngữ theo Windows. Bản đã cài không có mục này → giữ tiếng Việt.
  if (settings.fresh && workspaces.list().length === 0)
    await step('app.startup.step.language', () => settings.setApp({ general: { language: localeFromSystem(app.getPreferredSystemLanguages()) } }))
  setLocale(settings.general().language)
  ipcMain.on(IPC.localeGetSync, (e) => {
    e.returnValue = settings.general().language
  })
  browser.setSettings(settings.get().app.browser)
  // Trước khi tạo cửa sổ: nền cửa sổ và trang đầu tiên lấy đúng màu đã lưu (không chớp sai màu).
  theme.start()
  registerThemeIpc(theme)
  browser.themeToggle = () => void theme.toggle()
  browser.hotkeys = () => settings.get().app.hotkeys
  browser.shortcut = (id, win) => {
    // Trả con trỏ về cửa sổ app: khung sắp đổi sang tab khác hoặc đóng.
    const to = (win && !win.isDestroyed() ? win : mainWindow())?.webContents
    to?.focus()
    to?.send(IPC.browserShortcut, id)
  }
  await step('app.startup.step.adapters', () => external.load())
  await step('app.startup.step.secrets', () => secrets.load())
  await step('app.startup.step.passwords', () => credentialStore.load())
  await step('app.startup.step.skills', () => skills.cleanAllSessions())
  await step('app.startup.step.voice', () => voice.load())
  await step('app.startup.step.voiceUsage', () => cloudUsage.load())
  await step('app.startup.step.agents', () => agents.load())
  await step('app.startup.step.hub', () => hub.start())
  protocol.handle('stag-file', (req) => {
    const url = new URL(req.url)
    const ws = workspaces.get(url.hostname)
    if (!ws) return new Response('Not found', { status: 404 })
    return serveStagFile(ws, url, req.headers.get('range'))
  })
  protocol.handle('stag-plugin', async (req) => {
    const url = new URL(req.url)
    const id = url.hostname
    const rel = decodeURIComponent(url.pathname.replace(/^\/+/, ''))
    const headers = plugins.uiHeaders(id)
    if (rel === '__stag/ui.js') return new Response(pluginUiJs, { headers: { ...headers, 'Content-Type': 'text/javascript; charset=utf-8' } })
    if (rel === '__stag/ui.css') return new Response(pluginUiCss, { headers: { ...headers, 'Content-Type': 'text/css; charset=utf-8' } })
    // Ảnh / video trong dự án cho trang của plugin (quyền files.read), có Range để tua video.
    const media = /^__stag\/file\/([^/]+)\/(.+)$/.exec(rel)
    if (media) {
      const ws = workspaces.get(media[1])
      if (!ws || !plugins.canServeFiles(id, ws.id)) return new Response('Not found', { status: 404, headers })
      return serveProjectFile(ws, media[2], req.headers.get('range'))
    }
    const file = await plugins.uiFile(id, rel)
    if (!file) return new Response('Not found', { status: 404, headers })
    return new Response(await readFile(file.path), { headers: { ...headers, 'Content-Type': file.type } })
  })
  // Khung con trong cửa sổ app (trang plugin, xem trước HTML) không được tải trang web. Trang plugin tự đặt
  // location.href ra ngoài thì will-frame-navigate không bắn và CSP frame-src cũng không chặn, nên chặn ở phiên mặc định
  // (chỉ cửa sổ app dùng; trình duyệt trong app có phiên riêng).
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (d, cb) => cb({ cancel: d.resourceType === 'subFrame' }))
  agents.attachHub(hub)
  await step('app.startup.step.plugins', () => plugins.load())
  await step('app.startup.step.pluginSettings', () => plugins.applySettings(settings.get()))
  plugins.startScheduler()
  await webhooks.start().catch((e) => console.error('[plugins] webhook server', e))
  agents.attachPlugins({
    onSession: (type, a) => plugins.emit(pluginEvent(type, a, { kind: agentKind(a) })),
    onScopeConflict: (c) =>
      plugins.emit(
        pluginEvent('scope.conflict', c.agent, {
          path: c.hits[0],
          paths: c.hits,
          ownerAgentId: c.owner.agentId,
          ownerAgentName: c.owner.agentName,
          taskTitle: c.owner.title,
          entry: c.entry,
          ...(c.command ? { command: c.command } : {}),
          decision: c.decision
        })
      ),
    tools: (a, ws) =>
      plugins.toolsFor(ws.id, a.id).map((t) => ({
        name: t.mcpName,
        title: t.tool.displayName,
        description: t.tool.description,
        inputSchema: t.tool.parametersSchema,
        call: (params) =>
          plugins.callTool(t.pluginId, t.tool.name, params, {
            workspaceId: ws.id,
            workspaceName: ws.name,
            workspacePath: ws.path,
            agentId: a.id,
            agentName: a.name,
            projectPath: joinRoot(ws.path, agentFolder(ws, a))
          })
      }))
  })
  ipcMain.on(IPC.winQuit, () => void requestQuit())
  registerIpc(ptys, workspaces, agents, board, browser, settings, activity, notifier, adapters, external, secrets, oauth, approvals, skills, plugins, vaultIndexer, devServers)
  inspect.register()
  credentials.register()
  credentials.registerUi()
  ipcMain.handle(IPC.inspectSnapshot, (_e, workspaceId: string) => inspect.snapshot(String(workspaceId)))
  ipcMain.handle(IPC.inspectAct, (_e, workspaceId: string, action: InspectAction) => inspect.act(String(workspaceId), action))
  for (const w of workspaces.list()) void inspect.warm(w).catch(() => {})
  const inspectRes = app.isPackaged ? join(process.resourcesPath, 'inspect') : join(app.getAppPath(), 'resources', 'inspect')
  const wsOf = (id: unknown): Workspace => {
    const w = workspaces.get(String(id))
    if (!w) throw new Error(t('app.error.workspaceGone'))
    return w
  }
  ipcMain.handle(IPC.inspectSetup, (_e, workspaceId: string) => detectSetup(wsOf(workspaceId)))
  ipcMain.handle(IPC.inspectInstall, (_e, workspaceId: string, kind: SourceKind) => {
    if (kind !== 'vite' && kind !== 'next' && kind !== 'wordpress') throw new Error(t('app.error.unknownKind'))
    return installSetup(wsOf(workspaceId), kind, inspectRes)
  })
  ipcMain.handle(IPC.inspectUninstall, (_e, workspaceId: string) => removeWordpress(wsOf(workspaceId)))
  ipcMain.handle(IPC.inspectSetupMessage, async (_e, workspaceId: string, kind: 'vite' | 'next') => {
    const setup = await detectSetup(wsOf(workspaceId))
    const cfg = kind === 'vite' ? setup.vite?.config : setup.next?.config
    if (!cfg || (kind !== 'vite' && kind !== 'next')) throw new Error(t('app.error.noConfigFile'))
    return setupMessage(kind, cfg)
  })
  registerVoiceIpc(voice, new VocabCache(), workspaces, voiceCloud, cloudUsage)
  registerClaudeUsageIpc(claudeUsage)
  registerCliUsageIpc(cliUsage)
  registerUpdaterIpc(updater)
  registerCliLoginIpc(cliLogin, (id) => agents.pluginView().filter((v) => v.running && agentKind(v.agent) === id).length)
  registerComputerIpc(computer, agents)
  claudeUsage.sync()
  for (const id of CLI_USAGE_IDS) cliUsage[id].sync()
  registerVoiceSystemIpc({
    secrets,
    aiUrl: /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(process.env.STAG_ANTHROPIC_URL ?? '') ? process.env.STAG_ANTHROPIC_URL : undefined,
    keys: keySender,
    overlay,
    global: globalVoice,
    // Đang nói ngoài app: cửa sổ stag.ai nằm dưới / thu nhỏ nhưng vẫn phải thu âm và gửi đều đặn (Chromium hãm hẹn giờ của cửa sổ nền).
    background: (on) => {
      for (const w of BrowserWindow.getAllWindows()) w.webContents.setBackgroundThrottling(!on)
    }
  })
  // Menu (ẩn) như mặc định của Electron nhưng bỏ "Close" (Ctrl+W): Ctrl+W là phím đóng ô của app (App.tsx), còn mục
  // Close của menu mặc định đóng luôn cửa sổ app — cả khi con trỏ ở pane Trình duyệt hay trong khung widget / plugin, nơi
  // trang chính không bắt được phím.
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: 'fileMenu' },
      { role: 'editMenu' },
      { role: 'viewMenu' },
      { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'zoom' }] }
    ])
  )
  registerPaneIpc()
  initDone = true
  createWindow()
  warnRecoveredFiles()
  warnStartupErrors()
  globalVoice.sync()
  applyGeneral(settings.general())
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// Thông báo Windows cần AppUserModelID; bản dev dùng đường dẫn electron.exe như Electron khuyên.
app.setAppUserModelId(app.isPackaged ? 'ai.stag.app' : process.execPath)

if (primary) app.on('second-instance', showWindow)
else {
  quitting = true
  app.quit()
}

/** Thời gian tối đa chờ ghi nốt dữ liệu / dừng plugin lúc thoát. */
const QUIT_FLUSH_MS = 4000
/** Bộ cài chạy được thì app thoát ngay; quá chừng này là nó không chạy. */
const INSTALL_GRACE_MS = 5000
/** Đã dọn xong (hoặc đang dọn) cho lần thoát này: before-quit lần hai (app.quit() sau khi dọn) cho thoát luôn. */
let cleanedUp = false

/** Dừng mọi thứ chạy ngầm (phiên agent, terminal / dev server, hub, giọng nói…). Đồng bộ, gọi nhiều lần không sao. */
function stopEverything(): void {
  tray?.destroy()
  tray = null
  browser.shutdown()
  webhooks.stop()
  voice.shutdown()
  voiceCloud.shutdown()
  claudeUsage.shutdown()
  for (const id of CLI_USAGE_IDS) cliUsage[id].shutdown()
  cliLogin.shutdown()
  globalVoice.dispose()
  keySender.dispose()
  overlay.dispose()
  computer.dispose()
  // Ô terminal của dev server (preview_*) là phiên agent: dừng ở đây để không giữ cổng sau khi thoát.
  agents.shutdown()
  ptys.killAll()
  hub.stop()
}

/** Thoát: chờ plugin dừng (tối đa QUIT_FLUSH_MS), rồi mới thoát thật. */
async function cleanUp(): Promise<void> {
  for (const w of BrowserWindow.getAllWindows()) w.hide()
  const hadSessions = agents.runningCount() > 0
  const work = Promise.allSettled([plugins.shutdown()])
  stopEverything()
  // node-pty dừng cả cây tiến trình của terminal bất đồng bộ (dò danh sách tiến trình của console): chờ một chút.
  const settle = hadSessions ? new Promise((r) => setTimeout(r, 1200)) : Promise.resolve()
  await Promise.race([Promise.all([work, settle]), new Promise((r) => setTimeout(r, QUIT_FLUSH_MS))])
}

app.on('before-quit', (e) => {
  quitting = true
  // Bản chạy thứ hai (chỉ để báo bản đang chạy hiện cửa sổ) không có gì để dọn.
  if (cleanedUp || !primary) return
  cleanedUp = true
  e.preventDefault()
  void cleanUp()
    .catch((err) => console.error('[quit]', err))
    .finally(() => {
      if (!installOnQuit) return app.quit()
      // Bộ cài không chạy được thì app vẫn đang ẩn: mở lại thay vì để người dùng mất cửa sổ.
      setTimeout(() => (app.relaunch(), app.quit()), INSTALL_GRACE_MS)
      installOnQuit()
    })
})

/**
 * Windows đăng xuất / tắt máy: không có before-quit, tiến trình bị tắt ngay sau sự kiện → chỉ kịp dừng phiên /
 * terminal.
 */
function onSessionEnd(): void {
  quitting = true
  if (cleanedUp) return
  cleanedUp = true
  stopEverything()
}

app.on('window-all-closed', () => {
  agents.shutdown()
  hub.stop()
  ptys.killAll()
  if (process.platform !== 'darwin') app.quit()
})
