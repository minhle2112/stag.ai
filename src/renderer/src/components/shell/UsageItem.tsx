import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { formatAgo, formatReset, pacePercent, usageLevel, type UsageLevel, type UsageWarning, type UsageWindow } from '@shared/claudeUsage'
import type { CliAdapterId } from '@shared/types'
import { useUi } from '../../store/ui'
import { useT } from '../../i18n'
import { LoginBox, SignOutConfirm, useCliLogin } from './AccountLogin'

const LEVEL_COLOR: Record<UsageLevel, string> = {
  ok: 'var(--color-accent)',
  high: 'var(--color-wait)',
  max: 'var(--color-danger)',
  na: 'var(--color-dim)'
}

function Ring({ percent }: { percent: number }): React.JSX.Element {
  const r = 5.2
  const c = 2 * Math.PI * r
  return (
    <svg viewBox="0 0 14 14" width="14" height="14" className="shrink-0" aria-hidden>
      <circle cx="7" cy="7" r={r} fill="none" strokeWidth="2.6" stroke="var(--color-line-2)" />
      <circle
        cx="7"
        cy="7"
        r={r}
        fill="none"
        strokeWidth="2.6"
        stroke="currentColor"
        strokeLinecap="round"
        strokeDasharray={`${(c * Math.min(percent, 100)) / 100} ${c}`}
        transform="rotate(-90 7 7)"
      />
    </svg>
  )
}

/** Vòng + số % + nhãn nhỏ ("5g" / "tuần"). */
function RingStat({ w, label }: { w: UsageWindow; label: string }): React.JSX.Element {
  const lv = usageLevel(w.percent)
  return (
    <span className="flex items-center gap-1" style={{ color: LEVEL_COLOR[lv] }}>
      <Ring percent={w.percent} />
      <span className={`font-mono text-[11.5px] ${lv === 'ok' ? 'text-fg' : ''}`}>{w.percent}%</span>
      <span className="text-[10.5px] text-dim">{label}</span>
    </span>
  )
}

function Meter({ name, w, windowMs, now }: { name: string; w: UsageWindow; windowMs: number; now: number }): React.JSX.Element {
  const t = useT()
  const lv = usageLevel(w.percent)
  const pace = pacePercent(w.resetsAt, windowMs, now)
  const reset = formatReset(w.resetsAt, now)
  return (
    <div className="rounded-md px-2.5 py-[7px]">
      <div className="mb-1.5 flex items-baseline gap-2">
        <span className="flex-1 text-fg">{name}</span>
        <span className="font-mono text-[12px]" style={lv === 'ok' ? undefined : { color: LEVEL_COLOR[lv] }}>
          {w.percent}%
        </span>
      </div>
      <div className="relative h-1.5 rounded-[3px] bg-line-2">
        <i className="block h-full rounded-[3px]" style={{ width: `${Math.min(w.percent, 100)}%`, background: LEVEL_COLOR[lv] }} />
        {pace !== null && (
          <span
            className="absolute -top-0.5 -bottom-0.5 w-0.5 rounded-[1px] bg-muted opacity-70"
            style={{ left: `calc(${pace}% - 1px)` }}
            data-tip={t('usage.item.paceTip')}
          />
        )}
      </div>
      {reset && <div className="mt-[5px] text-[11px] text-dim">{t('usage.item.reset', { when: reset })}</div>}
    </div>
  )
}

const CAP = 'px-2.5 pt-1.5 pb-0.5 text-[11px] font-semibold tracking-[0.07em] text-dim'
const LINK = 'rounded-[5px] px-1.5 py-[3px] text-muted hover:bg-panel-3 hover:text-fg disabled:opacity-50'

export interface UsageRing {
  w: UsageWindow
  /** Nhãn nhỏ cạnh vòng ("5g", "tuần"). */
  short: string
  /** Tên trong chú thích khi rê chuột ("phiên 5 giờ"). */
  name: string
}

export interface UsageSection {
  cap: string
  meters: Array<{ name: string; w: UsageWindow; ms: number }>
}

/** Những gì một mục usage cần để vẽ; Claude, Codex và Antigravity cùng một khuôn. */
export interface UsageItemProps {
  id: CliAdapterId
  name: string
  glyph: ReactNode
  status: 'loading' | 'ok' | 'signedOut' | 'error'
  /** Vòng % trên thanh trạng thái. */
  rings: UsageRing[]
  /** Bảng chi tiết, theo giờ đang hiện. */
  sections: UsageSection[]
  warn: (now: number) => UsageWarning | null
  /** Dòng dưới tên trong bảng (email), '' = chữ thay thế theo trạng thái. */
  email: string
  plan: string
  fetchedAt: number | null
  error?: string
  /** 'signedOut' chỉ vì phiên hết hạn (Claude): vẫn còn tài khoản để đăng xuất. */
  expired?: boolean
  refresh: () => Promise<void>
}

