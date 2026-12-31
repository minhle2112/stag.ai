import type { ChatContextUsage, ChatControl, ChatEvent, ChatPermissionAnswer, ChatSendRequest, ChatSnapshot } from '@shared/chat'
import type { InstalledPlugin, PluginCatalogEntry, PluginInstallRequest, PluginJobRun, PluginScaffoldRequest } from '@shared/plugins'
import type { VoiceAiInfo, VoiceCloudInfo, VoiceResult, VoiceStatus } from '@shared/voice'
import type { DevServerList } from '@shared/launch'
import type { ClaudeUsageState } from '@shared/claudeUsage'
import type { CliUsageId, CliUsageState } from '@shared/cliUsage'
import type { CliLoginState } from '@shared/cliLogin'
import type { ReleaseNotes, UpdateState } from '@shared/update'
import { CU_IPC, type ComputerAttach, type ComputerCommand, type ComputerState, type ComputerWindow } from '@shared/computer'
import type { ThemeState } from '@shared/theme'
import type { Locale } from '@shared/i18n/types'
import type { ChangedFile, Changes, DirEntry, FileDiff, FileEdit, FileList, TextHits } from '@shared/files'
import type { InspectAction, InspectActionResult, InspectSnapshot, SourceKind, SourceSetup } from '@shared/inspect'
import type { CredentialInput, CredentialLogEntry, CredentialNotice, CredentialPatch, CredentialsState, CredentialView, ImportKind, ImportPreview, TotpPreview } from '@shared/credentials'
import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { HotkeyId } from '@shared/hotkeys'
import { IPC, type AppInfo, type PaneDrag, type PaneDrop, type PaneOpen, type PtyExit, type PtyReplay, type PtySpawnOptions } from '@shared/ipc'
import type { AgentApiEvent, AgentCreatedEvent, AgentRequest } from '@shared/agentApi'
import type {
  Agent,
  AgentRun,
  AgentsSnapshot,
  BroadcastRequest,
  BroadcastResult,
  AdapterInstallRequest,
  AdapterStatus,
  ExternalAdapterStatus,
  InstalledAdapter,
  InstalledAdapterPatch,
  AppMeta,
  AppSettingsPatch,
  CliAdapterId,
  ApprovalDecision,
  ConnectRequest,
  ConnectResult,
  ToolApproval,
  Connector,
  ConnectorImport,
  ConnectorTestResult,
  SkillDoc,
  SkillImportResult,
  SkillScan,
  SkillsList,
  AgentMcpList,
  InheritedScan,
  SecretsList,
  FileStat,
  FileText,
  BoardSnapshot,
  BrowserPermissionAsk,
  NoteWriteResult,
  IndexCleanResult,
  OverrideLevel,
  Settings,
  SettingsOverridesPatch,
  ShellInfo,
  VaultActivity,
  BrowserState,
  CreateAgentRequest,
  CreateWorkspaceRequest,
  GridLayout,
  StartAgentRequest,
  Task,
  ViewRect,
  CreateWorkspaceResult,
  VaultIndex,
  VaultCandidate,
  VaultNode,
  VaultSearchHit,
  Workspace,
  WorkspaceFolder,
  WorkspaceInspection,
  CreateProjectRequest,
  CreateProjectResult,
  ProjectDeleteInfo
} from '@shared/types'

