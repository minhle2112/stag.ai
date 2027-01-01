import { app, BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron'
import { IPC, type AppInfo, type PtySpawnOptions } from '@shared/ipc'
import { t } from '@shared/i18n'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { connectorSecrets, OAUTH_SECRET_PREFIX, parseMcpJson } from '@shared/connectors'
import { CLI_ADAPTERS } from '@shared/settings'
import type { ApprovalDecision, CliAdapterId, ConnectRequest, ConnectResult, Connector, ConnectorImport, ConnectorTestResult, SkillImportResult, SkillsList } from '@shared/types'
import { independentSessionEnv } from './adapters'
import { goneInherited, importInherited, inheritedConfig, removalOf, removeInherited, scanInherited, testConnector } from './connectors'
import type { SecretStore } from './secrets'
import type { OAuthService } from './oauth'
import type { ApprovalQueue } from './approvals'
import { connectFromCatalog } from './connect'
import { readSkillDir, scanSkills, type SkillLibrary } from './skills'
import type { PluginCallContext, PluginHost } from './plugins'
import type { PluginInstallRequest, PluginScaffoldRequest } from '@shared/plugins'
import type { ChatControl, ChatPermissionAnswer, ChatSendRequest } from '@shared/chat'
import type { AdapterInstallRequest, AppMeta, InstalledAdapterPatch, AppSettingsPatch, BroadcastRequest, CreateAgentRequest, CreateProjectRequest, CreateWorkspaceRequest, GridLayout, OverrideLevel, SettingsOverridesPatch, StartAgentRequest, ViewRect, Workspace } from '@shared/types'
import type { AdapterService } from './adapters'
import type { AgentService } from './agents'
import { paneWindows, toOthers } from './appWindows'
import type { AgentApiEvent, AgentCreatedEvent } from '@shared/agentApi'
import type { ExternalAdapterStore } from './externalAdapters'
import { fileThumb } from './fileThumb'
import { isRunnableFile, MEDIA_KEY, projectPath, readFileBytes, readFileText, statFiles } from './projectFiles'
import { readForEdit, writeEdit } from './fileEdit'
import { allFiles, changes, diff, listDir, searchText } from './files'
import { today } from './fsutil'
import type { ChangeStatus } from '@shared/files'
import type { Board } from './board'
import type { BrowserService } from './browser'
import type { DevServerService } from './devServer'
import type { Notifier } from './notifier'
import type { PtyManager } from './pty'
import type { SettingsStore } from './settings'
import { detectShells } from './shells'
import { prepareUserTemplates } from './templates'
import { trustClaudeFolder } from './trust'
import { createNote, inspectVaultDir, readNote, vaultTree, writeNote } from './vault'
import type { VaultActivityLog } from './vaultActivity'
import { VaultIndexer, VaultWatchers } from './vaultIndex'
import type { WorkspaceStore } from './workspace'
import { ProjectService } from './projects'
import type { VoiceService } from './voice'
import type { VocabCache } from './voiceVocab'
import type { CloudUsage, VoiceCloud } from './voiceCloud'
import { aiFix } from './voiceFix'
import { typeText, type GlobalVoice, type KeySender, type OverlayState, type VoiceOverlay } from './voiceSystem'
import { AI_FIX_SECRET, type VoiceAiInfo, type VoiceCloudInfo } from '@shared/voice'

const vaultWatchers = new VaultWatchers()

export function registerIpc(ptys: PtyManager, workspaces: WorkspaceStore, agents: AgentService, board: Board, browser: BrowserService, settings: SettingsStore, activity: VaultActivityLog, notifier: Notifier, adapters: AdapterService, external: ExternalAdapterStore, secrets: SecretStore, oauth: OAuthService, approvals: ApprovalQueue, skills: SkillLibrary, plugins: PluginHost, vaultIndexer: VaultIndexer, dev: DevServerService): void {
  ipcMain.handle(IPC.appInfo, (): AppInfo => ({ cwd: process.cwd(), platform: process.platform }))

  // Nút cửa sổ tự vẽ ở thanh tiêu đề. Đóng đi qua win.close() để vẫn theo "Bấm ×" (thu xuống khay / thoát).
  ipcMain.on(IPC.winMinimize, (e) => BrowserWindow.fromWebContents(e.sender)?.minimize())
  ipcMain.on(IPC.winToggleMaximize, (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win) return
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
  })
  ipcMain.on(IPC.winClose, (e) => BrowserWindow.fromWebContents(e.sender)?.close())
  ipcMain.on(IPC.winEdit, (e, what: unknown) => {
    if (what === 'undo' || what === 'redo' || what === 'cut' || what === 'copy' || what === 'paste' || what === 'selectAll') e.sender[what]()
  })
  ipcMain.handle(IPC.winIsMaximized, (e) => !!BrowserWindow.fromWebContents(e.sender)?.isMaximized())

  ipcMain.handle(IPC.ptySpawn, (e, opts: PtySpawnOptions) => ptys.spawn(e.sender, opts))
  ipcMain.on(IPC.ptyWrite, (_e, id: string, data: string) => ptys.write(id, data))
  ipcMain.on(IPC.ptyResize, (_e, id: string, cols: number, rows: number) => ptys.resize(id, cols, rows))
  ipcMain.on(IPC.ptyKill, (_e, id: string) => ptys.kill(id))
  ipcMain.handle(IPC.ptyClipboard, () => terminalClipboard())
  ipcMain.on(IPC.ptyReplay, (e, id: string) => e.sender.send(IPC.ptyReplayed, id, ptys.replay(id)))

  ipcMain.handle(IPC.wsList, () => workspaces.list())
  ipcMain.handle(IPC.wsPick, async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)!
    const r = await dialog.showOpenDialog(win, {
      title: t('app.dialog.pickProject'),
      defaultPath: settings.general().projectsDir || undefined,
      properties: ['openDirectory', 'createDirectory']
    })
    return r.canceled ? null : r.filePaths[0]
  })
  ipcMain.handle(IPC.wsInspect, (_e, path: string) => workspaces.inspect(path))
  // Hộp tạo workspace → "Chọn thư mục vault khác…": thư mục bất kỳ, kể cả ngoài dự án.
  ipcMain.handle(IPC.vaultPick, async (e, projectPath: string) => {
    const win = BrowserWindow.fromWebContents(e.sender)!
    const r = await dialog.showOpenDialog(win, { title: t('app.dialog.pickVault'), defaultPath: projectPath, properties: ['openDirectory', 'createDirectory'] })
    return r.canceled ? null : inspectVaultDir(r.filePaths[0], projectPath)
  })
  ipcMain.handle(IPC.wsCreate, (_e, req: CreateWorkspaceRequest) => workspaces.create(req, cliEnv('claude')))
  ipcMain.handle(IPC.wsTrust, async (_e, id: string) => {
    const ws = await workspaces.update(id, (w) => ({ ...w, trusted: true }))
    await trustClaudeFolder(ws.path, homedir(), cliEnv('claude'))
    return ws
  })
  ipcMain.handle(IPC.wsRemove, async (_e, id: string) => {
    const agentIds = (await agents.snapshot(id)).agents.map((a) => a.id)
    for (const w of paneWindows(id)) w.close()
    await agents.removeWorkspace(id)
    await workspaces.remove(id)
    await settings.forget('agent', agentIds)
    await settings.forget('workspace', [id])
  })

  const projects = new ProjectService(workspaces, agents, settings)
  ipcMain.handle(IPC.projectFolders, (_e, workspaceId: string) => projects.folders(workspaceId))
  ipcMain.handle(IPC.projectCreate, (_e, req: CreateProjectRequest) => projects.create(req))
  ipcMain.handle(IPC.projectUpdate, (_e, workspaceId: string, projectId: string, patch: { name?: string; goal?: string }) => projects.update(workspaceId, projectId, patch))
  ipcMain.handle(IPC.projectDeleteInfo, (_e, workspaceId: string, projectId: string) => projects.deleteInfo(workspaceId, projectId))
  ipcMain.handle(IPC.projectRemove, (_e, workspaceId: string, projectId: string, deleteFolder: boolean) => projects.remove(workspaceId, projectId, !!deleteFolder))
  ipcMain.handle(IPC.projectHideHint, (_e, workspaceId: string) => projects.hideHint(workspaceId))
  ipcMain.handle(IPC.agentClone, (_e, agentId: string, toProjectId: string | null) => agents.clone(agentId, toProjectId))

  ipcMain.handle(IPC.vaultTree, (_e, vaultPath: string) => vaultTree(vaultPath))
  ipcMain.handle(IPC.vaultRead, (_e, vaultPath: string, rel: string) => readNote(vaultPath, rel))
  ipcMain.handle(IPC.vaultWrite, (_e, vaultPath: string, rel: string, text: string, base: string | null) => writeNote(vaultPath, rel, text, base))
  ipcMain.handle(IPC.vaultCreate, (_e, vaultPath: string, folder: string, name: string) => createNote(vaultPath, folder, name))
  ipcMain.handle(IPC.vaultActivity, (_e, workspaceId: string) => activity.list(workspaceId))
  ipcMain.handle(IPC.openFolder, (_e, path: string) => shell.openPath(path))
  ipcMain.handle(IPC.templatesOpen, async () => shell.openPath(await prepareUserTemplates()))

  ipcMain.handle(IPC.agentSnapshot, (_e, workspaceId: string) => agents.snapshot(workspaceId))
  // Tab khung bên có thể nằm ở cửa sổ khác: báo các cửa sổ còn lại, cửa sổ vừa bấm tự biết.
  ipcMain.handle(IPC.agentCreate, async (e, req: CreateAgentRequest) => {
    const agent = await agents.create(req)
    toOthers(e.sender, IPC.agentCreated, { agent, nearAgentId: null, open: false } satisfies AgentCreatedEvent)
    return agent
  })
  ipcMain.handle(IPC.agentStart, (e, req: StartAgentRequest) => agents.start(e.sender, req))
  ipcMain.handle(IPC.agentBroadcast, (_e, req: BroadcastRequest) => agents.broadcast(req))
  ipcMain.handle(IPC.vaultCleanIndex, (_e, workspaceId: unknown) => agents.cleanIndexNow(typeof workspaceId === 'string' ? workspaceId : null))
  ipcMain.handle(IPC.chatSnapshot, (_e, agentId: string) => agents.chatSnapshot(agentId))
  ipcMain.handle(IPC.chatSend, (e, req: ChatSendRequest) => agents.chatSend(req, e.sender))
  ipcMain.handle(IPC.chatSideClose, (e, agentId: string) => agents.side.close(agentId, e.sender))
  ipcMain.handle(IPC.chatInterrupt, (_e, agentId: string) => agents.chatInterrupt(agentId))
  ipcMain.handle(IPC.chatPermission, (_e, a: ChatPermissionAnswer) => agents.chatPermission(a))
  ipcMain.handle(IPC.chatControl, (_e, agentId: string, c: ChatControl) => agents.chatControl(agentId, c))
  ipcMain.handle(IPC.chatContext, (_e, agentId: string) => agents.chatContext(agentId))
  // Đường dẫn lấy từ hộp chọn của Windows ở đây, không nhận từ renderer: thêm thư mục là mở rộng quyền đọc / sửa của agent.
  ipcMain.handle(IPC.chatAddFolder, async (e, agentId: string) => {
    const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender)!, { title: t('chat.addFolder.pick'), properties: ['openDirectory'] })
    const dir = r.canceled ? undefined : r.filePaths[0]
    if (!dir) return null
    await agents.chatAddFolder(agentId, dir)
    return dir
  })
  ipcMain.handle(IPC.agentStop, (_e, agentId: string) => agents.stop(agentId))
  ipcMain.handle(IPC.agentNewSession, (_e, agentId: string) => agents.newSession(agentId))
  ipcMain.handle(IPC.agentMcpList, (_e, agentId: string) => agents.mcpList(agentId))
  ipcMain.handle(IPC.agentMcpSet, (_e, agentId: string, key: string, on: boolean) => agents.mcpSet(agentId, key, on))
  ipcMain.handle(IPC.agentExport, async (e, agentId: unknown, to: unknown) => {
    const { name, text } = await agents.exportChat(String(agentId))
    if (to !== 'file') {
      await clipboard.writeText(text)
      return true
    }
    const win = BrowserWindow.fromWebContents(e.sender)
    const opts = { defaultPath: join(app.getPath('documents'), `${name.replace(/[\\/:*?"<>|]/g, '-')} ${today()}.md`), filters: [{ name: 'Markdown', extensions: ['md'] }] }
    const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (r.canceled || !r.filePath) return false
    await writeFile(r.filePath, text, 'utf8')
    return true
  })
  ipcMain.handle(IPC.agentRemove, async (e, agentId: string) => {
    const wsId = agents.pluginView().find((v) => v.agent.id === agentId)?.agent.workspaceId
    await agents.remove(agentId)
    if (wsId) toOthers(e.sender, IPC.agentApiEvent, { type: 'removed', workspaceId: wsId, agentId } satisfies AgentApiEvent)
    await settings.forget('agent', [agentId])
  })
  ipcMain.handle(IPC.agentLayout, (_e, workspaceId: string, layout: GridLayout, projectId?: string | null) => agents.saveLayout(workspaceId, layout, projectId))
  ipcMain.handle(IPC.agentRequestList, () => agents.requests.list())
  ipcMain.handle(IPC.agentRequestAnswer, (_e, id: string, allow: boolean | 'always') => agents.requests.answer(id, allow === 'always' ? 'always' : !!allow))

  const ws = (id: string): Workspace => {
    const w = workspaces.get(id)
    if (!w) throw new Error(t('app.error.noSuchWorkspace'))
    return w
  }
  ipcMain.handle(IPC.boardSnapshot, (_e, workspaceId: string) => board.snapshot(ws(workspaceId)))
  ipcMain.handle(IPC.taskComplete, (_e, workspaceId: string, taskId: string) => board.closeTask(ws(workspaceId), taskId, 'done'))
  ipcMain.handle(IPC.browserState, (_e, workspaceId: string) => browser.state(workspaceId))
  ipcMain.handle(IPC.browserNewTab, (_e, workspaceId: string, url?: string) => {
    ws(workspaceId)
    browser.openUserTab(workspaceId, url)
  })
  ipcMain.handle(IPC.browserCloseTab, (_e, workspaceId: string, tabId: string) => browser.closeTab(workspaceId, tabId))
  ipcMain.handle(IPC.browserActivate, (_e, workspaceId: string, tabId: string) => browser.activate(workspaceId, tabId))
  ipcMain.handle(IPC.browserNavigate, (_e, workspaceId: string, tabId: string, input: string) => browser.navigate(workspaceId, tabId, input))
  ipcMain.handle(IPC.browserBack, (_e, workspaceId: string, tabId: string) => browser.back(workspaceId, tabId))
  ipcMain.handle(IPC.browserForward, (_e, workspaceId: string, tabId: string) => browser.forward(workspaceId, tabId))
  ipcMain.handle(IPC.browserReload, (_e, workspaceId: string, tabId: string) => browser.reload(workspaceId, tabId))
  ipcMain.handle(IPC.browserZoomReset, (_e, workspaceId: string, tabId: string) => browser.zoomPage(workspaceId, tabId, 0))
  ipcMain.on(IPC.browserBounds, (e, tabId: string, rect: ViewRect | null) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (win) browser.setBounds(tabId, rect, win)
  })
  ipcMain.handle(IPC.browserStill, (_e, workspaceId: string, tabId: string) => browser.still(workspaceId, tabId))
  ipcMain.handle(IPC.browserAnswer, (_e, askId: string, allow: boolean) => browser.answer(askId, allow))
  ipcMain.handle(IPC.scopeAnswer, (_e, askId: string, allow: boolean) => board.answerScope(askId, allow))
  ipcMain.handle(IPC.taskDrop, (_e, workspaceId: string, taskId: string) => board.closeTask(ws(workspaceId), taskId, 'dropped'))
  ipcMain.handle(IPC.agentRename, async (e, agentId: string, name: string) => {
    const agent = await agents.rename(agentId, name)
    toOthers(e.sender, IPC.agentApiEvent, { type: 'updated', agent } satisfies AgentApiEvent)
    return agent
  })
  ipcMain.handle(IPC.agentReorder, (_e, workspaceId: string, orderedIds: string[]) => agents.reorder(workspaceId, orderedIds))
  ipcMain.handle(IPC.browserDevTools, (_e, workspaceId: string, tabId: string) => browser.toggleDevTools(workspaceId, tabId))
  ipcMain.handle(IPC.devServerList, (_e, workspaceId: string) => dev.list(ws(workspaceId).id))
  ipcMain.handle(IPC.devServerStart, async (_e, workspaceId: string, name: string, tabId?: string) => {
    const id = ws(workspaceId).id
    dev.startInTab(id, await dev.resolve(id, name), typeof tabId === 'string' ? tabId : undefined)
  })
  ipcMain.handle(IPC.devServerCancel, (_e, workspaceId: string, tabId: string, name: string) => dev.cancelInTab(ws(workspaceId).id, tabId, name))
  ipcMain.handle(IPC.vaultIndex, (_e, vaultPath: string) => vaultIndexer.index(vaultPath))
  ipcMain.handle(IPC.vaultSearch, (_e, vaultPath: string, query: string) => vaultIndexer.search(vaultPath, query))
  ipcMain.handle(IPC.vaultWatch, (e, vaultPath: string) => vaultWatchers.watch(vaultPath, e.sender))
  ipcMain.handle(IPC.settingsGet, () => settings.get())
  ipcMain.handle(IPC.settingsSet, (_e, patch: AppSettingsPatch) => settings.setApp(patch))
  ipcMain.handle(IPC.mediaKey, () => MEDIA_KEY)
  ipcMain.handle(IPC.frameSave, (_e, data: string) => savePasted(Buffer.from(String(data), 'base64'), 'scene', 'jpg'))
  ipcMain.handle(IPC.filesStat, (_e, workspaceId: string, rels: string[]) => statFiles(ws(workspaceId), rels))
  ipcMain.handle(IPC.filesText, (_e, workspaceId: string, rel: string, max?: number) => readFileText(ws(workspaceId), rel, max))
  ipcMain.handle(IPC.filesBytes, (_e, workspaceId: string, rel: string) => readFileBytes(ws(workspaceId), rel))
  ipcMain.handle(IPC.filesThumb, async (_e, workspaceId: string, rel: string) => fileThumb(await projectPath(ws(workspaceId), rel, true)))
  ipcMain.handle(IPC.filesOpen, async (_e, workspaceId: string, rel: string) => {
    const full = await projectPath(ws(workspaceId), rel)
    // Chương trình / script: chỉ chỉ ra trong Explorer, không chạy.
    if (isRunnableFile(full)) return shell.showItemInFolder(full)
    const err = await shell.openPath(full)
    if (err) throw new Error(err)
  })
  ipcMain.handle(IPC.filesReveal, async (_e, workspaceId: string, rel: string) => shell.showItemInFolder(await projectPath(ws(workspaceId), rel)))
  // Khung bên: Files, Changes (đường dẫn tính từ gốc workspace, files.ts chặn đường dẫn ra ngoài).
  const relArg = (v: unknown): string => {
    if (typeof v !== 'string') throw new Error(t('app.error.outsideProject'))
    return v
  }
  ipcMain.handle(IPC.filesDir, (_e, workspaceId: string, dir: unknown) => listDir(ws(workspaceId), relArg(dir)))
  ipcMain.handle(IPC.filesAll, (_e, workspaceId: string, base: unknown) => allFiles(ws(workspaceId), relArg(base)))
  ipcMain.handle(IPC.filesSearch, (_e, workspaceId: string, base: unknown, query: unknown) => searchText(ws(workspaceId), relArg(base), typeof query === 'string' ? query : ''))
  ipcMain.handle(IPC.filesChanges, (_e, workspaceId: string, base: unknown) => changes(ws(workspaceId), relArg(base)))
  ipcMain.handle(IPC.filesDiff, (_e, workspaceId: string, file: { rel?: unknown; from?: unknown; status?: unknown } | null) =>
    diff(ws(workspaceId), { rel: relArg(file?.rel), from: typeof file?.from === 'string' ? file.from : undefined, status: String(file?.status) as ChangeStatus })
  )
  ipcMain.handle(IPC.filesRead, (_e, workspaceId: string, rel: unknown) => readForEdit(ws(workspaceId), relArg(rel)))
  ipcMain.handle(IPC.filesWrite, (_e, workspaceId: string, rel: unknown, text: unknown, base: unknown) => {
    if (typeof text !== 'string' || (base !== null && typeof base !== 'string')) throw new Error(t('files.notEditable'))
    return writeEdit(ws(workspaceId), relArg(rel), text, base)
  })
  ipcMain.handle(IPC.vaultUnwatch, (e, vaultPath: string) => vaultWatchers.unwatch(vaultPath, e.sender))
  ipcMain.handle(IPC.settingsOverride, (_e, level: OverrideLevel, id: string, patch: SettingsOverridesPatch) => {
    if (level !== 'workspace' && level !== 'agent') throw new Error(t('app.error.badLevel'))
    if (!patch || typeof patch !== 'object') throw new Error(t('app.error.badOverride'))
    return settings.setOverrides(level, id, patch)
  })
  ipcMain.handle(IPC.shellsList, () => detectShells())
  ipcMain.handle(
    IPC.appMeta,
    (): AppMeta => ({
      version: app.getVersion(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      userData: app.getPath('userData'),
      packaged: app.isPackaged
    })
  )
  ipcMain.handle(IPC.pickFolder, async (e, title: string, defaultPath?: string) => {
    const win = BrowserWindow.fromWebContents(e.sender)!
    const r = await dialog.showOpenDialog(win, { title, defaultPath: defaultPath || undefined, properties: ['openDirectory', 'createDirectory'] })
    return r.canceled ? null : r.filePaths[0]
  })
  ipcMain.handle(IPC.notifyTest, () => notifier.test())
  ipcMain.handle(IPC.adapterCheck, (_e, id: string) => {
    if (id !== 'claude' && id !== 'codex' && id !== 'antigravity') throw new Error(t('app.error.badAdapter'))
    return adapters.check(id)
  })
  ipcMain.handle(IPC.adapterExtList, () => external.list())
  ipcMain.handle(IPC.adapterExtInstall, (_e, req: AdapterInstallRequest) => {
    if (req?.type !== 'npm' && req?.type !== 'local') throw new Error(t('app.error.badInstallMethod'))
    if (req.type === 'npm' && typeof req.name !== 'string') throw new Error(t('app.error.noPackageName'))
    if (req.type === 'local' && typeof req.path !== 'string') throw new Error(t('app.error.noPath'))
    return external.install(req)
  })
  ipcMain.handle(IPC.adapterExtRemove, (_e, id: string) => external.remove(String(id)))
  ipcMain.handle(IPC.adapterExtUpdate, (_e, id: string, patch: InstalledAdapterPatch) => external.update(String(id), patch ?? {}))
  ipcMain.handle(IPC.adapterExtCheck, (_e, id: string, runVersion?: unknown) => external.check(String(id), runVersion === true))
  // ---- Connector (MCP) + bí mật ----
  /** Thư mục chạy thử / quét: thư mục dự án của workspace (máy chủ phạm vi local / project phụ thuộc nó), không có thì thư mục nhà. */
  const cwdOf = (workspaceId?: string | null): string => (workspaceId && workspaces.get(workspaceId)?.path) || homedir()
  const cliEnv = (id: CliAdapterId): NodeJS.ProcessEnv => ({ ...independentSessionEnv(process.env), ...adapters.env(id) })
  /** Lưu bí mật tách ra khi nhập (tên trùng bí mật đã có → không ghi đè, báo lại) rồi thêm connector. */
  const saveImport = async (parsed: ReturnType<typeof parseMcpJson>): Promise<ConnectorImport> => {
    const fresh = parsed.secrets.filter((x) => !secrets.has(x.name))
    const kept = parsed.secrets.filter((x) => secrets.has(x.name)).map((x) => x.name)
    if (parsed.connectors.length) {
      if (fresh.length) await secrets.setMany(fresh)
      await settings.addConnectors(parsed.connectors)
    }
    const errors = [...parsed.errors, ...kept.map((n) => t('app.error.secretKept', { name: n }))]
    return { connectors: parsed.connectors, secrets: fresh.map((x) => x.name), errors }
  }
  const takenIds = (): string[] => settings.get().app.connectors.items.map((c) => c.id)
  ipcMain.handle(IPC.connectorSave, (_e, c: Connector, prevId?: string) => {
    if (!c || typeof c !== 'object') throw new Error(t('app.error.badConnector'))
    return settings.saveConnector(c, typeof prevId === 'string' ? prevId : undefined)
  })
  ipcMain.handle(IPC.connectorRemove, (_e, id: string) => settings.removeConnector(String(id)))
  ipcMain.handle(IPC.connectorImport, (_e, text: string) => saveImport(parseMcpJson(String(text ?? ''), takenIds())))
  ipcMain.handle(IPC.connectorCopy, async (_e, runtime: CliAdapterId, name: string, workspaceId?: string) => {
    if (!CLI_ADAPTERS.includes(runtime)) throw new Error(t('app.error.badCli'))
    const exe = runtime === 'codex' ? (await adapters.exe('codex')).path : ''
    const config = await inheritedConfig(runtime, String(name), exe, cwdOf(workspaceId), cliEnv(runtime))
    if (!config) throw new Error(t('app.error.copyConfig', { name: String(name) }))
    return saveImport(importInherited(String(name), config, takenIds()))
  })
  /** Thử kết nối (làm mới token OAuth trước) rồi lưu danh sách tool. */
  const runTest = async (id: string, workspaceId?: string): Promise<ConnectorTestResult> => {
    const c = settings.get().app.connectors.items.find((x) => x.id === id)
    if (!c) throw new Error(t('app.error.noConnector'))
    let fresh: Map<string, string>
    try {
      fresh = await oauth.fresh(c.oauth ? [{ name: c.bearerSecret, label: c.label || c.id }] : [])
    } catch (e) {
      return { ok: false, server: '', tools: [], error: (e as Error).message, ms: 0 }
    }
    const r = await testConnector(c, (n) => fresh.get(n) ?? secrets.get(n), cwdOf(workspaceId), independentSessionEnv(process.env))
    // Lưu danh sách tool để chọn mức cho từng tool (connector có thể vừa bị sửa / gỡ trong lúc chờ).
    const cur = settings.get().app.connectors.items.find((x) => x.id === id)
    if (r.ok && cur) await settings.saveConnector({ ...cur, tools: r.tools, testedAt: new Date().toISOString() })
    return r
  }
  ipcMain.handle(IPC.connectorTest, (_e, id: string, workspaceId?: string) => runTest(String(id), workspaceId))
  ipcMain.handle(IPC.connectorConnect, async (_e, req: ConnectRequest, workspaceId?: string): Promise<ConnectResult> => {
    if (!req || typeof req.slug !== 'string' || typeof req.method !== 'string' || !req.access) throw new Error(t('app.error.badConnect'))
    const id = await connectFromCatalog(req, { settings, secrets, oauth })
    return { id, test: await runTest(id, workspaceId) }
  })
  ipcMain.handle(IPC.connectorConnectCancel, () => oauth.cancel())
  ipcMain.handle(IPC.connectorReauth, async (_e, id: string, workspaceId?: string) => {
    const c = settings.get().app.connectors.items.find((x) => x.id === id)
    if (!c?.oauth) throw new Error(t('app.error.notOauth'))
    await oauth.relogin(c.bearerSecret)
    return runTest(c.id, workspaceId)
  })
  ipcMain.handle(IPC.approvalsList, () => approvals.list())
  ipcMain.handle(IPC.approvalsAnswer, (_e, id: string, decision: ApprovalDecision) => {
    if (decision !== 'allow' && decision !== 'always' && decision !== 'deny') throw new Error(t('app.error.badDecision'))
    approvals.answer(String(id), decision)
  })
  ipcMain.handle(IPC.connectorScan, async (_e, runtime: CliAdapterId, workspaceId?: string) => {
    if (!CLI_ADAPTERS.includes(runtime)) throw new Error(t('app.error.badCli'))
    const cwd = cwdOf(workspaceId)
    // Antigravity: chỉ đọc file cấu hình, không cần chạy agy.
    let exe = ''
    try {
      if (runtime !== 'antigravity') exe = (await adapters.exe(runtime)).path
    } catch (e) {
      return { runtime, cwd, servers: [], error: (e as Error).message, scannedAt: new Date().toISOString() }
    }
    const scan = await scanInherited(runtime, exe, cwd, cliEnv(runtime))
    if (!scan.error) {
      // Gỡ ngoài app (lệnh của CLI, trang claude.ai): công tắc cũ còn lại làm nó hiện mãi như chưa gỡ.
      const names = [...new Set([...settings.inheritedNames(runtime), ...(await agents.mcpSeenNames(runtime))])]
      const gone = new Set((await goneInherited(runtime, names, scan.servers.map((s) => s.name), [cwd, ...agents.folders()], cliEnv(runtime))).map((n) => `${runtime}:${n}`))
      if (gone.size) {
        await settings.forgetInherited((k) => gone.has(k))
        await agents.forgetMcp(runtime, (k) => gone.has(k))
      }
    }
    return scan
  })
  ipcMain.handle(IPC.connectorUninstall, async (_e, runtime: CliAdapterId, name: string, workspaceId?: string) => {
    if (!CLI_ADAPTERS.includes(runtime) || typeof name !== 'string' || !name) throw new Error(t('app.error.badCli'))
    const cwd = cwdOf(workspaceId)
    const env = cliEnv(runtime)
    const how = await removeInherited(runtime, name, runtime === 'antigravity' ? '' : (await adapters.exe(runtime)).path, cwd, env)
    // Cùng tên còn ở phạm vi khác thì công tắc vẫn có nghĩa. Gỡ plugin là gỡ mọi máy chủ của nó.
    const plugin = how.type === 'plugin' ? `${runtime}:${name.split(':').slice(0, 2).join(':')}:` : null
    const gone = (key: string): boolean => (plugin ? key.startsWith(plugin) : key === `${runtime}:${name}`)
    if (plugin || !(await removalOf(runtime, name, cwd, env))) await settings.forgetInherited(gone)
    await agents.mcpUninstalled(runtime, gone)
  })
  ipcMain.handle(IPC.secretsList, () => secrets.list())
  ipcMain.handle(IPC.secretsSet, (_e, name: string, value: string) => {
    if (typeof name !== 'string' || typeof value !== 'string') throw new Error(t('app.error.badSecret'))
    if (name.trim().toUpperCase().startsWith(OAUTH_SECRET_PREFIX)) throw new Error(t('app.error.oauthPrefix', { prefix: OAUTH_SECRET_PREFIX }))
    return secrets.set(name.trim(), value)
  })
  ipcMain.handle(IPC.secretsRemove, (_e, name: string) => {
    const users = settings.get().app.connectors.items.filter((c) => connectorSecrets(c).includes(name)).map((c) => c.id)
    if (users.length) throw new Error(t('app.error.secretInUse', { name: String(name), users: users.join(', ') }))
    return secrets.remove(String(name))
  })
  // ---- Skill ----
  const skillsList = async (): Promise<SkillsList> => ({ library: await skills.list(), catalog: await skills.catalog() })
  const imported = async (r: { added: string[]; skipped: Array<{ name: string; reason: string }> }): Promise<SkillImportResult> => ({ ...r, list: await skillsList() })
  /** Chỉ đọc file tên SKILL.md (skill có sẵn của CLI, đường dẫn lấy từ lần quét). */
  const skillMdPath = (p: unknown): string => {
    if (typeof p !== 'string' || !/^skill\.md$/i.test(basename(p))) throw new Error(t('app.error.badSkillPath'))
    return p
  }
  ipcMain.handle(IPC.skillsList, () => skillsList())
  ipcMain.handle(IPC.skillsRead, (_e, name: string) => skills.read(String(name)))
  ipcMain.handle(IPC.skillsReadPath, (_e, path: string) => readSkillDir(dirname(skillMdPath(path)), false))
  ipcMain.handle(IPC.skillsCatalogDoc, (_e, slug: string) => skills.catalogDoc(String(slug)))
  ipcMain.handle(IPC.skillsCreate, async (_e, name: string, description: string) => {
    await skills.create(String(name ?? '').trim(), String(description ?? ''))
    return skillsList()
  })
  ipcMain.handle(IPC.skillsSave, async (_e, name: string, md: string) => {
    const r = await skills.save(String(name), String(md ?? ''))
    if (r.name !== name) await settings.renameSkill(name, r.name)
    return { ...r, list: await skillsList() }
  })
  ipcMain.handle(IPC.skillsRemove, async (_e, name: string) => {
    await skills.remove(String(name))
    await settings.renameSkill(name, null)
    return skillsList()
  })
  ipcMain.handle(IPC.skillsImport, async (e, kind: 'folder' | 'zip') => {
    const win = BrowserWindow.fromWebContents(e.sender)!
    const r = await dialog.showOpenDialog(win, {
      title: kind === 'zip' ? t('app.dialog.pickSkillZip') : t('app.dialog.pickSkillDir'),
      properties: kind === 'zip' ? ['openFile'] : ['openDirectory'],
      filters: kind === 'zip' ? [{ name: 'Zip', extensions: ['zip', 'skill'] }] : undefined
    })
    if (r.canceled || !r.filePaths[0]) return null
    return imported(kind === 'zip' ? await skills.importZip(r.filePaths[0]) : await skills.importDir(r.filePaths[0], { kind: 'folder', from: r.filePaths[0] }))
  })
  ipcMain.handle(IPC.skillsInstall, async (_e, slug: string) => imported(await skills.installCatalog(String(slug))))
  ipcMain.handle(IPC.skillsCopy, async (_e, runtime: CliAdapterId, path: string) => {
    if (!CLI_ADAPTERS.includes(runtime)) throw new Error(t('app.error.badCli'))
    return imported(await skills.importDir(dirname(skillMdPath(path)), { kind: runtime, from: path }))
  })
  ipcMain.handle(IPC.skillsScan, (_e, runtime: CliAdapterId, workspaceId?: string) => {
    if (!CLI_ADAPTERS.includes(runtime)) throw new Error(t('app.error.badCli'))
    return scanSkills(runtime, cwdOf(workspaceId), async () => (await adapters.exe('codex')).path, cliEnv(runtime))
  })
  ipcMain.handle(IPC.skillsReveal, async (_e, target: string) => {
    const dir = typeof target === 'string' && /^skill\.md$/i.test(basename(target)) ? dirname(target) : (await skills.read(String(target))).dir
    const err = await shell.openPath(dir)
    if (err) throw new Error(err)
  })
  // ---- Plugin ----
  const pluginId = (id: unknown): string => {
    if (typeof id !== 'string' || !id) throw new Error(t('app.error.badPluginId'))
    return id
  }
  ipcMain.handle(IPC.pluginsList, () => plugins.list())
  ipcMain.handle(IPC.pluginsInstall, (_e, req: PluginInstallRequest) => {
    if (req?.type === 'npm' && typeof req.name === 'string') return plugins.install({ type: 'npm', name: req.name, version: typeof req.version === 'string' ? req.version : undefined })
    if (req?.type === 'local' && typeof req.path === 'string') return plugins.install({ type: 'local', path: req.path })
    if (req?.type === 'catalog' && typeof req.slug === 'string') return plugins.install({ type: 'catalog', slug: req.slug })
    throw new Error(t('app.error.badInstall'))
  })
  ipcMain.handle(IPC.pluginsApprove, (_e, id: string) => plugins.approve(pluginId(id)))
  ipcMain.handle(IPC.pluginsRemove, async (_e, id: string) => {
    await plugins.remove(pluginId(id))
    return plugins.list()
  })
  ipcMain.handle(IPC.pluginsReload, (_e, id: string) => plugins.reload(pluginId(id)))
  ipcMain.handle(IPC.pluginsRestart, (_e, id: string) => plugins.restart(pluginId(id)))
  ipcMain.handle(IPC.pluginsConfig, (_e, id: string, config: Record<string, unknown>) => plugins.setConfig(pluginId(id), config && typeof config === 'object' ? config : {}))
  ipcMain.handle(IPC.pluginsHealth, (_e, id: string) => plugins.health(pluginId(id)))
  const callContext = (workspaceId?: string, agentId?: string): PluginCallContext => {
    const ws = typeof workspaceId === 'string' ? workspaces.get(workspaceId) : undefined
    const agent = typeof agentId === 'string' ? agents.pluginView().find((x) => x.agent.id === agentId)?.agent : undefined
    return { workspaceId: ws?.id, workspaceName: ws?.name, workspacePath: ws?.path, agentId: agent?.id, agentName: agent?.name }
  }
  ipcMain.handle(IPC.pluginsSlot, (_e, id: string, slotId: string, workspaceId?: string, agentId?: string) =>
    plugins.runSlot(pluginId(id), String(slotId), callContext(workspaceId, agentId))
  )
  ipcMain.handle(IPC.pluginsBridge, (_e, id: string, method: string, params: Record<string, unknown>, workspaceId?: string, agentId?: string) =>
    plugins.bridge(pluginId(id), String(method), params && typeof params === 'object' ? params : {}, callContext(workspaceId, agentId))
  )
  ipcMain.handle(IPC.pluginsCatalog, () => plugins.catalog())
  ipcMain.handle(IPC.pluginsScaffold, (_e, req: PluginScaffoldRequest) => {
    if (!req || typeof req.parentDir !== 'string' || typeof req.name !== 'string' || typeof req.id !== 'string') throw new Error(t('app.error.badScaffold'))
    return plugins.scaffold({ parentDir: req.parentDir, name: req.name, id: req.id, template: req.template === 'page' ? 'page' : 'basic' })
  })
  ipcMain.handle(IPC.pluginsRunJob, (_e, id: string, key: string) => plugins.runJob(pluginId(id), String(key), 'manual'))
  ipcMain.handle(IPC.pluginsRotateWebhook, (_e, id: string) => plugins.rotateWebhookToken(pluginId(id)))
  ipcMain.handle(IPC.pickFile, async (e, title: string, defaultPath?: string, filters?: unknown) => {
    const win = BrowserWindow.fromWebContents(e.sender)!
    // filters: [{ name, extensions }] (vd. trang plugin chọn video / phụ đề); vắng = chọn chương trình (.exe) như trước.
    const given = (Array.isArray(filters) ? filters : [])
      .map((f) => ({
        name: String((f as { name?: unknown })?.name ?? '').slice(0, 80),
        extensions: (Array.isArray((f as { extensions?: unknown })?.extensions) ? ((f as { extensions: unknown[] }).extensions) : [])
          .map((x) => String(x).replace(/^\./, '').toLowerCase())
          .filter((x) => /^[a-z0-9]{1,10}$|^\*$/.test(x))
          .slice(0, 30)
      }))
      .filter((f) => f.name && f.extensions.length)
      .slice(0, 5)
    const r = await dialog.showOpenDialog(win, {
      title: String(title ?? '').slice(0, 200),
      defaultPath: defaultPath || undefined,
      properties: ['openFile'],
      filters: given.length ? given : [{ name: t('app.dialog.programs'), extensions: ['exe'] }]
    })
    return r.canceled ? null : r.filePaths[0]
  })
  ipcMain.handle(IPC.browserClearData, (_e, workspaceId?: string) => browser.clearData(typeof workspaceId === 'string' && workspaceId ? ws(workspaceId).id : undefined))
}

