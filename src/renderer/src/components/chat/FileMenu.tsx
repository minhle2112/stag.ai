import { useEffect, useRef } from 'react'
import type { ComputerWindow } from '@shared/computer'
import type { IndexedFile } from '../dock/fileSearch'
import { PickerOffNote, WindowList } from '../computer/WindowPicker'
import { Icon } from '../Icon'
import { useT } from '../../i18n'
import { MenuPanel } from './MenuPanel'

/**
 * Bảng `@`: file của thư mục làm việc, rồi cửa sổ Windows đang mở (computer use). Một danh sách chung cho phím ↑↓:
 * `sel` đếm qua file trước, cửa sổ sau.
 */
export function FileMenu({
  id,
  wsId,
  agentId,
  files,
  filesLoading,
  windows,
  windowsLoading,
  sel,
  onHover,
  onPickFile,
  onPickWindow
}: {
  /** Tiền tố id: danh sách file `<id>-f`, cửa sổ `<id>-w`, dòng thứ i `<id>-<i>`. */
  id: string
  wsId: string
  agentId: string
  files: IndexedFile[]
  filesLoading: boolean
  windows: ComputerWindow[]
  windowsLoading: boolean
  sel: number
  onHover: (i: number) => void
  onPickFile: (f: IndexedFile) => void
  onPickWindow: (w: ComputerWindow) => void
}): React.JSX.Element {
  const t = useT()
  const ref = useRef<HTMLUListElement>(null)
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [sel, files])
  const showWindows = windowsLoading || windows.length > 0
  const nothing = !filesLoading && !files.length && !showWindows
  return (
    <MenuPanel className="right-0">
      <div className="flex items-center gap-2 px-3 py-1.5 text-[11px] text-dim">
        <span className="shrink-0 font-semibold text-muted">{nothing ? t('composer.at.title') : t('composer.at.files')}</span>
        <span className="ml-auto min-w-0 truncate">{t('composer.menu.keys')}</span>
      </div>
      {nothing && <div className="px-3 pb-2 text-[12px] text-dim">{t('composer.at.empty')}</div>}
      {filesLoading && !files.length && <div className="px-3 pb-2 text-[12px] text-dim">{t('composer.at.loading')}</div>}
      {!filesLoading && !files.length && !nothing && <div className="px-3 pb-2 text-[12px] text-dim">{t('composer.at.noFile')}</div>}
      {files.length > 0 && (
        <ul ref={ref} id={`${id}-f`} role="listbox" aria-label={t('composer.at.files')} className="pb-1">
          {files.map((f, i) => (
            <li
              key={f.rel}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === sel}
              onMouseMove={() => i !== sel && onHover(i)}
              onClick={() => onPickFile(f)}
              className={`flex cursor-pointer items-center gap-2 px-3 py-1 text-[12.5px] ${i === sel ? 'bg-panel-3' : ''}`}
            >
              <Icon name="file" size="s" className="text-dim" />
              <span className="max-w-[70%] shrink-0 truncate">{f.shown.slice(f.name)}</span>
              <span className="min-w-0 flex-1 truncate text-[11.5px] text-dim">{f.shown.slice(0, Math.max(0, f.name - 1))}</span>
            </li>
          ))}
        </ul>
      )}
      {showWindows && (
        <div className="border-t border-line">
          <div className="px-3 pt-1.5 text-[11px] font-semibold text-muted">{t('computer.picker.title')}</div>
          <PickerOffNote wsId={wsId} agentId={agentId} />
          {/* Cả bảng cuộn chung: bỏ khung cuộn riêng của danh sách cửa sổ. */}
          <div className="[&>ul]:max-h-none [&>ul]:overflow-visible">
            <WindowList id={id} firstOption={files.length} items={windows} loading={windowsLoading} sel={sel - files.length} onHover={(i) => onHover(files.length + i)} onPick={onPickWindow} />
          </div>
        </div>
      )}
    </MenuPanel>
  )
}