const api = {
  appInfo: (): Promise<AppInfo> => ipcRenderer.invoke(IPC.appInfo),
  /** Nút thu nhỏ / phóng to / đóng tự vẽ ở thanh tiêu đề. */
  win: {
    minimize: (): void => ipcRenderer.send(IPC.winMinimize),
    toggleMaximize: (): void => ipcRenderer.send(IPC.winToggleMaximize),
    close: (): void => ipcRenderer.send(IPC.winClose),
    /** Menu Sửa: làm trên ô đang có con trỏ. */
    edit: (what: 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'selectAll'): void => ipcRenderer.send(IPC.winEdit, what),
    /** Thoát hẳn (hỏi lại nếu còn phiên chạy), khác nút × có thể chỉ thu xuống khay. */
    quit: (): void => ipcRenderer.send(IPC.winQuit),
    isMaximized: (): Promise<boolean> => ipcRenderer.invoke(IPC.winIsMaximized),
    onMaximized(cb: (maximized: boolean) => void): () => void {
      const fn = (_e: IpcRendererEvent, maximized: boolean): void => cb(maximized)
      ipcRenderer.on(IPC.winMaximized, fn)
      return () => ipcRenderer.removeListener(IPC.winMaximized, fn)
    },
    /** Ctrl + cuộn trên iframe trong trang app (xem zoom.ts). */
    onZoomWheel(cb: (dir: 1 | -1, at: { x: number; y: number }) => void): () => void {
      const fn = (_e: IpcRendererEvent, dir: 1 | -1, at: { x: number; y: number }): void => cb(dir, at)
      ipcRenderer.on(IPC.winZoomWheel, fn)
      return () => ipcRenderer.removeListener(IPC.winZoomWheel, fn)
    }
  },
  /** Tab khung bên tách ra cửa sổ riêng. */
  pane: {
    open: (p: PaneOpen): Promise<void> => ipcRenderer.invoke(IPC.paneOpen, p),
    /** Đưa cửa sổ lên trước; `id` null = cửa sổ chính. */
    focus: (wsId: string, id: string | null): void => ipcRenderer.send(IPC.paneFocus, wsId, id),
    /** Trả lời onClosing. 'wait': đang hỏi người dùng, đừng đóng cưỡng bức; 'stay': người dùng thôi; không truyền: đóng đi. */
    close: (answer?: 'wait' | 'stay'): void => ipcRenderer.send(IPC.paneClose, answer),
    /** Tab đang kéo khỏi hàng, gọi mỗi lần con trỏ đi; null = về lại hàng hoặc bỏ. */
    drag: (d: PaneDrag | null): void => ipcRenderer.send(IPC.paneDrag, d),
    drop: (): Promise<PaneDrop> => ipcRenderer.invoke(IPC.paneDrop),
    moveTo: (at: { x: number; y: number }): void => ipcRenderer.send(IPC.paneMove, at),
    onDropHint(cb: (on: boolean) => void): () => void {
      const fn = (_e: IpcRendererEvent, on: boolean): void => cb(on)
      ipcRenderer.on(IPC.paneDropHint, fn)
      return () => ipcRenderer.removeListener(IPC.paneDropHint, fn)
    },
    onClosing(cb: () => void): () => void {
      const fn = (): void => cb()
      ipcRenderer.on(IPC.paneClosing, fn)
      return () => ipcRenderer.removeListener(IPC.paneClosing, fn)
    },
    onClosed(cb: (wsId: string, id: string) => void): () => void {
      const fn = (_e: IpcRendererEvent, wsId: string, id: string): void => cb(wsId, id)
      ipcRenderer.on(IPC.paneClosed, fn)
      return () => ipcRenderer.removeListener(IPC.paneClosed, fn)
    }
  },
  pty: {
    spawn: (opts: PtySpawnOptions): Promise<string> => ipcRenderer.invoke(IPC.ptySpawn, opts),
    write: (id: string, data: string): void => ipcRenderer.send(IPC.ptyWrite, id, data),
    resize: (id: string, cols: number, rows: number): void => ipcRenderer.send(IPC.ptyResize, id, cols, rows),
    kill: (id: string): void => ipcRenderer.send(IPC.ptyKill, id),
    /** Clipboard để dán vào terminal: chữ, hoặc đường dẫn file PNG tạm khi clipboard chỉ có ảnh; null = trống. */
    clipboard: (): Promise<{ text: string } | { imagePath: string } | null> => ipcRenderer.invoke(IPC.ptyClipboard),
    onData(id: string, cb: (data: string) => void): () => void {
      const fn = (_e: IpcRendererEvent, pid: string, data: string): void => {
        if (pid === id) cb(data)
      }
      ipcRenderer.on(IPC.ptyData, fn)
      return () => ipcRenderer.removeListener(IPC.ptyData, fn)
    },
    onExit(id: string, cb: (exit: PtyExit) => void): () => void {
      const fn = (_e: IpcRendererEvent, pid: string, exit: PtyExit): void => {
        if (pid === id) cb(exit)
      }
      ipcRenderer.on(IPC.ptyExit, fn)
      return () => ipcRenderer.removeListener(IPC.ptyExit, fn)
    },
    /** Xin lại chữ đã có của một terminal; tới qua onReplay, sau mọi onAnyData trước nó. */
    replay: (id: string): void => ipcRenderer.send(IPC.ptyReplay, id),
    onReplay(cb: (id: string, r: PtyReplay) => void): () => void {
      const fn = (_e: IpcRendererEvent, id: string, r: PtyReplay): void => cb(id, r)
      ipcRenderer.on(IPC.ptyReplayed, fn)
      return () => ipcRenderer.removeListener(IPC.ptyReplayed, fn)
    },
    /** Nhận dữ liệu của mọi terminal (để không mất phần in ra trước khi ô kịp gắn vào). */
    onAnyData(cb: (id: string, data: string) => void): () => void {
      const fn = (_e: IpcRendererEvent, id: string, data: string): void => cb(id, data)
      ipcRenderer.on(IPC.ptyData, fn)
      return () => ipcRenderer.removeListener(IPC.ptyData, fn)
    },
    onAnyExit(cb: (id: string, exit: PtyExit) => void): () => void {
      const fn = (_e: IpcRendererEvent, id: string, exit: PtyExit): void => cb(id, exit)
      ipcRenderer.on(IPC.ptyExit, fn)
      return () => ipcRenderer.removeListener(IPC.ptyExit, fn)
    }
  },
  chat: {
    snapshot: (agentId: string): Promise<ChatSnapshot> => ipcRenderer.invoke(IPC.chatSnapshot, agentId),
    send: (req: ChatSendRequest): Promise<void> => ipcRenderer.invoke(IPC.chatSend, req),
    interrupt: (agentId: string): Promise<void> => ipcRenderer.invoke(IPC.chatInterrupt, agentId),
    permission: (answer: ChatPermissionAnswer): Promise<void> => ipcRenderer.invoke(IPC.chatPermission, answer),
    control: (agentId: string, c: ChatControl): Promise<void> => ipcRenderer.invoke(IPC.chatControl, agentId, c),
    context: (agentId: string): Promise<ChatContextUsage> => ipcRenderer.invoke(IPC.chatContext, agentId),
    addFolder: (agentId: string): Promise<string | null> => ipcRenderer.invoke(IPC.chatAddFolder, agentId),
    /** Đóng side chat (/btw) của agent và bỏ nhánh hội thoại đó. */
    sideClose: (agentId: string): Promise<void> => ipcRenderer.invoke(IPC.chatSideClose, agentId),
    /** Đường dẫn thật của một File kéo thả / chọn từ máy ('' = không có, vd. ảnh dán). */
    pathOf: (file: File): string => webUtils.getPathForFile(file),
    onEvent(cb: (e: ChatEvent) => void): () => void {
      const fn = (_e: IpcRendererEvent, e: ChatEvent): void => cb(e)
      ipcRenderer.on(IPC.chatEvent, fn)
      return () => ipcRenderer.removeListener(IPC.chatEvent, fn)
    }
  },
  agent: {
    snapshot: (workspaceId: string): Promise<AgentsSnapshot> => ipcRenderer.invoke(IPC.agentSnapshot, workspaceId),
    create: (req: CreateAgentRequest): Promise<Agent> => ipcRenderer.invoke(IPC.agentCreate, req),
    broadcast: (req: BroadcastRequest): Promise<BroadcastResult> => ipcRenderer.invoke(IPC.agentBroadcast, req),
    start: (req: StartAgentRequest): Promise<AgentRun> => ipcRenderer.invoke(IPC.agentStart, req),
    stop: (agentId: string): Promise<void> => ipcRenderer.invoke(IPC.agentStop, agentId),
    /** `/new`: đóng phiên đang chạy (nếu có) và quên hội thoại của ô; lần mở kế tiếp là phiên mới trống. */
    newSession: (agentId: string): Promise<void> => ipcRenderer.invoke(IPC.agentNewSession, agentId),
    /** Máy chủ MCP có sẵn của CLI mà agent dùng được, kèm tình trạng nếu phiên đang chạy. */
    mcpList: (agentId: string): Promise<AgentMcpList> => ipcRenderer.invoke(IPC.agentMcpList, agentId),
    /** Bật / tắt một máy chủ MCP cho riêng agent (lưu lại); phiên đang chạy tự mở lại khi agent rảnh. */
    mcpSet: (agentId: string, key: string, on: boolean): Promise<void> => ipcRenderer.invoke(IPC.agentMcpSet, agentId, key, on),
    /** Hội thoại phiên gần nhất thành Markdown. 'copy' = vào clipboard, 'file' = hỏi chỗ lưu. false = người dùng huỷ. */
    exportChat: (agentId: string, to: 'copy' | 'file'): Promise<boolean> => ipcRenderer.invoke(IPC.agentExport, agentId, to),
    remove: (agentId: string): Promise<void> => ipcRenderer.invoke(IPC.agentRemove, agentId),
    /** Lưu lưới ô của tab Chung (`projectId` vắng) hoặc của một project. */
    saveLayout: (workspaceId: string, layout: GridLayout, projectId?: string | null): Promise<void> =>
      ipcRenderer.invoke(IPC.agentLayout, workspaceId, layout, projectId ?? null),
    /** "Nhân bản sang <project>" (null = Chung): agent mới cùng vai trò / model / skill / connector, phiên trống. */
    clone: (agentId: string, toProjectId: string | null): Promise<Agent> => ipcRenderer.invoke(IPC.agentClone, agentId, toProjectId),
    rename: (agentId: string, name: string): Promise<Agent> => ipcRenderer.invoke(IPC.agentRename, agentId, name),
    /** Thứ tự agent của workspace ở thanh bên. */
    reorder: (workspaceId: string, orderedIds: string[]): Promise<void> => ipcRenderer.invoke(IPC.agentReorder, workspaceId, orderedIds),
    /** Agent khác vừa tạo agent này qua Agent API: thêm ô + mở phiên. */
    onCreated(cb: (e: AgentCreatedEvent) => void): () => void {
      const fn = (_e: IpcRendererEvent, ev: AgentCreatedEvent): void => cb(ev)
      ipcRenderer.on(IPC.agentCreated, fn)
      return () => ipcRenderer.removeListener(IPC.agentCreated, fn)
    },
    /** Yêu cầu của agent chờ bạn xác nhận (vd. tạo agent mới). */
    requests: (): Promise<AgentRequest[]> => ipcRenderer.invoke(IPC.agentRequestList),
    /** 'always' = "Luôn cho giữa 2 project này" (thẻ gửi việc khác project). */
    answerRequest: (id: string, allow: boolean | 'always'): Promise<void> => ipcRenderer.invoke(IPC.agentRequestAnswer, id, allow),
    onRequests(cb: (list: AgentRequest[]) => void): () => void {
      const fn = (_e: IpcRendererEvent, list: AgentRequest[]): void => cb(list)
      ipcRenderer.on(IPC.agentRequests, fn)
      return () => ipcRenderer.removeListener(IPC.agentRequests, fn)
    },
    /** Agent API đổi / mở / xoá agent (do agent khác làm thay bạn). */
    onApiEvent(cb: (e: AgentApiEvent) => void): () => void {
      const fn = (_e: IpcRendererEvent, ev: AgentApiEvent): void => cb(ev)
      ipcRenderer.on(IPC.agentApiEvent, fn)
      return () => ipcRenderer.removeListener(IPC.agentApiEvent, fn)
    }
  },
  settings: {
    get: (): Promise<Settings> => ipcRenderer.invoke(IPC.settingsGet),
    /** Sửa cấp app (chỉ các trường có mặt). */
    set: (patch: AppSettingsPatch): Promise<Settings> => ipcRenderer.invoke(IPC.settingsSet, patch),
    /** Sửa ghi đè của một workspace / agent theo mục; mục = null → theo cấp trên. */
    setOverrides: (level: OverrideLevel, id: string, patch: SettingsOverridesPatch): Promise<Settings> =>
      ipcRenderer.invoke(IPC.settingsOverride, level, id, patch),
    checkAdapter: (id: CliAdapterId): Promise<AdapterStatus> => ipcRenderer.invoke(IPC.adapterCheck, id),
    shells: (): Promise<ShellInfo[]> => ipcRenderer.invoke(IPC.shellsList),
    meta: (): Promise<AppMeta> => ipcRenderer.invoke(IPC.appMeta),
    notifyTest: (): Promise<void> => ipcRenderer.invoke(IPC.notifyTest),
    onChanged(cb: (s: Settings) => void): () => void {
      const fn = (_e: IpcRendererEvent, s: Settings): void => cb(s)
      ipcRenderer.on(IPC.settingsChanged, fn)
      return () => ipcRenderer.removeListener(IPC.settingsChanged, fn)
    }
  },
  board: {
    snapshot: (workspaceId: string): Promise<BoardSnapshot> => ipcRenderer.invoke(IPC.boardSnapshot, workspaceId),
    completeTask: (workspaceId: string, taskId: string): Promise<Task | undefined> =>
      ipcRenderer.invoke(IPC.taskComplete, workspaceId, taskId),
    dropTask: (workspaceId: string, taskId: string): Promise<Task | undefined> => ipcRenderer.invoke(IPC.taskDrop, workspaceId, taskId),
    answerScope: (askId: string, allow: boolean): Promise<void> => ipcRenderer.invoke(IPC.scopeAnswer, askId, allow),
    /** Bảng của một workspace vừa đổi (việc hoặc trạng thái agent). */
    onChanged(cb: (workspaceId: string) => void): () => void {
      const fn = (_e: IpcRendererEvent, workspaceId: string): void => cb(workspaceId)
      ipcRenderer.on(IPC.boardChanged, fn)
      return () => ipcRenderer.removeListener(IPC.boardChanged, fn)
    }
  },
  browser: {
    state: (workspaceId: string): Promise<BrowserState> => ipcRenderer.invoke(IPC.browserState, workspaceId),
    newTab: (workspaceId: string, url?: string): Promise<void> => ipcRenderer.invoke(IPC.browserNewTab, workspaceId, url),
    closeTab: (workspaceId: string, tabId: string): Promise<void> => ipcRenderer.invoke(IPC.browserCloseTab, workspaceId, tabId),
    activate: (workspaceId: string, tabId: string): Promise<void> => ipcRenderer.invoke(IPC.browserActivate, workspaceId, tabId),
    navigate: (workspaceId: string, tabId: string, input: string): Promise<void> =>
      ipcRenderer.invoke(IPC.browserNavigate, workspaceId, tabId, input),
    back: (workspaceId: string, tabId: string): Promise<void> => ipcRenderer.invoke(IPC.browserBack, workspaceId, tabId),
    forward: (workspaceId: string, tabId: string): Promise<void> => ipcRenderer.invoke(IPC.browserForward, workspaceId, tabId),
    reload: (workspaceId: string, tabId: string): Promise<void> => ipcRenderer.invoke(IPC.browserReload, workspaceId, tabId),
    /** Đưa trang về cỡ 100%. */
    zoomReset: (workspaceId: string, tabId: string): Promise<void> => ipcRenderer.invoke(IPC.browserZoomReset, workspaceId, tabId),
    /** Vị trí vùng hiển thị trang của một tab (null = ẩn). */
    setBounds: (tabId: string, rect: ViewRect | null): void => ipcRenderer.send(IPC.browserBounds, tabId, rect),
    /** Ảnh trang đang hiện (data URL), '' = không chụp được. */
    still: (workspaceId: string, tabId: string): Promise<string> => ipcRenderer.invoke(IPC.browserStill, workspaceId, tabId),
    answer: (askId: string, allow: boolean): Promise<void> => ipcRenderer.invoke(IPC.browserAnswer, askId, allow),
    onChanged(cb: (workspaceId: string, state: BrowserState) => void): () => void {
      const fn = (_e: IpcRendererEvent, workspaceId: string, state: BrowserState): void => cb(workspaceId, state)
      ipcRenderer.on(IPC.browserChanged, fn)
      return () => ipcRenderer.removeListener(IPC.browserChanged, fn)
    },
    onReveal(cb: (workspaceId: string, tabId: string) => void): () => void {
      const fn = (_e: IpcRendererEvent, workspaceId: string, tabId: string): void => cb(workspaceId, tabId)
      ipcRenderer.on(IPC.browserReveal, fn)
      return () => ipcRenderer.removeListener(IPC.browserReveal, fn)
    },
    /** Phím tắt của app bấm lúc đang ở trong trang: 'd' | 'b' | 'f' | '`' | 'tab' | 'shift+tab'. */
    onShortcut(cb: (id: HotkeyId) => void): () => void {
      const fn = (_e: IpcRendererEvent, id: HotkeyId): void => cb(id)
      ipcRenderer.on(IPC.browserShortcut, fn)
      return () => ipcRenderer.removeListener(IPC.browserShortcut, fn)
    },
    onAsk(cb: (ask: BrowserPermissionAsk) => void): () => void {
      const fn = (_e: IpcRendererEvent, ask: BrowserPermissionAsk): void => cb(ask)
      ipcRenderer.on(IPC.browserAsk, fn)
      return () => ipcRenderer.removeListener(IPC.browserAsk, fn)
    },
    /** Mở / đóng DevTools của tab (cửa sổ riêng). */
    toggleDevTools: (workspaceId: string, tabId: string): Promise<void> => ipcRenderer.invoke(IPC.browserDevTools, workspaceId, tabId),
    /** Câu hỏi mở trang ngoài đã xong mà bạn không bấm (hết giờ, Cài đặt đổi…). */
    onAskClosed(cb: (askId: string) => void): () => void {
      const fn = (_e: IpcRendererEvent, askId: string): void => cb(askId)
      ipcRenderer.on(IPC.browserAskClosed, fn)
      return () => ipcRenderer.removeListener(IPC.browserAskClosed, fn)
    },
    /** Xoá cookie và dữ liệu trang của workspace `workspaceId` (bỏ trống = mọi workspace). */
    clearData: (workspaceId?: string): Promise<void> => ipcRenderer.invoke(IPC.browserClearData, workspaceId)
  },
  devServer: {
    /** Cách chạy dev server đã lưu (.stag/launch.json) + đoán được, kèm cổng nào đang mở. */
    list: (workspaceId: string): Promise<DevServerList> => ipcRenderer.invoke(IPC.devServerList, workspaceId),
    /** Chạy `name` (lưu vào .stag/launch.json) trong ô terminal; tab `tabId` (vắng = tab mới) mở trang khi cổng mở. */
    start: (workspaceId: string, name: string, tabId?: string): Promise<void> => ipcRenderer.invoke(IPC.devServerStart, workspaceId, name, tabId),
    cancel: (workspaceId: string, tabId: string, name: string): Promise<void> => ipcRenderer.invoke(IPC.devServerCancel, workspaceId, tabId, name)
  },
  workspace: {
    list: (): Promise<Workspace[]> => ipcRenderer.invoke(IPC.wsList),
    pick: (): Promise<string | null> => ipcRenderer.invoke(IPC.wsPick),
    inspect: (path: string): Promise<WorkspaceInspection> => ipcRenderer.invoke(IPC.wsInspect, path),
    create: (req: CreateWorkspaceRequest): Promise<CreateWorkspaceResult> => ipcRenderer.invoke(IPC.wsCreate, req),
    remove: (id: string): Promise<void> => ipcRenderer.invoke(IPC.wsRemove, id),
    /** Tin cậy thư mục của workspace: mọi ô agent trong đó không phải hỏi lại. */
    trust: (id: string): Promise<Workspace> => ipcRenderer.invoke(IPC.wsTrust, id),
    /** Một workspace đổi ở main (project, liên kết giữa project…). */
    onChanged(cb: (ws: Workspace) => void): () => void {
      const fn = (_e: IpcRendererEvent, ws: Workspace): void => cb(ws)
      ipcRenderer.on(IPC.wsChanged, fn)
      return () => ipcRenderer.removeListener(IPC.wsChanged, fn)
    }
  },
  project: {
    /** Thư mục ở gốc workspace (+ apps/*, packages/*) cho hộp tạo project. */
    folders: (workspaceId: string): Promise<WorkspaceFolder[]> => ipcRenderer.invoke(IPC.projectFolders, workspaceId),
    create: (req: CreateProjectRequest): Promise<CreateProjectResult> => ipcRenderer.invoke(IPC.projectCreate, req),
    update: (workspaceId: string, projectId: string, patch: { name?: string; goal?: string }): Promise<Workspace> =>
      ipcRenderer.invoke(IPC.projectUpdate, workspaceId, projectId, patch),
    deleteInfo: (workspaceId: string, projectId: string): Promise<ProjectDeleteInfo> => ipcRenderer.invoke(IPC.projectDeleteInfo, workspaceId, projectId),
    /** Xoá project và agent của nó; `deleteFolder` = thư mục code vào Thùng rác. */
    remove: (workspaceId: string, projectId: string, deleteFolder: boolean): Promise<Workspace> =>
      ipcRenderer.invoke(IPC.projectRemove, workspaceId, projectId, deleteFolder),
    hideHint: (workspaceId: string): Promise<Workspace> => ipcRenderer.invoke(IPC.projectHideHint, workspaceId)
  },
  vault: {
    tree: (vaultPath: string): Promise<VaultNode[]> => ipcRenderer.invoke(IPC.vaultTree, vaultPath),
    /** Hộp chọn thư mục làm vault (bất kỳ đâu); huỷ → null. */
    pick: (projectPath: string): Promise<VaultCandidate | null> => ipcRenderer.invoke(IPC.vaultPick, projectPath),
    read: (vaultPath: string, rel: string): Promise<string> => ipcRenderer.invoke(IPC.vaultRead, vaultPath, rel),
    /** Lưu note; `base` = nội dung lúc bắt đầu sửa (file trên đĩa khác `base` → 'conflict', không ghi). */
    write: (vaultPath: string, rel: string, text: string, base: string | null): Promise<NoteWriteResult> =>
      ipcRenderer.invoke(IPC.vaultWrite, vaultPath, rel, text, base),
    /** Nút "Dọn ngay": dời mục đã xong cũ khỏi `_INDEX.md` của workspace này (null = mọi workspace). */
    cleanIndex: (workspaceId: string | null): Promise<IndexCleanResult[]> => ipcRenderer.invoke(IPC.vaultCleanIndex, workspaceId),
    /** Tạo note mới trong thư mục `folder` ('' = gốc vault); trả về `rel`. */
    create: (vaultPath: string, folder: string, name: string): Promise<string> => ipcRenderer.invoke(IPC.vaultCreate, vaultPath, folder, name),
    /** Agent đọc / ghi note nào trong workspace (từ lúc mở app). */
    activity: (workspaceId: string): Promise<VaultActivity[]> => ipcRenderer.invoke(IPC.vaultActivity, workspaceId),
    onActivity(cb: (workspaceId: string) => void): () => void {
      const fn = (_e: IpcRendererEvent, workspaceId: string): void => cb(workspaceId)
      ipcRenderer.on(IPC.vaultActivityChanged, fn)
      return () => ipcRenderer.removeListener(IPC.vaultActivityChanged, fn)
    },
    /** Chỉ mục toàn vault: note (kèm type/aliases/tags) + link đã phân giải. */
    index: (vaultPath: string): Promise<VaultIndex> => ipcRenderer.invoke(IPC.vaultIndex, vaultPath),
    /** Tìm toàn văn, không phân biệt hoa thường và dấu tiếng Việt. */
    search: (vaultPath: string, query: string): Promise<VaultSearchHit[]> => ipcRenderer.invoke(IPC.vaultSearch, vaultPath, query),
    /** Gọi `cb` khi file trong vault đổi (đã gộp 300ms, bỏ qua thư mục ẩn như `.trash/`). Trả về hàm huỷ theo dõi. */
    watch(vaultPath: string, cb: () => void): () => void {
      const fn = (_e: IpcRendererEvent, path: string): void => {
        if (path === vaultPath) cb()
      }
      ipcRenderer.on(IPC.vaultChanged, fn)
      ipcRenderer.invoke(IPC.vaultWatch, vaultPath)
      return () => {
        ipcRenderer.removeListener(IPC.vaultChanged, fn)
        ipcRenderer.invoke(IPC.vaultUnwatch, vaultPath)
      }
    }
  },
  /** Khung bên: Files và Changes (xem shared/files.ts; mọi đường dẫn tính từ gốc workspace). */
  files: {
    dir: (workspaceId: string, dir: string): Promise<DirEntry[]> => ipcRenderer.invoke(IPC.filesDir, workspaceId, dir),
    all: (workspaceId: string, base: string): Promise<FileList> => ipcRenderer.invoke(IPC.filesAll, workspaceId, base),
    /** Tìm chữ (không phân biệt hoa thường, không phải regex) trong nội dung file dưới `base`. */
    search: (workspaceId: string, base: string, query: string): Promise<TextHits> => ipcRenderer.invoke(IPC.filesSearch, workspaceId, base, query),
    changes: (workspaceId: string, base: string): Promise<Changes> => ipcRenderer.invoke(IPC.filesChanges, workspaceId, base),
    diff: (workspaceId: string, file: Pick<ChangedFile, 'rel' | 'from' | 'status'>): Promise<FileDiff> => ipcRenderer.invoke(IPC.filesDiff, workspaceId, file),
    /** Bản để sửa bằng tay. */
    read: (workspaceId: string, rel: string): Promise<FileEdit> => ipcRenderer.invoke(IPC.filesRead, workspaceId, rel),
    /** Lưu bản sửa tay; `base` = chữ lúc bắt đầu sửa (file trên đĩa đã khác → 'conflict', không ghi), null = ghi đè. */
    write: (workspaceId: string, rel: string, text: string, base: string | null): Promise<NoteWriteResult> => ipcRenderer.invoke(IPC.filesWrite, workspaceId, rel, text, base),
    stat: (workspaceId: string, rels: string[]): Promise<Record<string, FileStat | null>> => ipcRenderer.invoke(IPC.filesStat, workspaceId, rels),
    /** Nội dung chữ để xem trước; `max` = số byte tối đa (mặc định 512 KB). */
    text: (workspaceId: string, rel: string, max?: number): Promise<FileText> => ipcRenderer.invoke(IPC.filesText, workspaceId, rel, max),
    /** Cả nội dung file (tối đa 150 MB) để xem trước PDF / Office / zip / font; null = không còn file. */
    bytes: (workspaceId: string, rel: string): Promise<Uint8Array | null> => ipcRenderer.invoke(IPC.filesBytes, workspaceId, rel),
    /** Ảnh thu nhỏ (data URL) từ file Office hoặc từ Windows; null = không có. */
    thumb: (workspaceId: string, rel: string): Promise<string | null> => ipcRenderer.invoke(IPC.filesThumb, workspaceId, rel),
    /** Mở bằng app mặc định của Windows. */
    open: (workspaceId: string, rel: string): Promise<void> => ipcRenderer.invoke(IPC.filesOpen, workspaceId, rel),
    reveal: (workspaceId: string, rel: string): Promise<void> => ipcRenderer.invoke(IPC.filesReveal, workspaceId, rel),
    /** Khoá thêm vào `stag-file://…?k=` để trang app đọc được điểm ảnh (chụp cảnh video). */
    mediaKey: (): Promise<string> => ipcRenderer.invoke(IPC.mediaKey),
    /** Lưu ảnh cảnh video (base64 JPEG) thành file tạm cho agent ở ô CLI; trả đường dẫn. */
    saveFrame: (data: string): Promise<string> => ipcRenderer.invoke(IPC.frameSave, data)
  },
  /** Chế độ Soi của ô Browser: góp ý ghim lên phần tử trang, gửi agent. */
  inspect: {
    snapshot: (workspaceId: string): Promise<InspectSnapshot> => ipcRenderer.invoke(IPC.inspectSnapshot, workspaceId),
    act: (workspaceId: string, action: InspectAction): Promise<InspectActionResult> => ipcRenderer.invoke(IPC.inspectAct, workspaceId, action),
    setup: (workspaceId: string): Promise<SourceSetup> => ipcRenderer.invoke(IPC.inspectSetup, workspaceId),
    /** Chép plugin (Vite / Next → .stag/inspect/) hoặc mu-plugin (WordPress); trả về file đã chép. */
    install: (workspaceId: string, kind: SourceKind): Promise<string[]> => ipcRenderer.invoke(IPC.inspectInstall, workspaceId, kind),
    uninstall: (workspaceId: string): Promise<void> => ipcRenderer.invoke(IPC.inspectUninstall, workspaceId),
    setupMessage: (workspaceId: string, kind: 'vite' | 'next'): Promise<string> => ipcRenderer.invoke(IPC.inspectSetupMessage, workspaceId, kind),
    onChanged(cb: (workspaceId: string) => void): () => void {
      const fn = (_e: IpcRendererEvent, workspaceId: string): void => cb(workspaceId)
      ipcRenderer.on(IPC.inspectChanged, fn)
      return () => ipcRenderer.removeListener(IPC.inspectChanged, fn)
    },
    onFocus(cb: (workspaceId: string, tabId: string, id: number) => void): () => void {
      const fn = (_e: IpcRendererEvent, workspaceId: string, tabId: string, id: number): void => cb(workspaceId, tabId, id)
      ipcRenderer.on(IPC.inspectFocus, fn)
      return () => ipcRenderer.removeListener(IPC.inspectFocus, fn)
    }
  },
  openFolder: (path: string): Promise<string> => ipcRenderer.invoke(IPC.openFolder, path),
  /** Chọn một thư mục; null = huỷ. */
  pickFolder: (title: string, defaultPath?: string): Promise<string | null> => ipcRenderer.invoke(IPC.pickFolder, title, defaultPath),
  /** Adapter ngoài (alpha). */
  externalAdapters: {
    list: (): Promise<InstalledAdapter[]> => ipcRenderer.invoke(IPC.adapterExtList),
    install: (req: AdapterInstallRequest): Promise<InstalledAdapter> => ipcRenderer.invoke(IPC.adapterExtInstall, req),
    remove: (id: string): Promise<void> => ipcRenderer.invoke(IPC.adapterExtRemove, id),
    update: (id: string, patch: InstalledAdapterPatch): Promise<InstalledAdapter> => ipcRenderer.invoke(IPC.adapterExtUpdate, id, patch),
    /** `runVersion` = chạy lệnh lấy phiên bản của gói (chỉ khi người dùng bấm kiểm tra). */
    check: (id: string, runVersion = false): Promise<ExternalAdapterStatus> => ipcRenderer.invoke(IPC.adapterExtCheck, id, runVersion),
    onChanged(cb: (list: InstalledAdapter[]) => void): () => void {
      const fn = (_e: IpcRendererEvent, list: InstalledAdapter[]): void => cb(list)
      ipcRenderer.on(IPC.adapterExtChanged, fn)
      return () => ipcRenderer.removeListener(IPC.adapterExtChanged, fn)
    }
  },
  /** Connector (máy chủ MCP). `workspaceId` = thư mục chạy thử / quét. */
  connectors: {
    save: (c: Connector, prevId?: string): Promise<Settings> => ipcRenderer.invoke(IPC.connectorSave, c, prevId),
    remove: (id: string): Promise<Settings> => ipcRenderer.invoke(IPC.connectorRemove, id),
    importJson: (text: string): Promise<ConnectorImport> => ipcRenderer.invoke(IPC.connectorImport, text),
    copy: (runtime: CliAdapterId, name: string, workspaceId?: string): Promise<ConnectorImport> => ipcRenderer.invoke(IPC.connectorCopy, runtime, name, workspaceId),
    test: (id: string, workspaceId?: string): Promise<ConnectorTestResult> => ipcRenderer.invoke(IPC.connectorTest, id, workspaceId),
    scan: (runtime: CliAdapterId, workspaceId?: string): Promise<InheritedScan> => ipcRenderer.invoke(IPC.connectorScan, runtime, workspaceId),
    /** Gỡ hẳn một máy chủ có sẵn khỏi cấu hình của CLI (hoặc gỡ plugin chứa nó). Mất ở mọi nơi dùng cấu hình đó. */
    uninstall: (runtime: CliAdapterId, name: string, workspaceId?: string): Promise<void> => ipcRenderer.invoke(IPC.connectorUninstall, runtime, name, workspaceId),
    /** Connect từ danh mục: có thể mở trình duyệt đăng nhập; xong thì thử kết nối luôn. */
    connect: (req: ConnectRequest, workspaceId?: string): Promise<ConnectResult> => ipcRenderer.invoke(IPC.connectorConnect, req, workspaceId),
    cancelConnect: (): Promise<void> => ipcRenderer.invoke(IPC.connectorConnectCancel),
    reauth: (id: string, workspaceId?: string): Promise<ConnectorTestResult> => ipcRenderer.invoke(IPC.connectorReauth, id, workspaceId)
  },
  /** Skill: thư viện của stag.ai, danh mục kèm app, skill có sẵn của Claude Code / Codex. */
  skills: {
    list: (): Promise<SkillsList> => ipcRenderer.invoke(IPC.skillsList),
    read: (name: string): Promise<SkillDoc> => ipcRenderer.invoke(IPC.skillsRead, name),
    readPath: (path: string): Promise<SkillDoc> => ipcRenderer.invoke(IPC.skillsReadPath, path),
    catalogDoc: (slug: string): Promise<SkillDoc> => ipcRenderer.invoke(IPC.skillsCatalogDoc, slug),
    create: (name: string, description: string): Promise<SkillsList> => ipcRenderer.invoke(IPC.skillsCreate, name, description),
    save: (name: string, md: string): Promise<{ name: string; problem: string | null; list: SkillsList }> => ipcRenderer.invoke(IPC.skillsSave, name, md),
    remove: (name: string): Promise<SkillsList> => ipcRenderer.invoke(IPC.skillsRemove, name),
    /** Mở hộp chọn thư mục / file zip; null = người dùng huỷ. */
    import: (kind: 'folder' | 'zip'): Promise<SkillImportResult | null> => ipcRenderer.invoke(IPC.skillsImport, kind),
    install: (slug: string): Promise<SkillImportResult> => ipcRenderer.invoke(IPC.skillsInstall, slug),
    copy: (runtime: CliAdapterId, path: string): Promise<SkillImportResult> => ipcRenderer.invoke(IPC.skillsCopy, runtime, path),
    scan: (runtime: CliAdapterId, workspaceId?: string): Promise<SkillScan> => ipcRenderer.invoke(IPC.skillsScan, runtime, workspaceId),
    /** Tên skill trong thư viện, hoặc đường dẫn SKILL.md của skill có sẵn. */
    reveal: (target: string): Promise<void> => ipcRenderer.invoke(IPC.skillsReveal, target)
  },
  /** Plugin của stag.ai (alpha). */
  plugins: {
    list: (): Promise<InstalledPlugin[]> => ipcRenderer.invoke(IPC.pluginsList),
    install: (req: PluginInstallRequest): Promise<InstalledPlugin> => ipcRenderer.invoke(IPC.pluginsInstall, req),
    approve: (id: string): Promise<InstalledPlugin> => ipcRenderer.invoke(IPC.pluginsApprove, id),
    remove: (id: string): Promise<InstalledPlugin[]> => ipcRenderer.invoke(IPC.pluginsRemove, id),
    reload: (id: string): Promise<InstalledPlugin> => ipcRenderer.invoke(IPC.pluginsReload, id),
    restart: (id: string): Promise<InstalledPlugin> => ipcRenderer.invoke(IPC.pluginsRestart, id),
    setConfig: (id: string, config: Record<string, unknown>): Promise<InstalledPlugin> => ipcRenderer.invoke(IPC.pluginsConfig, id, config),
    health: (id: string): Promise<InstalledPlugin> => ipcRenderer.invoke(IPC.pluginsHealth, id),
    /** Bấm một slot: trả URL để mở hoặc lời nhắn để hiện. */
    runSlot: (id: string, slotId: string, workspaceId?: string, agentId?: string): Promise<{ openUrl?: string; target?: 'browser' | 'external'; message?: string }> =>
      ipcRenderer.invoke(IPC.pluginsSlot, id, slotId, workspaceId, agentId),
    onChanged(cb: (list: InstalledPlugin[]) => void): () => void {
      const fn = (_e: IpcRendererEvent, list: InstalledPlugin[]): void => cb(list)
      ipcRenderer.on(IPC.pluginsChanged, fn)
      return () => ipcRenderer.removeListener(IPC.pluginsChanged, fn)
    },
    /** Lời gọi từ trang của plugin (iframe); ngữ cảnh workspace / agent do app điền. */
    bridge: (id: string, method: string, params: Record<string, unknown>, workspaceId?: string, agentId?: string): Promise<unknown> =>
      ipcRenderer.invoke(IPC.pluginsBridge, id, method, params, workspaceId, agentId),
    /** Plugin kèm app (mục "Có sẵn"). */
    catalog: (): Promise<PluginCatalogEntry[]> => ipcRenderer.invoke(IPC.pluginsCatalog),
    /** Tạo plugin mới từ mẫu rồi cài tại chỗ. */
    scaffold: (req: PluginScaffoldRequest): Promise<InstalledPlugin> => ipcRenderer.invoke(IPC.pluginsScaffold, req),
    runJob: (id: string, key: string): Promise<PluginJobRun> => ipcRenderer.invoke(IPC.pluginsRunJob, id, key),
    rotateWebhook: (id: string): Promise<InstalledPlugin> => ipcRenderer.invoke(IPC.pluginsRotateWebhook, id),
    /** Worker đẩy dữ liệu cho trang của nó (ctx.streams.emit). */
    onStream(cb: (id: string, channel: string, data: unknown) => void): () => void {
      const fn = (_e: IpcRendererEvent, id: string, channel: string, data: unknown): void => cb(id, channel, data)
      ipcRenderer.on(IPC.pluginsStream, fn)
      return () => ipcRenderer.removeListener(IPC.pluginsStream, fn)
    }
  },
  /** Lần gọi tool connector đang chờ duyệt. */
  approvals: {
    list: (): Promise<ToolApproval[]> => ipcRenderer.invoke(IPC.approvalsList),
    answer: (id: string, decision: ApprovalDecision): Promise<void> => ipcRenderer.invoke(IPC.approvalsAnswer, id, decision),
    onChanged(cb: (list: ToolApproval[]) => void): () => void {
      const fn = (_e: IpcRendererEvent, list: ToolApproval[]): void => cb(list)
      ipcRenderer.on(IPC.approvalsChanged, fn)
      return () => ipcRenderer.removeListener(IPC.approvalsChanged, fn)
    }
  },
  /** Bí mật: giao diện chỉ thấy tên, chỉ gửi giá trị đi (không đọc lại được). */
  secrets: {
    list: (): Promise<SecretsList> => ipcRenderer.invoke(IPC.secretsList),
    set: (name: string, value: string): Promise<SecretsList> => ipcRenderer.invoke(IPC.secretsSet, name, value),
    remove: (name: string): Promise<SecretsList> => ipcRenderer.invoke(IPC.secretsRemove, name),
    onChanged(cb: (list: SecretsList) => void): () => void {
      const fn = (_e: IpcRendererEvent, list: SecretsList): void => cb(list)
      ipcRenderer.on(IPC.secretsChanged, fn)
      return () => ipcRenderer.removeListener(IPC.secretsChanged, fn)
    }
  },
  /** Kho mật khẩu cho agent (Cài đặt → Mật khẩu). Mật khẩu / mã chỉ sang đây khi bạn bấm Hiện / Chép. */
  credentials: {
    list: (): Promise<CredentialsState> => ipcRenderer.invoke(IPC.credList),
    save: (input: CredentialInput): Promise<CredentialView> => ipcRenderer.invoke(IPC.credSave, input),
    patch: (id: string, patch: CredentialPatch): Promise<CredentialView> => ipcRenderer.invoke(IPC.credPatch, id, patch),
    remove: (id: string): Promise<void> => ipcRenderer.invoke(IPC.credRemove, id),
    neverRemove: (host: string): Promise<void> => ipcRenderer.invoke(IPC.credNeverRemove, host),
    reveal: (id: string): Promise<string | null> => ipcRenderer.invoke(IPC.credReveal, id),
    code: (id: string): Promise<{ code: string; left: number; period: number } | null> => ipcRenderer.invoke(IPC.credCode, id),
    copy: (id: string, field: 'username' | 'password' | 'totp'): Promise<boolean> => ipcRenderer.invoke(IPC.credCopy, id, field),
    log: (id?: string): Promise<CredentialLogEntry[]> => ipcRenderer.invoke(IPC.credLog, id),
    totpPreview: (raw: string): Promise<TotpPreview> => ipcRenderer.invoke(IPC.credTotpPreview, raw),
    scanScreen: (): Promise<TotpPreview> => ipcRenderer.invoke(IPC.credScanScreen),
    /** Ảnh dán / kéo vào (data URL); vắng = mở hộp chọn file. null = bạn huỷ chọn file. */
    scanImage: (dataUrl?: string): Promise<TotpPreview | null> => ipcRenderer.invoke(IPC.credScanImage, dataUrl),
    import: (kind: ImportKind): Promise<ImportPreview | null> => ipcRenderer.invoke(IPC.credImport, kind),
    importCommit: (token: string, rows: number[]): Promise<{ added: number; updated: number; errors: string[] }> => ipcRenderer.invoke(IPC.credImportCommit, token, rows),
    reopen: (tabId: string): Promise<boolean> => ipcRenderer.invoke(IPC.credReopen, tabId),
    onChanged(cb: (s: CredentialsState) => void): () => void {
      const fn = (_e: IpcRendererEvent, s: CredentialsState): void => cb(s)
      ipcRenderer.on(IPC.credChanged, fn)
      return () => ipcRenderer.removeListener(IPC.credChanged, fn)
    },
    onNotice(cb: (n: CredentialNotice) => void): () => void {
      const fn = (_e: IpcRendererEvent, n: CredentialNotice): void => cb(n)
      ipcRenderer.on(IPC.credNotice, fn)
      return () => ipcRenderer.removeListener(IPC.credNotice, fn)
    }
  },
  voice: {
    status: (): Promise<VoiceStatus> => ipcRenderer.invoke(IPC.voiceStatus),
    /** Tải model (chạy nền, tiến độ qua onChanged). */
    download: (): Promise<void> => ipcRenderer.invoke(IPC.voiceDownload),
    cancel: (): Promise<void> => ipcRenderer.invoke(IPC.voiceCancel),
    remove: (): Promise<void> => ipcRenderer.invoke(IPC.voiceRemove),
    prewarm: (): Promise<void> => ipcRenderer.invoke(IPC.voicePrewarm),
    unload: (): Promise<void> => ipcRenderer.invoke(IPC.voiceUnload),
    /** Một đoạn âm thanh 16 kHz mono (≤ ~12 s) + từ gợi ý. */
    transcribe: (samples: Float32Array, hotwords: string[]): Promise<VoiceResult> => ipcRenderer.invoke(IPC.voiceTranscribe, samples, hotwords),
    /** Từ vựng của workspace, quan trọng nhất trước ([] nếu không đọc được). */
    vocab: (workspaceId: string): Promise<string[]> => ipcRenderer.invoke(IPC.voiceVocab, workspaceId),
    /** Máy đám mây Soniox: key nằm ở main (kho bí mật), renderer chỉ biết có hay không. */
    cloudInfo: (): Promise<VoiceCloudInfo> => ipcRenderer.invoke(IPC.voiceCloudInfo),
    cloudStart: (id: string, terms: string[]): Promise<void> => ipcRenderer.invoke(IPC.voiceCloudStart, id, terms),
    cloudAudio: (id: string, samples: Float32Array): void => ipcRenderer.send(IPC.voiceCloudAudio, id, samples),
    cloudEnd: (id: string): Promise<string> => ipcRenderer.invoke(IPC.voiceCloudEnd, id),
    cloudCancel: (id: string): void => ipcRenderer.send(IPC.voiceCloudCancel, id),
    cloudTest: (): Promise<void> => ipcRenderer.invoke(IPC.voiceCloudTest),
    /** V4: sửa bằng AI (key ở main). */
    aiInfo: (): Promise<VoiceAiInfo> => ipcRenderer.invoke(IPC.voiceAiInfo),
    aiFix: (text: string, terms: string[]): Promise<string> => ipcRenderer.invoke(IPC.voiceAiFix, text, terms),
    aiTest: (): Promise<void> => ipcRenderer.invoke(IPC.voiceAiTest),
    /** V4: gõ vào ứng dụng khác. */
    globalInfo: (): Promise<{ error: string }> => ipcRenderer.invoke(IPC.voiceGlobalInfo),
    onGlobal(cb: (action: 'toggle' | 'cancel') => void): () => void {
      const fn = (_e: IpcRendererEvent, action: 'toggle' | 'cancel'): void => cb(action)
      ipcRenderer.on(IPC.voiceGlobal, fn)
      return () => ipcRenderer.removeListener(IPC.voiceGlobal, fn)
    },
    overlay: (s: { phase: string; text?: string; partial?: string; level?: number; error?: string; hotkey?: string }): void => ipcRenderer.send(IPC.voiceOverlay, s),
    typeText: (text: string, send: boolean): Promise<void> => ipcRenderer.invoke(IPC.voiceType, text, send),
    /** Chữ hiện dần của lượt nói; `error` = đám mây lỗi giữa chừng (mất mạng, key sai…). */
    onCloudText(cb: (id: string, final: string, partial: string, error?: string) => void): () => void {
      const fn = (_e: IpcRendererEvent, id: string, final: string, partial: string, error?: string): void => cb(id, final, partial, error)
      ipcRenderer.on(IPC.voiceCloudText, fn)
      return () => ipcRenderer.removeListener(IPC.voiceCloudText, fn)
    },
    onChanged(cb: (s: VoiceStatus) => void): () => void {
      const fn = (_e: IpcRendererEvent, s: VoiceStatus): void => cb(s)
      ipcRenderer.on(IPC.voiceChanged, fn)
      return () => ipcRenderer.removeListener(IPC.voiceChanged, fn)
    }
  },
  /** Chọn một file .exe; null = huỷ. */
  pickFile: (title: string, defaultPath?: string, filters?: Array<{ name: string; extensions: string[] }>): Promise<string | null> =>
    ipcRenderer.invoke(IPC.pickFile, title, defaultPath, filters),
  /** Người dùng bấm thông báo của một agent. */
  onRevealAgent(cb: (workspaceId: string, agentId: string) => void): () => void {
    const fn = (_e: IpcRendererEvent, workspaceId: string, agentId: string): void => cb(workspaceId, agentId)
    ipcRenderer.on(IPC.revealAgent, fn)
    return () => ipcRenderer.removeListener(IPC.revealAgent, fn)
  },
  openTemplates: (): Promise<string> => ipcRenderer.invoke(IPC.templatesOpen),
  /** Usage tài khoản Claude (thanh trạng thái); token ở lại main. */
  claudeUsage: {
    get: (): Promise<ClaudeUsageState> => ipcRenderer.invoke(IPC.claudeUsageGet),
    /** Hỏi lại ngay (nút Làm mới). */
    refresh: (): Promise<ClaudeUsageState> => ipcRenderer.invoke(IPC.claudeUsageRefresh),
    onChanged(cb: (s: ClaudeUsageState) => void): () => void {
      const fn = (_e: IpcRendererEvent, s: ClaudeUsageState): void => cb(s)
      ipcRenderer.on(IPC.claudeUsageChanged, fn)
      return () => ipcRenderer.removeListener(IPC.claudeUsageChanged, fn)
    }
  },
  /** Hạn mức Codex / Antigravity (thanh trạng thái). */
  cliUsage: {
    get: (id: CliUsageId): Promise<CliUsageState> => ipcRenderer.invoke(IPC.cliUsageGet, id),
    refresh: (id: CliUsageId): Promise<CliUsageState> => ipcRenderer.invoke(IPC.cliUsageRefresh, id),
    onChanged(cb: (id: CliUsageId, s: CliUsageState) => void): () => void {
      const fn = (_e: IpcRendererEvent, id: CliUsageId, s: CliUsageState): void => cb(id, s)
      ipcRenderer.on(IPC.cliUsageChanged, fn)
      return () => ipcRenderer.removeListener(IPC.cliUsageChanged, fn)
    }
  },
  /** Đăng nhập / đăng xuất CLI ngay trong bảng usage. */
  cliLogin: {
    get: (id: CliAdapterId): Promise<CliLoginState> => ipcRenderer.invoke(IPC.cliLoginGet, id),
    /** Số agent loại này đang chạy (mọi workspace). */
    running: (id: CliAdapterId): Promise<number> => ipcRenderer.invoke(IPC.cliLoginRunning, id),
    signIn: (id: CliAdapterId): Promise<void> => ipcRenderer.invoke(IPC.cliLoginSignIn, id),
    submitCode: (id: CliAdapterId, code: string): Promise<void> => ipcRenderer.invoke(IPC.cliLoginCode, id, code),
    openPage: (id: CliAdapterId): Promise<void> => ipcRenderer.invoke(IPC.cliLoginOpen, id),
    cancel: (id: CliAdapterId): Promise<void> => ipcRenderer.invoke(IPC.cliLoginCancel, id),
    signOut: (id: CliAdapterId): Promise<void> => ipcRenderer.invoke(IPC.cliLoginSignOut, id),
    onChanged(cb: (id: CliAdapterId, s: CliLoginState) => void): () => void {
      const fn = (_e: IpcRendererEvent, id: CliAdapterId, s: CliLoginState): void => cb(id, s)
      ipcRenderer.on(IPC.cliLoginChanged, fn)
      return () => ipcRenderer.removeListener(IPC.cliLoginChanged, fn)
    }
  },
  /** Bản mới của app (Cài đặt → Giới thiệu). */
  update: {
    get: (): Promise<UpdateState> => ipcRenderer.invoke(IPC.updateGet),
    check: (): Promise<void> => ipcRenderer.invoke(IPC.updateCheck),
    download: (): Promise<void> => ipcRenderer.invoke(IPC.updateDownload),
    /** Những gì đổi: các bản mới hơn bản đang chạy (sau khi hỏi thấy bản mới), hoặc chính bản đang chạy. null = không tải được. */
    notes: (): Promise<ReleaseNotes[] | null> => ipcRenderer.invoke(IPC.updateNotes),
    /** Khởi động lại để cài; còn agent đang chạy thì main hỏi lại trước. */
    install: (): Promise<void> => ipcRenderer.invoke(IPC.updateInstall),
    onChanged(cb: (s: UpdateState) => void): () => void {
      const fn = (_e: IpcRendererEvent, s: UpdateState): void => cb(s)
      ipcRenderer.on(IPC.updateChanged, fn)
      return () => ipcRenderer.removeListener(IPC.updateChanged, fn)
    }
  },
  /** Computer use: ô Máy tính, bảng @ cửa sổ, thanh tiêu đề. */
  computer: {
    state: (): Promise<ComputerState> => ipcRenderer.invoke(CU_IPC.getState),
    onState(cb: (s: ComputerState) => void): () => void {
      const fn = (_e: IpcRendererEvent, s: ComputerState): void => cb(s)
      ipcRenderer.on(CU_IPC.state, fn)
      return () => ipcRenderer.removeListener(CU_IPC.state, fn)
    },
    windows: (): Promise<ComputerWindow[]> => ipcRenderer.invoke(CU_IPC.windows),
    command: (cmd: ComputerCommand): Promise<void> => ipcRenderer.invoke(CU_IPC.command, cmd),
    revoke: (sessionId: string, key?: string): Promise<void> => ipcRenderer.invoke(CU_IPC.revoke, sessionId, key),
    /** Chọn cửa sổ trong bảng @: cấp app cho phiên đang chạy của agent, trả dòng ngữ cảnh + ảnh cửa sổ. */
    attachWindow: (agentId: string, windowId: string, image = true): Promise<ComputerAttach> => ipcRenderer.invoke(CU_IPC.attachWindow, agentId, windowId, image),
    tierFor: (exe: string): Promise<{ tier: ComputerWindow['tier']; reason: ComputerWindow['reason'] } | null> => ipcRenderer.invoke(CU_IPC.tierFor, exe)
  },
  /** Màu app: Sáng / Tối / Theo Windows (Cài đặt → Giao diện). */
  theme: {
    /** Đồng bộ: script đầu trang đặt data-theme trước khi React vẽ (không chớp sai màu). */
    initial: (): ThemeState | null => {
      try {
        return ipcRenderer.sendSync(IPC.themeGetSync) as ThemeState
      } catch {
        return null
      }
    },
    get: (): Promise<ThemeState> => ipcRenderer.invoke(IPC.themeGet),
    /** Ctrl+Shift+L / nút mặt trời. */
    toggle: (): Promise<void> => ipcRenderer.invoke(IPC.themeToggle),
    onChanged(cb: (s: ThemeState) => void): () => void {
      const fn = (_e: IpcRendererEvent, s: ThemeState): void => cb(s)
      ipcRenderer.on(IPC.themeChanged, fn)
      return () => ipcRenderer.removeListener(IPC.themeChanged, fn)
    }
  },
  /** Ngôn ngữ giao diện (Cài đặt → Giao diện). */
  locale: {
    /** Đồng bộ: đặt ngôn ngữ trước khi React vẽ lần đầu (không chớp tiếng Việt rồi mới sang tiếng Anh). */
    initial: (): Locale | null => {
      try {
        return ipcRenderer.sendSync(IPC.localeGetSync) as Locale
      } catch {
        return null
      }
    }
  }
}

export type StagApi = typeof api

contextBridge.exposeInMainWorld('stag', api)