/** Mục usage ở thanh trạng thái (kiểu B "Hai vòng"): % từng giới hạn; bấm mở bảng chi tiết. */
export function UsageItem({ id, name, glyph, status, rings, sections, warn, email, plan, fetchedAt, error, expired, refresh }: UsageItemProps): React.JSX.Element {
  const t = useT()
  const openSettings = useUi((s) => s.openSettings)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const login = useCliLogin(id)
  /** Đang hỏi lại trước khi đăng xuất. */
  const [confirm, setConfirm] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const btn = useRef<HTMLButtonElement>(null)
  const [pos, setPos] = useState<{ left: number; bottom: number } | null>(null)

  // Giờ reset / "N phút trước" chạy theo đồng hồ.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])

  useLayoutEffect(() => {
    if (!open || !btn.current) return
    const r = btn.current.getBoundingClientRect()
    setPos({ left: Math.max(4, Math.min(r.left, window.innerWidth - 334)), bottom: window.innerHeight - r.top + 4 })
  }, [open])

  useEffect(() => {
    if (!open) setConfirm(false)
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const ok = status === 'ok'
  const signingIn = login.phase === 'starting' || login.phase === 'waiting' || login.phase === 'finishing'
  const canSignOut = login.phase === 'idle' && !confirm && (ok || status === 'error' || !!expired)
  const tNow = Math.max(now, fetchedAt ?? 0)
  const tip = ok
    ? rings
        .map(({ w, name: n }) => {
          const when = formatReset(w.resetsAt, tNow)
          return when ? t('usage.item.tipWindowReset', { name: n, percent: w.percent, when }) : t('usage.item.tipWindow', { name: n, percent: w.percent })
        })
        .join(' · ')
    : status === 'loading'
      ? t('usage.item.loading')
      : status === 'signedOut'
        ? expired
          ? t('usage.login.expired')
          : t('usage.item.signedOut', { name })
        : error
          ? t('usage.item.failedWith', { error })
          : t('usage.item.failed')

  async function reload(): Promise<void> {
    setBusy(true)
    try {
      await refresh()
    } finally {
      setBusy(false)
    }
  }

  const warning = ok ? warn(tNow) : null

  return (
    <>
      <button
        ref={btn}
        type="button"
        onClick={() => setOpen((v) => !v)}
        data-usage={name}
        data-tip={open ? undefined : `${name}: ${tip}`}
        aria-label={`${name}: ${tip}`}
        className={`flex h-[22px] shrink-0 items-center gap-1.5 rounded px-2 hover:bg-panel-2 hover:text-fg ${open ? 'bg-panel-2 text-fg' : ''}`}
      >
        {glyph}
        {ok && rings.length > 0 ? (
          rings.map((r, i) => (
            <span key={r.short} className={i ? 'ml-1' : ''}>
              <RingStat w={r.w} label={r.short} />
            </span>
          ))
        ) : (
          <span className="text-dim">{signingIn ? t('usage.login.barWaiting', { name }) : status === 'signedOut' ? (expired ? `${name} —` : t('usage.item.signIn', { name })) : status === 'loading' ? `${name}…` : `${name} —`}</span>
        )}
      </button>
      {open &&
        pos &&
        createPortal(
          <>
            <div className="fixed inset-0 z-40" onMouseDown={() => setOpen(false)} />
            <div
              className="fixed z-50 w-[330px] rounded-[10px] border border-line-2 bg-pop p-1.5 text-[12px] text-muted shadow-pop"
              style={{ left: pos.left, bottom: pos.bottom }}
            >
              <div className="flex items-center gap-2 px-2 pt-1.5 pb-2">
                {glyph}
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-fg">{name}</div>
                  <div className="truncate text-[11px] text-dim">
                    {email || (status === 'signedOut' ? t(expired ? 'usage.login.expired' : 'usage.item.notSignedIn') : status === 'loading' ? t('usage.item.loading') : t('usage.item.account', { name }))}
                  </div>
                </div>
                {plan && <span className="rounded-full bg-accent/12 px-[7px] py-0.5 text-[10.5px] font-semibold text-accent">{plan}</span>}
              </div>

              {confirm ? (
                <SignOutConfirm id={id} name={name} close={() => setConfirm(false)} />
              ) : (
                (status === 'signedOut' || login.phase !== 'idle' || login.error) && <LoginBox id={id} login={login} canSignIn={status === 'signedOut'} hint={expired ? t('usage.login.expiredHint') : undefined} />
              )}
              {status === 'error' && (
                <div className="mx-1.5 my-1 rounded-md border border-danger/25 bg-danger/10 px-2.5 py-2 leading-[1.45] text-danger-text">
                  {t('usage.item.failedWith', { error: error ?? '' })}
                </div>
              )}
              {warning && (
                <div
                  className={`mx-1.5 my-1 rounded-md border px-2.5 py-2 leading-[1.45] ${
                    warning.tone === 'danger' ? 'border-danger/25 bg-danger/10 text-danger-text' : 'border-wait/25 bg-wait/8 text-wait-text'
                  }`}
                >
                  {warning.text}
                </div>
              )}

              {ok &&
                sections.map((s) => (
                  <div key={s.cap}>
                    <div className={CAP}>{s.cap}</div>
                    {s.meters.map((m) => (
                      <Meter key={m.name} name={m.name} w={m.w} windowMs={m.ms} now={tNow} />
                    ))}
                  </div>
                ))}

              <div className="mx-1 my-1.5 h-px bg-line" />
              <div className="flex items-center gap-1.5 px-2 pt-1.5 pb-1 text-[11px] text-dim">
                <span className="truncate" data-tip={ok && error ? error : undefined}>
                  {ok ? `${formatAgo(fetchedAt, tNow)}${error ? t('usage.item.lastFailed') : ''}` : ''}
                </span>
                <span className="flex-1" />
                {canSignOut && (
                  <button type="button" className={LINK} data-signout onClick={() => setConfirm(true)}>
                    {t('usage.login.signOut')}
                  </button>
                )}
                <button type="button" className={LINK} disabled={busy} onClick={() => void reload()}>
                  {busy ? t('usage.item.asking') : t('usage.item.refresh')}
                </button>
                <button
                  type="button"
                  className={LINK}
                  onClick={() => {
                    setOpen(false)
                    openSettings('general')
                  }}
                >
                  {t('usage.item.settings')}
                </button>
              </div>
            </div>
          </>,
          document.body
        )}
    </>
  )
}
