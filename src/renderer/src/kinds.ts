import { isCliKind } from '@shared/agentApi'
import type { AgentKind, CliAdapterId } from '@shared/types'

/** Tên hiện của ba CLI có sẵn (tên riêng nên không dịch). */
export const CLI_LABEL: Record<CliAdapterId, string> = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity' }

/**
 * CLI của agent nếu nó dùng được ô Chat; null = chỉ có ô terminal (terminal thường, adapter ngoài). Cả ba CLI có sẵn đều có
 * giao thức chat: Claude stream-json, Codex app-server, Antigravity `agy acp`.
 */
export const chatKind = (kind: AgentKind): CliAdapterId | null => (isCliKind(kind) ? kind : null)
