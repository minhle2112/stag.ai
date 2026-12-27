import { useCallback, useEffect, useRef, useState } from 'react'
import { isCliKind } from '@shared/agentApi'
import { agentKind, type Workspace } from '@shared/types'
import { useT } from '../../i18n'
import { useAgents } from '../../store/agents'
import { pluginErr } from '../../store/plugins'
import { useUi } from '../../store/ui'
import { Popover } from '../canvas/frame'
import { Icon, type IconName } from '../Icon'
import { IconButton } from '../shell/IconButton'
import { useFocusedAgent } from './InfoPanel'

/** Dấu "Đã chép" / "Đã lưu" hiện chừng này rồi menu tự đóng. */
const DONE_MS = 1100

/** Nút chia sẻ hội thoại của agent đang chọn, trên thanh tiêu đề. */
export function ShareButton({ ws }: { ws: Workspace }): React.JSX.Element {
  const t = useT()
  const agent = useFocusedAgent(ws.id)
  const running = useAgents((s) => !!agent && !!s.byWs[ws.id]?.running[agent.id])
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null)
  // Terminal thường và adapter ngoài không ghi hội thoại mà app đọc được.
  const ready = !!agent && isCliKind(agentKind(agent)) && (running || !!agent.lastSessionId)
  const close = useCallback(() => {
    anchor?.focus()
    setAnchor(null)
  }, [anchor])
  // Agent bị xoá / phiên mất trong lúc menu mở: đóng hẳn, không tự mở lại khi chọn agent khác.
  useEffect(() => {
    if (!ready) setAnchor(null)
  }, [ready])
  return (
    <>
      <IconButton icon="share" tip={t('panel.share.title')} disabled={!ready} on={anchor ? true : undefined} onClick={(e) => setAnchor(e.currentTarget)} />
      {anchor && ready && (
        <Popover anchor={anchor} onClose={close}>
          <ShareMenu key={agent.id} agentId={agent.id} onClose={close} />
        </Popover>
      )}
    </>
  )
}

type Target = 'copy' | 'file'

function ShareMenu({ agentId, onClose }: { agentId: string; onClose: () => void }): React.JSX.Element {
  const t = useT()
  const ref = useRef<HTMLDivElement>(null)
  const alive = useRef(true)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const [busy, setBusy] = useState<Target | null>(null)
  const [done, setDone] = useState<Target | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    // Trang web là view gốc nằm trên HTML: ẩn đi trong lúc menu mở.
    const ui = useUi.getState()
    ui.modalOpened()
    alive.current = true
    // preventScroll: lúc này Popover còn chưa đặt menu vào chỗ.
    ref.current?.querySelector('button')?.focus({ preventScroll: true })
    return () => {
      alive.current = false
      clearTimeout(timer.current)
      ui.modalClosed()
    }
  }, [])

  const run = async (to: Target): Promise<void> => {
    if (busy || done) return
    setBusy(to)
    setError(null)
    try {
      const ok = await window.stag.agent.exportChat(agentId, to)
      if (!alive.current) return
      // false = người dùng huỷ hộp chọn chỗ lưu: để menu như cũ.
      if (ok) {
        setDone(to)
        timer.current = setTimeout(onClose, DONE_MS)
      }
    } catch (e) {
      if (alive.current) setError(pluginErr(e))
    }
    if (alive.current) setBusy(null)
  }

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const items = [...(ref.current?.querySelectorAll('button') ?? [])]
    const i = items.indexOf(document.activeElement as HTMLButtonElement)
    items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus()
  }

  const item = (to: Target, icon: IconName, label: string, doneLabel: string): React.JSX.Element => (
    <button type="button" role="menuitem" aria-disabled={!!busy} onClick={() => void run(to)} className="flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-left whitespace-nowrap hover:bg-panel-3">
      <Icon name={done === to ? 'check' : icon} size="s" className={done === to ? 'text-work' : 'text-muted'} />
      <span className={busy === to ? 'text-dim' : ''}>{done === to ? doneLabel : label}</span>
    </button>
  )

  return (
    <div ref={ref} role="menu" onKeyDown={onKeyDown} className="no-drag w-[210px] rounded-lg border border-line-2 bg-panel p-1 text-[13px] shadow-pop">
      {item('copy', 'copy', t('panel.share.copy'), t('common.copied'))}
      {item('file', 'import', t('panel.share.file'), t('common.saved'))}
      {error && (
        <div role="alert" className="max-h-32 overflow-y-auto px-2.5 py-1.5 text-[12px] break-words text-danger">
          {error}
        </div>
      )}
    </div>
  )
}
