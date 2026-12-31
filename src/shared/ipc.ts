// Tên kênh IPC và kiểu dữ liệu dùng chung giữa main, preload và renderer.

export const IPC = {
  appInfo: 'app:info',
  winMinimize: 'win:minimize',
  winToggleMaximize: 'win:toggle-maximize',
  winClose: 'win:close',
  winIsMaximized: 'win:is-maximized',
  winMaximized: 'win:maximized',
  /** main → renderer: Ctrl + cuộn mà trang app không bắt được (con trỏ trên iframe): 1 = phóng to, -1 = thu nhỏ. */
  winZoomWheel: 'win:zoom-wheel',
  winEdit: 'win:edit',
  winQuit: 'win:quit',
  ptySpawn: 'pty:spawn',
  ptyWrite: 'pty:write',
  ptyResize: 'pty:resize',
  ptyKill: 'pty:kill',
  ptyData: 'pty:data',
  ptyExit: 'pty:exit',
  ptyClipboard: 'pty:clipboard',
  /** Xin lại chữ của một terminal; trả lời qua ptyReplayed để đúng thứ tự với ptyData. */
  ptyReplay: 'pty:replay',
  ptyReplayed: 'pty:replayed',
  /** Cửa sổ riêng của tab khung bên (main/paneWindows.ts). */
  paneOpen: 'pane:open',
  paneFocus: 'pane:focus',
  paneClose: 'pane:close',
  /** Đang kéo một tab khỏi hàng tab / vừa thả nó. */
  paneDrag: 'pane:drag',
  paneDrop: 'pane:drop',
  /** main → cửa sổ sẽ nhận tab đang kéo: phủ màu lên / bỏ. */
  paneDropHint: 'pane:dropHint',
  /** Cửa sổ riêng dời tới chỗ vừa thả tab duy nhất của nó. */
  paneMove: 'pane:move',
  /** main → cửa sổ riêng: người dùng bấm ×, đóng hết tab rồi tự đóng. */
  paneClosing: 'pane:closing',
  /** main → cửa sổ chính: một cửa sổ riêng đã đóng. */
  paneClosed: 'pane:closed',
  wsList: 'workspace:list',
  wsPick: 'workspace:pick',
  wsInspect: 'workspace:inspect',
  wsCreate: 'workspace:create',
  wsRemove: 'workspace:remove',
  /** Người dùng tin cậy thư mục của workspace (hỏi một lần, dùng cho mọi ô). */
  wsTrust: 'workspace:trust',
  /** Project trong workspace (xem main/projects.ts). */
  projectFolders: 'project:folders',
  projectCreate: 'project:create',
  projectUpdate: 'project:update',
  projectDeleteInfo: 'project:delete-info',
  projectRemove: 'project:remove',
  projectHideHint: 'project:hide-hint',
  /** main → renderer: một workspace vừa đổi ở main (project, "Luôn cho" giữa 2 project…), kèm bản mới. */
  wsChanged: 'workspace:changed',
  /** "Nhân bản sang <project>". */
  agentClone: 'agent:clone',
  vaultTree: 'vault:tree',
  vaultPick: 'vault:pick',
  vaultRead: 'vault:read',
  openFolder: 'shell:open-folder',
  templatesOpen: 'templates:open',
  agentSnapshot: 'agent:snapshot',
  agentCreate: 'agent:create',
  agentStart: 'agent:start',
  agentStop: 'agent:stop',
  agentNewSession: 'agent:new-session',
  agentMcpList: 'agent:mcp-list',
  agentMcpSet: 'agent:mcp-set',
  agentRemove: 'agent:remove',
  agentLayout: 'agent:layout',
  boardSnapshot: 'board:snapshot',
  boardChanged: 'board:changed',
  taskComplete: 'task:complete',
  taskDrop: 'task:drop',
  browserState: 'browser:state',
  browserChanged: 'browser:changed',
  browserReveal: 'browser:reveal',
  browserNewTab: 'browser:new-tab',
  browserCloseTab: 'browser:close-tab',
  browserActivate: 'browser:activate',
  browserNavigate: 'browser:navigate',
  browserBack: 'browser:back',
  browserForward: 'browser:forward',
  browserReload: 'browser:reload',
  browserZoomReset: 'browser:zoom-reset',
  browserBounds: 'browser:bounds',
  browserStill: 'browser:still',
  browserAsk: 'browser:ask',
  browserAnswer: 'browser:answer',
  agentRename: 'agent:rename',
  /** Phát một tin cho nhiều agent (BroadcastRequest → BroadcastResult). */
  agentBroadcast: 'agent:broadcast',
  /** Đổi giao diện ô của agent (CLI ↔ chat); chỉ khi không có phiên chạy. */
  /** Ô chat (shared/chat.ts): lấy danh sách + trạng thái, gửi tin, ngắt lượt, trả lời xin quyền; main → renderer: chatEvent. */
  chatSnapshot: 'chat:snapshot',
  chatSend: 'chat:send',
  chatInterrupt: 'chat:interrupt',
  chatPermission: 'chat:permission',
  chatEvent: 'chat:event',
  /** Đổi model / effort / quyền, dừng tác vụ của phiên chat đang chạy (ChatControl). */
  chatControl: 'chat:control',
  /** Bảng chi tiết context của phiên chat (ChatContextUsage). */
  chatContext: 'chat:context',
  /** Mở hộp chọn thư mục rồi thêm nó vào phiên chat đang chạy → đường dẫn, null = người dùng huỷ. */
  chatAddFolder: 'chat:add-folder',
  /** Đóng side chat (/btw) của một agent; gửi / ngắt / trả lời đi qua các kênh trên với id sideId(agentId). */
  chatSideClose: 'chat:side-close',
  agentReorder: 'agent:reorder',
  browserDevTools: 'browser:devtools',
  vaultIndex: 'vault:index',
  vaultSearch: 'vault:search',
  vaultWatch: 'vault:watch',
  vaultUnwatch: 'vault:unwatch',
  /** main → renderer: file trong vault đổi (Obsidian, agent hoặc người dùng sửa). Kèm `vaultPath`. */
  vaultChanged: 'vault:changed',
  settingsGet: 'settings:get',
  settingsSet: 'settings:set',
  /** main → renderer: cài đặt vừa đổi. */
  settingsChanged: 'settings:changed',
  /** main → renderer: agent vừa được tạo qua Agent API (AgentCreatedEvent): thêm ô + mở phiên. */
  agentCreated: 'agent:created',
  /** main → renderer: danh sách yêu cầu của agent chờ người dùng xác nhận (AgentRequest[]). */
  agentRequests: 'agent:requests',
  agentRequestList: 'agent:request-list',
  /** Người dùng xác nhận / từ chối một yêu cầu của agent (id, allow). */
  agentRequestAnswer: 'agent:request-answer',
  /** main → renderer: Agent API đổi / mở / xoá agent (AgentApiEvent). */
  agentApiEvent: 'agent:api-event',
  /** Người dùng trả lời câu hỏi khoá phạm vi (agent Codex sửa file trong vùng của agent khác). */
  scopeAnswer: 'scope:answer',
  /** Lưu note người dùng sửa trong app (kèm nội dung gốc để phát hiện sửa chồng). */
  vaultWrite: 'vault:write',
  vaultCreate: 'vault:create',
  /** Nút "Dọn ngay": dời mục đã xong cũ khỏi `_INDEX.md` của một / mọi workspace. */
  vaultCleanIndex: 'vault:clean-index',
  /** Agent đọc / ghi note nào (theo workspace). */
  vaultActivity: 'vault:activity',
  /** main → renderer: nhật ký đọc/ghi note của một workspace vừa đổi (kèm workspaceId). */
  vaultActivityChanged: 'vault:activity-changed',
  /** Khung bên (shared/files.ts): cây file, tìm theo tên / nội dung, thay đổi git. */
  filesDir: 'files:dir',
  filesAll: 'files:all',
  filesSearch: 'files:search',
  filesChanges: 'files:changes',
  filesDiff: 'files:diff',
  filesRead: 'files:read',
  filesWrite: 'files:write',
  filesStat: 'files:stat',
  filesText: 'files:text',
  filesBytes: 'files:bytes',
  filesThumb: 'files:thumb',
  filesOpen: 'files:open',
  filesReveal: 'files:reveal',
  /** Khoá đọc điểm ảnh của video + lưu ảnh một cảnh. */
  mediaKey: 'files:media-key',
  frameSave: 'files:frame-save',
  /** Hội thoại của phiên gần nhất của agent thành Markdown: chép vào clipboard / lưu file. */
  agentExport: 'agent:export',
  /** main → renderer: phím tắt của app bấm lúc con trỏ đang ở trong trang của Browser (Ctrl+Shift+D/B/F, Ctrl+`). */
  browserShortcut: 'browser:shortcut',
  /** Chế độ Soi của ô Browser: góp ý ghim lên trang. */
  inspectSnapshot: 'inspect:snapshot',
  inspectAct: 'inspect:act',
  /** main → renderer: góp ý của workspace đổi (kèm workspaceId). */
  inspectChanged: 'inspect:changed',
  /** main → renderer: người dùng bấm ghim trên trang (workspaceId, tabId, số góp ý). */
  inspectFocus: 'inspect:focus',
  /** Tìm nguồn: dự án có Vite / Next / WordPress không, đã cài chưa; cài / gỡ; lời nhờ agent gắn plugin. */
  inspectSetup: 'inspect:setup',
  inspectInstall: 'inspect:install',
  inspectUninstall: 'inspect:uninstall',
  inspectSetupMessage: 'inspect:setup-message',
  /** Ghi đè cài đặt của một workspace / agent (null = theo cấp trên). */
  settingsOverride: 'settings:override',
  /** Phiên bản app / Electron, thư mục dữ liệu (Settings → Giới thiệu). */
  appMeta: 'app:meta',
  /** Các shell có trên máy (Settings → Chung → Terminal). */
  shellsList: 'shells:list',
  /** Hộp thoại chọn thư mục (kèm tiêu đề và thư mục mở sẵn). */
  pickFolder: 'dialog:pick-folder',
  /** Gửi một thông báo thử (Settings → Chung → Thông báo). */
  notifyTest: 'notify:test',
  /** Kiểm tra một adapter CLI (file chạy, phiên bản, đăng nhập). */
  adapterCheck: 'adapter:check',
  /** Chọn một file .exe (Cài đặt → Adapter → đường dẫn). */
  pickFile: 'dialog:pick-file',
  /** Adapter ngoài (alpha): danh sách, cài từ npm / thư mục, gỡ, sửa, kiểm tra; main báo khi danh sách đổi. */
  adapterExtList: 'adapter-ext:list',
  adapterExtInstall: 'adapter-ext:install',
  adapterExtRemove: 'adapter-ext:remove',
  adapterExtUpdate: 'adapter-ext:update',
  adapterExtCheck: 'adapter-ext:check',
  adapterExtChanged: 'adapter-ext:changed',
  /** Connector (MCP): thêm / sửa, gỡ, nhập JSON, chép máy chủ có sẵn, thử kết nối, quét máy chủ của Claude Code / Codex. */
  connectorSave: 'connector:save',
  connectorRemove: 'connector:remove',
  connectorImport: 'connector:import',
  connectorCopy: 'connector:copy',
  connectorTest: 'connector:test',
  connectorScan: 'connector:scan',
  connectorUninstall: 'connector:uninstall',
  /** Bí mật: chỉ tên đi qua IPC theo chiều main → renderer; main báo khi danh sách đổi. */
  secretsList: 'secrets:list',
  secretsSet: 'secrets:set',
  secretsRemove: 'secrets:remove',
  secretsChanged: 'secrets:changed',
  /** Kho mật khẩu cho agent (Cài đặt → Mật khẩu). Mật khẩu / mã chỉ sang renderer khi bạn bấm Hiện / Chép. */
  credList: 'cred:list',
  credSave: 'cred:save',
  credPatch: 'cred:patch',
  credRemove: 'cred:remove',
  credNeverRemove: 'cred:never-remove',
  credReveal: 'cred:reveal',
  credCode: 'cred:code',
  credCopy: 'cred:copy',
  credLog: 'cred:log',
  credTotpPreview: 'cred:totp-preview',
  credScanScreen: 'cred:scan-screen',
  credScanImage: 'cred:scan-image',
  credImport: 'cred:import',
  credImportCommit: 'cred:import-commit',
  /** Nút chìa khoá của ô Browser: hiện lại bong bóng "Lưu mật khẩu?" của tab. */
  credReopen: 'cred:reopen',
  /** main → renderer: CredentialsState mới */
  credChanged: 'cred:changed',
  /** main → renderer: CredentialNotice (agent bị chặn điền) */
  credNotice: 'cred:notice',
  /** Connect từ danh mục (có thể mở trình duyệt đăng nhập OAuth), huỷ đăng nhập đang chờ, đăng nhập lại. */
  connectorConnect: 'connector:connect',
  connectorConnectCancel: 'connector:connect-cancel',
  connectorReauth: 'connector:reauth',
  /** Hàng chờ duyệt tool connector (Cài đặt → Connector → Duyệt); main báo khi đổi. */
  approvalsList: 'approvals:list',
  approvalsAnswer: 'approvals:answer',
  approvalsChanged: 'approvals:changed',
  /**
   * Skill: thư viện của stag.ai (danh sách, đọc, tạo, lưu, gỡ, nhập thư mục / zip, cài từ danh mục, chép skill có sẵn,
   * mở thư mục), đọc skill có sẵn / trong danh mục để xem, quét skill Claude Code / Codex tự nạp.
   */
  skillsList: 'skills:list',
  skillsRead: 'skills:read',
  skillsReadPath: 'skills:read-path',
  skillsCatalogDoc: 'skills:catalog-doc',
  skillsCreate: 'skills:create',
  skillsSave: 'skills:save',
  skillsRemove: 'skills:remove',
  skillsImport: 'skills:import',
  skillsInstall: 'skills:install',
  skillsCopy: 'skills:copy',
  skillsScan: 'skills:scan',
  skillsReveal: 'skills:reveal',
  /**
   * Plugin (alpha): danh sách, cài (npm / thư mục), duyệt quyền, gỡ, đọc lại / cài lại, khởi động lại worker,
   * lưu cấu hình, kiểm sức khoẻ, bấm một slot (mở URL / gọi worker); main báo khi danh sách / trạng thái đổi.
   */
  pluginsList: 'plugins:list',
  pluginsInstall: 'plugins:install',
  pluginsApprove: 'plugins:approve',
  pluginsRemove: 'plugins:remove',
  pluginsReload: 'plugins:reload',
  pluginsRestart: 'plugins:restart',
  pluginsConfig: 'plugins:config',
  pluginsHealth: 'plugins:health',
  pluginsSlot: 'plugins:slot',
  pluginsChanged: 'plugins:changed',
  pluginsBridge: 'plugins:bridge',
  pluginsCatalog: 'plugins:catalog',
  pluginsScaffold: 'plugins:scaffold',
  pluginsRunJob: 'plugins:runJob',
  pluginsRotateWebhook: 'plugins:rotateWebhook',
  pluginsStream: 'plugins:stream',
  /** main → renderer: người dùng bấm thông báo của agent → mở agent đó (kèm workspaceId, agentId). */
  revealAgent: 'agent:reveal',
  /** main → renderer: câu hỏi mở trang ngoài đã xong mà người dùng không bấm (hết giờ, Cài đặt đổi…), kèm askId. */
  browserAskClosed: 'browser:ask-closed',
  /** Xoá cookie / dữ liệu trang của trình duyệt một workspace (hoặc mọi workspace). */
  browserClearData: 'browser:clear-data',
  /** Dev server của dự án (Tab mới của browser): danh sách, chạy trong tab, huỷ. */
  devServerList: 'dev-server:list',
  devServerStart: 'dev-server:start',
  devServerCancel: 'dev-server:cancel',
  /** Gõ bằng giọng nói: trạng thái model / tiến trình nhận dạng (get + sự kiện main → renderer). */
  voiceStatus: 'voice:status',
  voiceChanged: 'voice:changed',
  voiceDownload: 'voice:download',
  voiceCancel: 'voice:cancel',
  voiceRemove: 'voice:remove',
  /** Người dùng bắt đầu nói: bật tiến trình nhận dạng + nạp model trong lúc đang nói. */
  voicePrewarm: 'voice:prewarm',
  /** Tắt tiến trình nhận dạng ngay (trả RAM). */
  voiceUnload: 'voice:unload',
  voiceTranscribe: 'voice:transcribe',
  /** Từ vựng của workspace (tên file, hàm, class, thư viện) để gợi ý cho máy nhận dạng. */
  voiceVocab: 'voice:vocab',
  /** Máy đám mây Soniox (V3): có key chưa + số giây đã dùng tháng này. */
  voiceCloudInfo: 'voice:cloud-info',
  /** Mở một lượt nói lên Soniox (id do renderer đặt, kèm từ gợi ý). */
  voiceCloudStart: 'voice:cloud-start',
  /** renderer → main (không chờ): một khúc âm thanh 16 kHz mono của lượt nói. */
  voiceCloudAudio: 'voice:cloud-audio',
  /** Hết âm thanh → chữ cuối cùng. */
  voiceCloudEnd: 'voice:cloud-end',
  voiceCloudCancel: 'voice:cloud-cancel',
  /** main → renderer: chữ đã chốt + chữ đang đoán của một lượt nói. */
  voiceCloudText: 'voice:cloud-text',
  /** Thử API key (gửi nửa giây im lặng). */
  voiceCloudTest: 'voice:cloud-test',
  /** V4: sửa bằng AI (có key chưa / sửa một câu / thử key). */
  voiceAiInfo: 'voice:ai-info',
  voiceAiFix: 'voice:ai-fix',
  voiceAiTest: 'voice:ai-test',
  /** main → renderer: phím tắt toàn hệ thống ('toggle') hoặc Esc toàn hệ thống ('cancel'). */
  voiceGlobal: 'voice:global',
  /** Lỗi đăng ký phím tắt toàn hệ thống (để Cài đặt báo). */
  voiceGlobalInfo: 'voice:global-info',
  /** renderer → main (không chờ): trạng thái lượt nói ngoài app cho ô nổi. */
  voiceOverlay: 'voice:overlay',
  /** Dán chữ vào ứng dụng đang mở (+ Enter nếu nói "gửi"). */
  voiceType: 'voice:type',
  /** Usage tài khoản Claude (shared/claudeUsage.ts): lấy trạng thái, hỏi lại ngay; main → renderer: claudeUsageChanged. */
  claudeUsageGet: 'claude-usage:get',
  claudeUsageRefresh: 'claude-usage:refresh',
  claudeUsageChanged: 'claude-usage:changed',
  /** Hạn mức Codex / Antigravity (shared/cliUsage.ts), tham số đầu = CliUsageId; main → renderer: cliUsageChanged(id, state). */
  cliUsageGet: 'cli-usage:get',
  cliUsageRefresh: 'cli-usage:refresh',
  cliUsageChanged: 'cli-usage:changed',
  /** Đăng nhập / đăng xuất CLI (shared/cliLogin.ts), tham số đầu = CliAdapterId; main → renderer: cliLoginChanged(id, state). */
  cliLoginGet: 'cli-login:get',
  cliLoginRunning: 'cli-login:running',
  cliLoginSignIn: 'cli-login:sign-in',
  cliLoginCode: 'cli-login:code',
  cliLoginOpen: 'cli-login:open',
  cliLoginCancel: 'cli-login:cancel',
  cliLoginSignOut: 'cli-login:sign-out',
  cliLoginChanged: 'cli-login:changed',
  /** Bản mới của app (shared/update.ts): trạng thái, hỏi, tải, khởi động lại để cài; main → renderer: updateChanged. */
  updateGet: 'update:get',
  updateCheck: 'update:check',
  updateDownload: 'update:download',
  updateInstall: 'update:install',
  /** "Có gì mới": từ bản đang chạy tới bản vừa tìm thấy, hoặc của chính bản đang chạy. */
  updateNotes: 'update:notes',
  updateChanged: 'update:changed',
  /** Màu app (shared/theme.ts): lấy trạng thái (themeGetSync cho script đầu trang), đổi nhanh sáng / tối; main → renderer: themeChanged. */
  themeGet: 'theme:get',
  themeGetSync: 'theme:get-sync',
  themeToggle: 'theme:toggle',
  themeChanged: 'theme:changed',
  /** Ngôn ngữ giao diện lúc mở trang (đồng bộ, trước khi React vẽ); đổi sau đó đi qua settingsChanged. */
  localeGetSync: 'locale:get-sync'
} as const

