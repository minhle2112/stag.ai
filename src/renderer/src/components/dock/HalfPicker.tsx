import { useEffect, useRef } from 'react'
import type { Workspace } from '@shared/types'
import { useT } from '../../i18n'
import { openTabs, useDock } from '../../store/dock'
import { Icon } from '../Icon'
import { fillHalf, wantsPick } from './splitView'

/**
 * Nửa còn trống của tab chia đôi, như Chrome: các file đang mở ở tab khác của cửa sổ này, bấm là tab đó dời vào đây. `onTree` = cây
 * file đang ẩn, bấm để mở.
 */
export function HalfPicker({ ws, tabKey, onTree, onDone }: { ws: Workspace; tabKey: string; onTree: (() => void) | null; onDone: () => void }): React.JSX.Element {
  const t = useT()
  useDock((s) => s.byWs[ws.id])
  const tabs = openTabs(ws.id, tabKey)
  const list = useRef<HTMLDivElement>(null)
  // Vừa bấm "Split view": con trỏ vào dòng đầu, Enter là chọn. Quay lại tab thì không giành con trỏ.
  useEffect(() => {
    if (wantsPick(ws.id, tabKey)) list.current?.querySelector('button')?.focus()
  }, [ws.id, tabKey])

  const hint = t(tabs.length ? 'files.pickOther' : 'files.pickHalf')
  const tree = onTree ? (
    <button type="button" onClick={onTree} className="rounded-md px-2 py-1 text-accent-text hover:underline">
      {hint}
    </button>
  ) : (
    <span>{hint}</span>
  )
  if (!tabs.length)
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2.5 p-6 text-center text-[13px] text-dim">
        <Icon name="folder" size={22} />
        {tree}
      </div>
    )
  return (
    <div className="flex h-full flex-col items-center gap-3 overflow-y-auto px-4 py-[clamp(12px,8%,72px)] text-[13px] text-dim">
      <div
        ref={list}
        role="group"
        aria-label={t('files.openTabs')}
        onKeyDown={(e) => {
          const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
          if (!step) return
          e.preventDefault()
          const all = [...e.currentTarget.querySelectorAll('button')]
          all[(all.indexOf(document.activeElement as HTMLButtonElement) + step + all.length) % all.length].focus()
        }}
        className="flex w-full max-w-[400px] shrink-0 flex-col gap-0.5 rounded-2xl border border-line-2 bg-pop p-1.5"
      >
        {tabs.map(({ key, rel }) => {
          const cut = rel.lastIndexOf('/')
          return (
            <button
              key={key}
              type="button"
              data-tip={rel}
              onClick={() => {
                fillHalf(ws.id, tabKey, key)
                onDone()
              }}
              className="flex w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left outline-none! hover:bg-panel-3 focus:bg-panel-3"
            >
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-panel-2 text-muted">
                <Icon name="file" size="l" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-fg">{rel.slice(cut + 1)}</span>
                <span className="block truncate text-[12px] text-dim">{[ws.name, ...rel.split('/').slice(0, -1)].join(' / ')}</span>
              </span>
            </button>
          )
        })}
      </div>
      {tree}
    </div>
  )
}
