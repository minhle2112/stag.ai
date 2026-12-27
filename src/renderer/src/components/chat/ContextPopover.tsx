import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ChatContextUsage } from '@shared/chat'
import { useChat } from '../../store/chat'
import { useT } from '../../i18n'
import { formatTokens } from '../../status'
import { Popover } from '../canvas/frame'
import { Icon } from '../Icon'
import { shortModel } from './chatLogic'
import { contextRows, detailGroups, detailName, pctText, type CtxRow, type CtxView, type DetailGroup } from './panelLogic'

export interface ContextPopoverProps {
  agentId: string
  /** Phần tử neo (nút % context ở ô soạn tin). */
  anchor: HTMLElement | null
  onClose: () => void
}

type Load = { usage: ChatContextUsage } | { error: string } | null

const CAP = 'pb-1 text-[11px] font-semibold tracking-[0.07em] text-dim uppercase'
/** Kẻ sọc: phần chừa để tự nén (không phải đang dùng, cũng không dùng được). */
const HATCH = 'repeating-linear-gradient(135deg, var(--color-line-3) 0 2px, transparent 2px 5px)'

/** Bảng chi tiết context của phiên (nút % context). */
export function ContextPopover({ agentId, anchor, onClose }: ContextPopoverProps): React.JSX.Element | null {
  const t = useT()
  const titleId = useId()
  const box = useRef<HTMLDivElement>(null)
  const phase = useChat((s) => s.byAgent[agentId]?.state.phase)
  const compacting = useChat((s) => !!s.byAgent[agentId]?.state.compacting)
  const [load, setLoad] = useState<Load>(null)
  /** Lần hỏi mới nhất: câu trả lời của lần cũ tới muộn thì bỏ. */
  const seq = useRef(0)

  const ask = useCallback(() => {
    const n = ++seq.current
    setLoad(null)
    window.stag.chat.context(agentId).then(
      (usage) => n === seq.current && setLoad({ usage }),
      (e) => n === seq.current && setLoad({ error: String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '') })
    )
  }, [agentId])
  useEffect(() => {
    ask()
    return () => {
      seq.current++
    }
  }, [ask])

  // Trang web trong app (khung bên phải) luôn nằm trên HTML: giữ bảng ở bên trái khung đó.
  const bounds = useMemo(() => {
    const dock = document.querySelector('[data-dock]')?.getBoundingClientRect()
    return dock && dock.left > 320 ? new DOMRect(0, 0, dock.left, window.innerHeight) : null
  }, [])

  // Mở thì đưa focus vào bảng; đóng thì trả về nút (trừ khi người dùng đã chuyển đi chỗ khác).
  useLayoutEffect(() => {
    box.current?.focus({ preventScroll: true })
    return () => {
      setTimeout(() => {
        if (!document.activeElement || document.activeElement === document.body) anchor?.focus({ preventScroll: true })
      }, 0)
    }
  }, [anchor])

  /** Tab chạy vòng trong bảng (phía sau đang bị lớp nền che). */
  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key !== 'Tab') return
    const all = Array.from(box.current?.querySelectorAll<HTMLElement>('button:not(:disabled), [tabindex="0"]') ?? [])
    const edge = e.shiftKey ? all[0] : all[all.length - 1]
    if (document.activeElement !== edge && !(e.shiftKey && document.activeElement === box.current)) return
    e.preventDefault()
    ;(e.shiftKey ? all[all.length - 1] : all[0])?.focus()
  }

  const view = load && 'usage' in load ? contextRows(load.usage) : null
  const canCompact = phase === 'idle' && !compacting
  const model = load && 'usage' in load ? shortModel(load.usage.model) : ''

  return (
    <Popover anchor={anchor} bounds={bounds} onClose={onClose}>
      {/* Cao cố định: Popover chỉ tính chỗ đặt một lần, dữ liệu tới sau không được đẩy bảng ra ngoài màn hình. */}
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-busy={!load}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className="flex h-[480px] max-h-[calc(100vh-16px)] w-[304px] max-w-[calc(100vw-8px)] flex-col rounded-[10px] border border-line-2 bg-pop text-[12px] text-muted shadow-pop outline-none"
      >
        <div className="flex shrink-0 items-center gap-2 px-3 pt-2.5 pb-2">
          <b id={titleId} className="min-w-0 truncate font-semibold text-fg">
            {t('chatPanels.ctx.title')}
          </b>
          {model && <span className="min-w-0 truncate text-[11px] text-dim">{model}</span>}
          <button type="button" onClick={onClose} aria-label={t('common.close')} className="ml-auto grid h-5 w-5 shrink-0 place-items-center rounded text-dim hover:bg-panel-3 hover:text-fg">
            <Icon name="x" size="s" />
          </button>
        </div>

        {!load && (
          <div role="status" className="flex flex-1 flex-col items-center justify-center gap-2.5 text-dim">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-line-2 border-t-accent" />
            {t('chatPanels.ctx.loading')}
          </div>
        )}
        {load && 'error' in load && (
          <div role="alert" className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2.5 px-4 text-center">
            <div className="text-fg">{t('chatPanels.ctx.failed')}</div>
            <div className="max-h-[140px] overflow-y-auto break-words text-dim select-text">{load.error}</div>
            <button
              type="button"
              onClick={() => {
                // Nút sắp biến mất: giữ focus trong bảng.
                box.current?.focus()
                ask()
              }}
              className="h-7 rounded-md border border-line-2 px-3 text-fg hover:border-line-3"
            >
              {t('common.retry')}
            </button>
          </div>
        )}
        {load && 'usage' in load && view && (
          <>
            <Summary view={view} />
            <div tabIndex={0} role="group" aria-labelledby={titleId} className="min-h-0 flex-1 overflow-y-auto border-t border-line px-3 pt-2.5 pb-2">
              <div className={CAP}>{t('chatPanels.ctx.byCategory')}</div>
              <ul>
                {view.rows.map((r) => (
                  <CategoryRow key={r.key} row={r} />
                ))}
              </ul>
              <Details details={load.usage.details} />
            </div>
          </>
        )}

        <div className="flex shrink-0 items-center gap-2 border-t border-line px-3 py-2">
          <span className="min-w-0 flex-1 text-[11px] leading-[1.35] text-dim">{!canCompact && !compacting && (phase === 'busy' || phase === 'waiting') ? t('chatPanels.ctx.busyHint') : ''}</span>
          <button
            type="button"
            disabled={!canCompact}
            onClick={() => {
              void useChat.getState().send(agentId, '/compact')
              onClose()
            }}
            className="h-7 shrink-0 rounded-md border border-line-2 px-3 font-medium text-fg hover:border-line-3 hover:bg-panel-3 disabled:opacity-50 disabled:hover:border-line-2 disabled:hover:bg-transparent"
          >
            {compacting ? t('chatPanels.ctx.compacting') : t('chatPanels.ctx.compact')}
          </button>
        </div>
      </div>
    </Popover>
  )
}

