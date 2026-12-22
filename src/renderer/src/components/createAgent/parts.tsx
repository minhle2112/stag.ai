import type { ReactNode } from 'react'
import type { AgentKind } from '@shared/types'
import { useT } from '../../i18n'
import { Icon, type IconName } from '../Icon'

/** Ô nhập của hộp tạo agent: cao 36px, viền ≥ 3:1, vòng sáng teal khi focus. */
export const FIELD =
  'w-full rounded-lg border border-input-line/60 bg-panel px-3 text-[13px] outline-none transition-[border-color,box-shadow] placeholder:text-dim hover:border-input-line focus:border-accent focus:ring-3 focus:ring-accent/15'

/** Màu nền khớp `AdapterTile` (một loại agent cùng màu ở mọi màn hình). */
const KIND_LOOK: Record<AgentKind, { icon: IconName; tone: string }> = {
  claude: { icon: 'spark', tone: 'bg-[#c96442] text-white' },
  codex: { icon: 'code', tone: 'bg-[#4a515a] text-white' },
  antigravity: { icon: 'hex', tone: 'bg-[#5b4bd6] text-white' },
  external: { icon: 'plug', tone: 'bg-[#2f6fd0] text-white' },
  terminal: { icon: 'term', tone: 'bg-panel-3 text-fg shadow-[inset_0_0_0_1px_var(--color-line-3)]' }
}

export function KindIcon({ kind, size }: { kind: AgentKind; size: 'l' | 's' }): React.JSX.Element {
  const look = KIND_LOOK[kind]
  return (
    <span className={`grid shrink-0 place-items-center ${size === 'l' ? 'h-10 w-10 rounded-[10px]' : 'h-5 w-5 rounded-md'} ${look.tone}`}>
      <Icon name={look.icon} size={size === 'l' ? 20 : 12} />
    </span>
  )
}

/** Thẻ chọn loại ở bước 1: bấm là sang bước 2. `row` = nằm ngang (Terminal, hoặc khi chỉ có một loại). */
export function KindCard({
  kind,
  label,
  hint,
  chosen,
  autoFocus,
  row,
  onPick
}: {
  kind: AgentKind
  label: string
  hint: string
  /** Loại đang chọn (khi quay lại từ bước sau). */
  chosen: boolean
  autoFocus: boolean
  row?: boolean
  onPick: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      autoFocus={autoFocus}
      aria-current={chosen || undefined}
      onClick={onPick}
      data-tip={kind === 'external' ? `${label}\n${hint}` : hint}
      aria-description={hint}
      className={`group relative flex w-full items-center rounded-xl border bg-panel transition-[border-color,box-shadow,background-color] hover:border-accent/60 hover:shadow-card ${
        row ? 'gap-3 p-3.5 text-left' : 'flex-col gap-3.5 px-3 py-8'
      } ${chosen ? 'border-accent ring-1 ring-accent' : 'border-line-2'}`}
    >
      <KindIcon kind={kind} size="l" />
      <span className={`text-[13.5px] font-semibold ${row ? 'min-w-0 flex-1 truncate' : 'line-clamp-2 max-w-full text-center wrap-anywhere'}`}>{label}</span>
      {(row || chosen) && (
        <span className={`${chosen ? 'text-accent-text' : 'text-dim'} transition-[color,translate] group-hover:text-accent-text ${row ? 'group-hover:translate-x-0.5' : 'absolute top-3 right-3'}`}>
          <Icon name={chosen ? 'check' : 'ar'} />
        </span>
      )}
    </button>
  )
}

