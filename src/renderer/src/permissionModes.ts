import type { AgentCell, AgentKind, PermissionMode } from '@shared/types'
import { t } from '@shared/i18n'

/**
 * Mức quyền theo CLI của agent (main đổi sang cờ của từng CLI, xem agents.ts / codex.ts). `cell`: agy không kèm mức nào thì tự
 * vào Auto trong terminal, còn trong ô chat thì hỏi, nên lời giải thích của "Theo cài đặt" khác nhau.
 */
export function permissionModes(kind: AgentKind, cell: AgentCell = 'cli'): Array<{ id: PermissionMode; label: string; hint: string }> {
  if (kind === 'antigravity')
    return [
      { id: 'default', label: t('agents.perm.antigravity.default'), hint: t(cell === 'chat' ? 'agents.perm.antigravity.defaultChatHint' : 'agents.perm.antigravity.defaultHint') },
      { id: 'acceptEdits', label: t('agents.perm.acceptEdits'), hint: t('agents.perm.antigravity.acceptEditsHint') },
      { id: 'auto', label: t('agents.perm.auto'), hint: t('agents.perm.antigravity.autoHint') },
      { id: 'plan', label: t('agents.perm.antigravity.plan'), hint: t('agents.perm.antigravity.planHint') },
      { id: 'fullAccess', label: t('agents.perm.antigravity.fullAccess'), hint: t('agents.perm.antigravity.fullAccessHint') }
    ]
  if (kind === 'codex')
    return [
      { id: 'default', label: t('agents.perm.codex.default'), hint: t('agents.perm.codex.defaultHint') },
      { id: 'acceptEdits', label: t('agents.perm.acceptEdits'), hint: t('agents.perm.codex.acceptEditsHint') },
      { id: 'auto', label: t('agents.perm.auto'), hint: t('agents.perm.codex.autoHint') },
      { id: 'plan', label: t('agents.perm.codex.plan'), hint: t('agents.perm.codex.planHint') },
      { id: 'fullAccess', label: t('agents.perm.codex.fullAccess'), hint: t('agents.perm.codex.fullAccessHint') }
    ]
  return [
    { id: 'default', label: t('agents.perm.claude.default'), hint: t('agents.perm.claude.defaultHint') },
    { id: 'acceptEdits', label: t('agents.perm.acceptEdits'), hint: t('agents.perm.claude.acceptEditsHint') },
    { id: 'auto', label: t('agents.perm.auto'), hint: t('agents.perm.claude.autoHint') },
    { id: 'plan', label: t('agents.perm.claude.plan'), hint: t('agents.perm.claude.planHint') },
    { id: 'fullAccess', label: t('agents.perm.claude.fullAccess'), hint: t('agents.perm.claude.fullAccessHint') }
  ]
}