/** Tổng + thanh xếp chồng theo loại. Danh sách bên dưới có đủ nhãn và số nên không phải đoán theo màu. */
function Summary({ view }: { view: CtxView }): React.JSX.Element {
  const t = useT()
  const tip = (r: CtxRow): string => t('chatPanels.ctx.part', { name: r.label, tokens: r.tokens, pct: pctText(r.pct) })
  const bar = view.rows.filter((r) => r.kind !== 'deferred')
  return (
    <div className="shrink-0 px-3 pb-3">
      <div className="flex items-baseline gap-2">
        <span className="text-[20px] leading-7 font-semibold text-fg">{pctText(view.pct)}</span>
        <span className="min-w-0 truncate">{t('chatPanels.ctx.total', { used: view.total, max: formatTokens(view.max) })}</span>
      </div>
      {view.max > 0 && (
        <div
          role="img"
          aria-label={t('chatPanels.ctx.barLabel', {
            pct: pctText(view.pct),
            parts: bar
              .filter((r) => r.kind === 'used')
              .map((r) => `${r.label} ${pctText(r.pct)}`)
              .join(', ')
          })}
          className="relative mt-1.5"
        >
          {/* Đoạn rất nhỏ vẫn rộng 2px để thấy được. Vùng rê chuột cao hơn thanh. */}
          <div className="flex gap-0.5">
            {bar.map((r) => (
              <span key={r.key} data-tip={tip(r)} className="block min-w-0.5 py-1" style={{ flex: `${r.tokens} 1 0` }}>
                <i
                  className={`block h-2 rounded-[2px] ${r.kind === 'free' ? 'bg-line-2' : r.kind === 'buffer' ? 'border border-line-3' : ''}`}
                  style={{ background: r.kind === 'used' ? r.color : r.kind === 'buffer' ? HATCH : undefined }}
                />
              </span>
            ))}
          </div>
          {view.autoAt && <span className="absolute inset-y-0.5 w-0.5 rounded-[1px] bg-muted" style={{ left: `calc(${view.autoAt.pct}% - 1px)` }} />}
        </div>
      )}
      {view.autoAt && <div className="mt-1 text-[11px] text-dim">{t('chatPanels.ctx.autoAt', { tokens: formatTokens(view.autoAt.tokens) })}</div>}
    </div>
  )
}