/** Gõ bằng giọng nói (V1): model + nhận dạng. Âm thanh chỉ đi renderer → main → tiến trình nhận dạng, không ghi ra đĩa. */
export function registerVoiceIpc(voice: VoiceService, vocab: VocabCache, workspaces: WorkspaceStore, cloud: VoiceCloud, usage: CloudUsage): void {
  const sessionId = (v: unknown): string => {
    if (typeof v !== 'string' || !/^[\w-]{1,64}$/.test(v)) throw new Error(t('app.error.badVoiceId'))
    return v
  }
  ipcMain.handle(IPC.voiceCloudInfo, (): VoiceCloudInfo => ({ hasKey: cloud.hasKey(), monthSeconds: Math.round(usage.month()) }))
  ipcMain.handle(IPC.voiceCloudStart, (e, id: unknown, terms: unknown) => {
    const words = Array.isArray(terms) ? terms.filter((x): x is string => typeof x === 'string' && x.length <= 80).slice(0, 300) : []
    const sid = sessionId(id)
    const sender = e.sender
    cloud.start(
      sid,
      words,
      (final, partial) => {
        if (!sender.isDestroyed()) sender.send(IPC.voiceCloudText, sid, final, partial)
      },
      (error) => {
        if (!sender.isDestroyed()) sender.send(IPC.voiceCloudText, sid, '', '', error)
      }
    )
  })
  ipcMain.on(IPC.voiceCloudAudio, (_e, id: unknown, samples: unknown) => {
    // Renderer gửi từng khúc ~0,1–0,5 s; chặn khúc lớn bất thường.
    if (typeof id === 'string' && samples instanceof Float32Array && samples.length <= 30 * 16000) cloud.audio(id, samples)
  })
  ipcMain.handle(IPC.voiceCloudEnd, (_e, id: unknown) => cloud.end(sessionId(id)))
  ipcMain.on(IPC.voiceCloudCancel, (_e, id: unknown) => {
    if (typeof id === 'string') cloud.cancel(id)
  })
  ipcMain.handle(IPC.voiceCloudTest, () => cloud.test())

  ipcMain.handle(IPC.voiceStatus, () => voice.get())
  ipcMain.handle(IPC.voiceDownload, () => {
    void voice.download()
  })
  ipcMain.handle(IPC.voiceCancel, () => voice.cancelDownload())
  ipcMain.handle(IPC.voiceRemove, () => voice.removeModel())
  ipcMain.handle(IPC.voicePrewarm, () => voice.prewarm())
  ipcMain.handle(IPC.voiceUnload, () => voice.unload())
  ipcMain.handle(IPC.voiceTranscribe, (_e, samples: unknown, hotwords: unknown) => {
    if (!(samples instanceof Float32Array) || samples.length === 0) throw new Error(t('app.error.noAudio'))
    // Renderer đã cắt đoạn ≤ 12 s; chặn đoạn quá dài (model chỉ chứa ~20 s).
    if (samples.length > 30 * 16000) throw new Error(t('app.error.audioTooLong'))
    const words = Array.isArray(hotwords) ? hotwords.filter((x): x is string => typeof x === 'string') : []
    return voice.transcribe(samples, words)
  })
  ipcMain.handle(IPC.voiceVocab, (_e, workspaceId: unknown) => {
    const ws = typeof workspaceId === 'string' ? workspaces.get(workspaceId) : undefined
    return ws?.path ? vocab.get(ws.path) : []
  })
}