export interface AppInfo {
  /** Thư mục làm việc lúc mở app (tạm dùng cho M0, M1 thay bằng workspace). */
  cwd: string
  platform: string
}

export interface PtySpawnOptions {
  /** Lệnh chạy; bỏ trống = shell mặc định (PowerShell trên Windows). */
  command?: string
  /** Chuỗi = dòng lệnh thô đưa thẳng cho Windows (node-pty không tự thêm nháy), dùng khi chạy file .cmd qua cmd.exe. */
  args?: string[] | string
  cwd: string
  cols: number
  rows: number
}

/** Chữ terminal đã xuất (phần cuối) và cỡ của nó; tiến trình đã thoát thì không có cỡ. */
export interface PtyReplay {
  data: string
  cols?: number
  rows?: number
}

/** Mở một cửa sổ riêng cho khung `id`; `rect` = chỗ khung bên đang đứng (px CSS trong cửa sổ chính). */
export interface PaneOpen {
  wsId: string
  id: string
  rect: { x: number; y: number; width: number; height: number }
  /** Chỗ con trỏ lúc thả tab (toạ độ màn hình): cửa sổ mở ngay đó thay vì cạnh `rect`. */
  at?: { x: number; y: number }
}

/** Tab đang kéo khỏi hàng. `home`: con trỏ còn trong khung của chính nó, thả ra là thôi. */
export interface PaneDrag {
  wsId: string
  label: string
  home: boolean
}

export interface PaneDrop {
  /** null = về chỗ cũ, 'new' = cửa sổ mới, còn lại là khung nhận tab ('side' = khung bên của cửa sổ chính). */
  to: null | 'new' | { panel: string }
  at: { x: number; y: number }
}

export interface PtyExit {
  exitCode: number
  signal?: number
}