function CategoryRow({ row }: { row: CtxRow }): React.JSX.Element {
  const t = useT()
  const deferred = row.kind === 'deferred'
  return (
    <li className="flex h-[22px] items-center gap-2" data-tip={deferred ? t('chatPanels.ctx.deferredTip') : undefined}>
      <i
        aria-hidden
        className={`h-2.5 w-2.5 shrink-0 rounded-[3px] ${row.kind === 'free' ? 'bg-line-2' : row.kind === 'buffer' ? 'border border-line-3' : deferred ? 'border border-dashed border-line-3' : ''}`}
        style={{ background: row.kind === 'used' ? row.color : row.kind === 'buffer' ? HATCH : undefined }}
      />
      <span className={`min-w-0 flex-1 truncate ${row.kind === 'used' ? 'text-fg' : 'text-muted'}`}>
        {row.label}
        {deferred && <span className="text-dim"> · {t('chatPanels.ctx.deferred')}</span>}
      </span>
      <span className="shrink-0 font-mono text-[11.5px]">{formatTokens(row.tokens)}</span>
      {/* Phần chưa nạp không chiếm chỗ nên không có %. */}
      <span className="w-[42px] shrink-0 text-right font-mono text-[11.5px] text-dim">{deferred ? '–' : pctText(row.pct)}</span>
    </li>
  )
}

/** Phần lớn nhất trong từng nhóm, mặc định gập. */
function Details({ details }: { details: ChatContextUsage['details'] }): React.JSX.Element | null {
  const t = useT()
  const id = useId()
  const groups = useMemo(() => detailGroups(details), [details])
  const [open, setOpen] = useState<DetailGroup | null>(null)
  if (!groups.length) return null
  return (
    <div className="mt-2.5 border-t border-line pt-2.5">
      <div className={CAP}>{t('chatPanels.ctx.largest')}</div>
      {groups.map(({ group, items }) => {
        const on = open === group
        return (
          <div key={group}>
            <button
              type="button"
              aria-expanded={on}
              aria-controls={on ? `${id}-${group}` : undefined}
              onClick={() => setOpen(on ? null : group)}
              className="-mx-1 flex h-6 w-[calc(100%+8px)] items-center gap-1.5 rounded px-1 text-left text-fg hover:bg-panel-3"
            >
              <Icon name="cr" size={12} className={`text-dim ${on ? 'rotate-90' : ''}`} />
              <span className="min-w-0 flex-1 truncate">{t(`chatPanels.group.${group}`)}</span>
              {!on && <span className="min-w-0 max-w-[55%] truncate text-[11px] text-muted">{detailName(group, items[0].name)}</span>}
            </button>
            {on && (
              <ul id={`${id}-${group}`} className="pb-1 pl-[18px]">
                {items.map((it, i) => (
                  <li key={`${i}:${it.name}`} className="flex h-5 items-center gap-2" data-tip={it.name}>
                    <span className="min-w-0 flex-1 truncate">{detailName(group, it.name)}</span>
                    <span className="shrink-0 font-mono text-[11.5px]">{formatTokens(it.tokens)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )
      })}
    </div>
  )
}
