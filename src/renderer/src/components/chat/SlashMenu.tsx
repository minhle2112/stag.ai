import { useEffect, useRef } from 'react'
import { useT } from '../../i18n'
import type { CommandMatch } from './composerLogic'
import { MenuPanel } from './MenuPanel'

/** Danh sách lệnh `/` lọc theo chữ đang gõ. Phím do ô nhập xử lý (con trỏ vẫn ở đó); đây chỉ vẽ và nhận chuột. */
export function SlashMenu({
  id,
  matches,
  loading,
  sel,
  onHover,
  onPick
}: {
  /** Id của danh sách; dòng thứ i là `<id>-<i>`. */
  id: string
  matches: CommandMatch[]
  loading: boolean
  sel: number
  onHover: (i: number) => void
  onPick: (m: CommandMatch) => void
}): React.JSX.Element {
  const t = useT()
  const ref = useRef<HTMLUListElement>(null)
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [sel, matches])
  return (
    <MenuPanel className="right-0">
      <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-line bg-panel px-3 py-1.5 text-[11px] text-dim">
        <span className="shrink-0 font-semibold text-muted">{t('composer.slash.title')}</span>
        <span className="ml-auto min-w-0 truncate">{t('composer.menu.keys')}</span>
      </div>
      {loading && !matches.length ? (
        <div className="px-3 py-2 text-[12px] text-dim">{t('composer.slash.loading')}</div>
      ) : !matches.length ? (
        <div className="px-3 py-2 text-[12px] text-dim">{t('composer.slash.empty')}</div>
      ) : (
        <ul ref={ref} id={id} role="listbox" aria-label={t('composer.slash.title')} className="py-1">
          {matches.map((m, i) => (
            <li
              key={m.cmd.name}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === sel}
              onMouseMove={() => i !== sel && onHover(i)}
              onClick={() => onPick(m)}
              className={`cursor-pointer scroll-mt-8 px-3 py-1.5 text-[12.5px] ${i === sel ? 'bg-panel-3' : ''}`}
            >
              <div className="flex min-w-0 items-baseline gap-1.5">
                <b className="min-w-0 truncate font-semibold">/{m.cmd.name}</b>
                {m.alias && <span className="shrink-0 text-[11.5px] text-dim">/{m.alias}</span>}
                {m.cmd.argumentHint && <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-dim">{m.cmd.argumentHint}</span>}
              </div>
              {m.cmd.description && <div className="line-clamp-2 text-[11.5px] leading-[1.4] text-muted">{m.cmd.description}</div>}
            </li>
          ))}
        </ul>
      )}
    </MenuPanel>
  )
}