/** Thanh bước ở đầu hộp. Bước đã qua bấm được để quay lại. */
export function Stepper({
  steps,
  current,
  disabled,
  onGo
}: {
  steps: Array<{ label: string; icon?: ReactNode }>
  /** Bắt đầu từ 0. */
  current: number
  disabled: boolean
  onGo: (i: number) => void
}): React.JSX.Element {
  const t = useT()
  return (
    <ol className="flex items-center gap-2.5" aria-label={t('agents.create.stepOf', { n: current + 1, total: steps.length })}>
      {steps.map((s, i) => {
        const done = i < current
        const now = i === current
        const body = (
          <>
            {done && s.icon ? (
              s.icon
            ) : (
              <span
                className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] font-semibold tabular-nums ${
                  now ? 'bg-accent text-accent-on' : done ? 'bg-accent/15 text-accent-text' : 'bg-panel-2 text-muted shadow-[inset_0_0_0_1px_var(--color-line-2)]'
                }`}
              >
                {done ? <Icon name="check" size={12} /> : i + 1}
              </span>
            )}
            <span className="truncate">{s.label}</span>
          </>
        )
        return (
          <li key={i} className="contents">
            {i > 0 && <span aria-hidden className={`h-px min-w-4 flex-1 ${done || now ? 'bg-accent/50' : 'bg-line-2'}`} />}
            {done ? (
              <button
                type="button"
                disabled={disabled}
                onClick={() => onGo(i)}
                className="flex max-w-44 items-center gap-2 rounded-md text-[12.5px] font-medium text-muted hover:text-fg"
              >
                {body}
              </button>
            ) : (
              <span aria-current={now ? 'step' : undefined} className={`flex max-w-44 items-center gap-2 text-[12.5px] ${now ? 'font-semibold text-fg' : 'text-muted'}`}>
                {body}
              </span>
            )}
          </li>
        )
      })}
    </ol>
  )
}

/** Nhãn + ô nhập. `group` = nhóm nhiều nút chọn (fieldset) thay vì một ô nhập. */
export function Field({
  label,
  error,
  group,
  className = '',
  children
}: {
  label: string
  error?: string | null
  group?: boolean
  className?: string
  children: ReactNode
}): React.JSX.Element {
  const foot = error ? (
    <div role="alert" className="mt-1.5 text-[12px] text-danger-text">
      {error}
    </div>
  ) : null
  if (group)
    return (
      <fieldset className={`min-w-0 ${className}`}>
        <legend className="mb-1.5 text-[12.5px] font-medium">{label}</legend>
        {children}
        {foot}
      </fieldset>
    )
  return (
    <div className={className}>
      <label className="block">
        <span className="mb-1.5 block text-[12.5px] font-medium">{label}</span>
        {children}
      </label>
      {foot}
    </div>
  )
}

/** Thẻ chọn một trong vài mục (radio thật ở dưới: phím mũi tên và trình đọc màn hình dùng được). */
export function ChoiceCard({
  name,
  checked,
  autoFocus,
  onPick,
  art,
  label,
  hint
}: {
  name: string
  checked: boolean
  autoFocus?: boolean
  onPick: () => void
  art: ReactNode
  label: string
  hint: string
}): React.JSX.Element {
  return (
    <label
      data-tip={hint}
      className={`relative flex cursor-pointer items-center gap-3 rounded-xl border p-2.5 transition-[border-color,background-color] has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent ${
        checked ? 'border-accent bg-accent/6 ring-1 ring-accent' : 'border-line-2 bg-panel hover:border-line-3 hover:bg-panel-2'
      }`}
    >
      <input type="radio" name={name} checked={checked} autoFocus={autoFocus} onChange={onPick} aria-description={hint} className="sr-only" />
      {art}
      <span className="min-w-0 flex-1 text-[13px] font-medium">{label}</span>
    </label>
  )
}

export function ChoiceIcon({ name, on }: { name: IconName; on: boolean }): React.JSX.Element {
  return (
    <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg ${on ? 'bg-accent text-accent-on' : 'bg-panel-2 text-muted'}`}>
      <Icon name={name} size="s" />
    </span>
  )
}

/** Hình thu nhỏ của hai kiểu ô: dòng lệnh, hoặc bong bóng hội thoại. */
export function CellArt({ chat }: { chat: boolean }): React.JSX.Element {
  return (
    <span aria-hidden className="flex h-11 w-16 shrink-0 flex-col justify-center gap-1 rounded-lg border border-line-2 bg-bg px-2">
      {chat ? (
        <>
          <span className="h-2 w-7 self-end rounded-full bg-accent/60" />
          <span className="h-2 w-9 rounded-full bg-line-3" />
          <span className="h-2 w-5 self-end rounded-full bg-accent/60" />
        </>
      ) : (
        <>
          <span className="flex items-center gap-1">
            <span className="h-1 w-1 rounded-full bg-accent" />
            <span className="h-1 w-8 rounded-full bg-line-3" />
          </span>
          <span className="ml-2 h-1 w-6 rounded-full bg-line-3" />
          <span className="flex items-center gap-1">
            <span className="h-1 w-1 rounded-full bg-accent" />
            <span className="h-2 w-1 bg-fg/70" />
          </span>
        </>
      )}
    </span>
  )
}
