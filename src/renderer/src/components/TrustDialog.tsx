import { useState } from 'react'
import { chatKind } from '../kinds'
import { useAgents } from '../store/agents'
import { useTrust } from '../store/trust'
import { useWorkspaceFlow } from '../store/workspaceFlow'
import { useActiveWorkspace } from '../store/workspaces'
import { useT } from '../i18n'
import { Button, Modal } from './Modal'
import { agentKind, type Workspace } from '@shared/types'

/** Workspace đang xem còn chờ người dùng trả lời "có tin cậy thư mục này không" (hỏi sau khi luồng tạo workspace xong). */
export function useTrustAsk(): Workspace | null {
  const ws = useActiveWorkspace()
  const later = useTrust((s) => s.later)
  const creating = useWorkspaceFlow((s) => !!s.inspection || !!s.report)
  return ws && !ws.trusted && !later[ws.id] && !creating ? ws : null
}

/** Hỏi một lần cho cả workspace; trả lời rồi thì agent nào cũng không hỏi lại. */
export function TrustDialog(): React.JSX.Element | null {
  const t = useT()
  const ws = useTrustAsk()
  const setLater = useTrust((s) => s.setLater)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!ws) return null
  const later = (): void => setLater(ws.id, true)
  return (
    <Modal
      title={t('workspace.trust.title')}
      width="w-[460px]"
      onClose={busy ? undefined : later}
      footer={
        <>
          <Button onClick={later} disabled={busy}>
            {t('workspace.trust.later')}
          </Button>
          <Button
            primary
            disabled={busy}
            onClick={() => {
              setBusy(true)
              setError('')
              // Main báo workspace đổi (wsChanged) → hộp tự đóng.
              window.stag.workspace
                .trust(ws.id)
                .then(() => {
                  // Ô vừa mở lỗi vì thư mục chưa được tin: mở lại luôn.
                  const { byWs, start } = useAgents.getState()
                  const w = byWs[ws.id]
                  for (const a of w?.agents ?? []) if (w?.errors[a.id] && chatKind(agentKind(a)) === 'claude') void start(ws.id, a.id, true)
                })
                .catch((e: Error) => setError(e.message))
                .finally(() => setBusy(false))
            }}
          >
            {t('workspace.trust.ok')}
          </Button>
        </>
      }
    >
      <div className="space-y-3 px-2.5 py-2 text-[13px]">
        <div className="rounded-lg border border-line-2 bg-panel-2 px-3 py-2">
          <div className="font-medium">{ws.name}</div>
          <div className="font-mono text-[12px] break-all text-muted">{ws.path}</div>
        </div>
        <p>{t('workspace.trust.body')}</p>
        <p className="text-muted">{t('workspace.trust.once')}</p>
        {error && <p className="text-danger-text">{error}</p>}
      </div>
    </Modal>
  )
}
