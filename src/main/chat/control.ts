// Kiểm yêu cầu điều khiển phiên chat gửi từ renderer trước khi đưa cho CLI và lưu vào agent.
import { permissionFits } from '@shared/agentApi'
import type { ChatControl } from '@shared/chat'
import { MODEL_RE } from '@shared/settings'
import type { AgentKind, PermissionMode } from '@shared/types'

export const EFFORT_ID_RE = /^[a-z]{1,20}$/
const MODES: readonly PermissionMode[] = ['default', 'acceptEdits', 'auto', 'plan', 'fullAccess']

/** '' / "default" = bỏ ghi đè của agent, theo mặc định workspace / app. */
export const clearsOverride = (v: string | undefined): boolean => v === '' || v === 'default'

/** null = không hợp lệ (loại lạ, quyền loại agent này không có, id lạ). */
export function parseChatControl(raw: unknown, kind: AgentKind): ChatControl | null {
  const c = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
  switch (c.type) {
    case 'model':
      return typeof c.model === 'string' && c.model && MODEL_RE.test(c.model) ? { type: 'model', model: c.model } : null
    case 'effort':
      return typeof c.effort === 'string' && EFFORT_ID_RE.test(c.effort) ? { type: 'effort', effort: c.effort } : null
    case 'permission': {
      const mode = MODES.find((m) => m === c.mode)
      return mode && permissionFits(kind, mode) ? { type: 'permission', mode } : null
    }
    case 'stopTask':
      return typeof c.taskId === 'string' && c.taskId && c.taskId.length <= 200 ? { type: 'stopTask', taskId: c.taskId } : null
    default:
      return null
  }
}

/** Cho phép chuyển sang bypassPermissions giữa phiên (không tự bật mức đó). */
export const BYPASS_FLAG = '--allow-dangerously-skip-permissions'

/** Mức quyền của app → tên mức của Claude Code. */
export const claudeMode = (mode: string): string => (mode === 'fullAccess' ? 'bypassPermissions' : mode)

export const claudePermissionArgs = (mode: PermissionMode): string[] => (mode === 'default' ? [] : ['--permission-mode', claudeMode(mode)])
