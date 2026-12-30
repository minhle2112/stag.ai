// Ô tìm ở đầu menu Cài đặt: tìm theo tên mục và tên từng cài đặt, gõ không dấu cũng được.
import { t, type PlainKey } from '@shared/i18n'
import type { SettingsSection } from '../../store/ui'
import { fold } from '../dock/fileSearch'

/** Tên các cài đặt trong từng mục, đúng khoá mà trang đó dùng làm nhãn (bấm vào kết quả thì tìm nhãn này để cuộn tới). */
export const SETTING_NAMES: Record<SettingsSection, readonly PlainKey[]> = {
  general: [
    'settings.general.languageTheme', 'settings.general.zoom', 'settings.general.usageCodex', 'settings.general.usageAgy', 'settings.general.openAtLogin',
    'settings.general.reopen', 'settings.general.projectsDir', 'settings.general.shell', 'settings.general.fontSize', 'settings.general.notifications',
    'settings.general.notifyWaiting', 'settings.general.notifyDone', 'settings.general.sound', 'settings.general.closeAction', 'settings.general.confirmQuit'
  ],
  appearance: [
    'settings.appearance.language', 'settings.appearance.colorMode', 'settings.appearance.terminalFollow', 'settings.appearance.claudeSync', 'settings.appearance.quickToggle'
  ],
  hotkeys: [
    'hotkeys.a.palette', 'hotkeys.a.settings', 'hotkeys.a.sidebar', 'hotkeys.a.theme', 'hotkeys.a.newAgent', 'hotkeys.a.newProject', 'hotkeys.a.closeCell', 'hotkeys.a.maxCell',
    'hotkeys.a.files', 'hotkeys.a.terminal', 'hotkeys.a.web', 'hotkeys.a.changes', 'hotkeys.a.find', 'hotkeys.a.ask', 'hotkeys.a.model'
  ],
  voice: [
    'voice.settings.engineWhich', 'voice.settings.enable', 'voice.settings.hotkey', 'voice.settings.preview', 'voice.settings.sendCommand', 'voice.settings.unload', 'voice.settings.aiFix',
    'voice.settings.global', 'voice.settings.globalHotkey', 'voice.mic.title', 'voice.hotwords.title', 'voice.hotwords.auto', 'voice.fix.title', 'voice.fix.newline'
  ],
  adapters: ['adapters.list.external', 'adapters.list.builtin'],
  connectors: ['connectors.list.own'],
  skills: ['skills.library.title'],
  plugins: ['plugins.list.installed', 'plugins.available.title'],
  secrets: ['secrets.add'],
  passwords: [],
  compact: ['compact.at'],
  vault: [
    'memory.tpl.label', 'memory.agentTools.label', 'memory.workLog.label', 'memory.workDone.label', 'memory.note.budget', 'memory.note.keep', 'memory.index.archive', 'memory.index.budget'
  ],
  scope: ['scope.mode.label', 'scope.shell.label', 'scope.exempt.title'],
  agentApi: ['agentApi.manage', 'agentApi.message', 'agentApi.read', 'agentApi.confirmCreate'],
  browser: [
    'browserSettings.home', 'browserSettings.search', 'browserSettings.externalLabel', 'browserSettings.allowed', 'browserSettings.keepCookies', 'browserSettings.clear', 'browserSettings.agentTools'
  ],
  computer: [
    'computer.stopHotkey', 'computer.minimizeApp', 'computer.pauseOnUser', 'computer.screenshotAfter', 'computer.agentTools', 'computer.tierExe'
  ],
  data: ['settings.data.location'],
  about: ['settings.about.version', 'settings.about.update.check']
}

/** Từ hay gõ mà không có trong tên (cả hai ngôn ngữ). */
const WORDS: Partial<Record<SettingsSection, string>> = {
  general: 'general startup notification sound zoom',
  appearance: 'theme dark light mau giao dien ngon ngu language',
  hotkeys: 'phim tat shortcut keyboard hotkey',
  voice: 'giong noi micro mic voice soniox',
  adapters: 'claude codex antigravity gemini model cli',
  connectors: 'mcp oauth',
  secrets: 'api key token env',
  passwords: '2fa totp dang nhap login',
  compact: 'context token',
  vault: 'memory bo nho note obsidian',
  scope: 'lock khoa file',
  browser: 'web cookie',
  computer: 'computer use',
  about: 'version phien ban update cap nhat'
}

export interface SectionHit {
  id: SettingsSection
  /** Tên cài đặt khớp, để bấm thẳng tới; rỗng = chỉ khớp tên mục. */
  names: string[]
}

/** Mỗi mục hiện tối đa chừng này tên cài đặt. */
const MAX_NAMES = 6

/** Mục có đủ mọi từ đang gõ, theo thứ tự trên menu. */
export function searchSettings(query: string, sections: ReadonlyArray<{ id: SettingsSection; label: PlainKey }>): SectionHit[] {
  const words = fold(query.normalize('NFC')).split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const has = (text: string): boolean => words.every((w) => text.includes(w))
  return sections.flatMap(({ id, label }) => {
    const names = SETTING_NAMES[id].map((k) => t(k)).filter((n) => has(fold(n.normalize('NFC'))))
    return names.length || has(fold(`${t(label)} ${WORDS[id] ?? ''}`)) ? [{ id, names: [...new Set(names)].slice(0, MAX_NAMES) }] : []
  })
}