/** Gõ bằng giọng nói V4 (tuỳ chọn): sửa bằng AI, gõ vào ứng dụng khác (phím tắt toàn hệ thống, ô nổi, dán). */
export function registerVoiceSystemIpc(d: {
  secrets: SecretStore
  aiUrl?: string
  keys: KeySender
  overlay: VoiceOverlay
  global: GlobalVoice
  background: (on: boolean) => void
}): void {
  const key = (): string => {
    const k = d.secrets.get(AI_FIX_SECRET)
    if (!k) throw new Error(t('app.error.noAiKey'))
    return k
  }
  const strings = (v: unknown, max: number): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length <= 80).slice(0, max) : [])
  ipcMain.handle(IPC.voiceAiInfo, (): VoiceAiInfo => ({ hasKey: !!d.secrets.get(AI_FIX_SECRET) }))
  ipcMain.handle(IPC.voiceAiFix, (_e, text: unknown, terms: unknown) => {
    if (typeof text !== 'string' || !text.trim() || text.length > 4000) throw new Error(t('app.error.noTextToFix'))
    return aiFix({ key: key(), text, terms: strings(terms, 300), url: d.aiUrl })
  })
  ipcMain.handle(IPC.voiceAiTest, async () => {
    await aiFix({ key: key(), text: 'xin chào', terms: [], url: d.aiUrl }) // i18n-ignore: Vietnamese sample text for the Vietnamese spell-fix test call
  })
  ipcMain.handle(IPC.voiceGlobalInfo, () => ({ error: d.global.error }))
  ipcMain.on(IPC.voiceOverlay, (_e, s: unknown) => {
    const st = s && typeof s === 'object' ? (s as OverlayState) : { phase: 'idle' as const }
    const active = st.phase !== 'idle' && st.phase !== 'error'
    d.global.setActive(active)
    d.background(st.phase !== 'idle')
    // Bật sẵn bộ nhấn phím trong lúc người dùng nói (PowerShell khởi động ~1 s).
    if (st.phase === 'opening') void d.keys.warm().catch(() => {})
    void d.overlay.update({
      phase: st.phase,
      text: typeof st.text === 'string' ? st.text.slice(-400) : '',
      partial: typeof st.partial === 'string' ? st.partial.slice(-200) : '',
      level: typeof st.level === 'number' ? st.level : 0,
      error: typeof st.error === 'string' ? st.error.slice(0, 300) : '',
      hotkey: typeof st.hotkey === 'string' ? st.hotkey.slice(0, 40) : ''
    })
  })
  ipcMain.handle(IPC.voiceType, (_e, text: unknown, send: unknown) => {
    if (typeof text !== 'string' || text.length > 20000) throw new Error(t('app.error.badText'))
    return typeText(d.keys, text, send === true)
  })
}

/**
 * Clipboard để dán vào terminal (Ctrl+V trong ô agent). Có chữ thì trả chữ; chỉ có ảnh (chụp màn hình) thì lưu ra file PNG
 * tạm và trả đường dẫn — Claude Code / Codex tự nhận đường dẫn ảnh được dán thành ảnh đính kèm. File cũ hơn một ngày bị dọn.
 */
async function terminalClipboard(): Promise<{ text: string } | { imagePath: string } | null> {
  const text = await clipboard.readText().catch(() => '')
  if (text) return { text }
  const items = await clipboard.read().catch(() => [] as Electron.ClipboardItem[])
  const item = items.find((it) => it.types.includes('image/png'))
  if (!item) return null
  const png = Buffer.from(await (await item.getType('image/png')).arrayBuffer())
  return { imagePath: await savePasted(png, 'paste', 'png') }
}

/** Ghi ảnh vào thư mục tạm của app (tự dọn sau một ngày) cho CLI đọc bằng đường dẫn. */
async function savePasted(data: Buffer, name: string, ext: 'png' | 'jpg'): Promise<string> {
  const dir = join(tmpdir(), 'stag.ai-paste')
  await mkdir(dir, { recursive: true })
  const cutoff = Date.now() - 24 * 60 * 60 * 1000
  for (const name of await readdir(dir).catch(() => [] as string[])) {
    const file = join(dir, name)
    const mtime = (await stat(file).catch(() => null))?.mtimeMs ?? Infinity
    if (mtime < cutoff) await rm(file, { force: true }).catch(() => {})
  }
  const file = join(dir, `${name}-${Date.now()}.${ext}`)
  await writeFile(file, data)
  return file
}
