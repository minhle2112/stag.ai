import { useT } from '../../i18n'
import type { CodeSymbol } from '../preview/code'

export interface OutlineInfo {
  rel: string
  symbols: CodeSymbol[]
  /** Tổng số dòng của file. */
  lines: number
}

/** Cột cấu trúc của file (hàm, class, tiêu đề…) bên phải nội dung; khung hẹp thì phủ lên nội dung (`over`). */
export function Outline({ info, over, onPick, onClose }: { info: OutlineInfo; over: boolean; onPick: (line: number) => void; onClose: () => void }): React.JSX.Element {
  const t = useT()
  return (
    <aside
      data-outline
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !over) return
        e.stopPropagation()
        onClose()
      }}
      className={`w-[232px] overflow-y-auto border-l border-line bg-bg py-1 ${over ? 'absolute inset-y-0 right-0 z-10 max-w-[85%] shadow-pop' : 'shrink-0'}`}
    >
      <h4 className="flex min-h-[30px] items-center gap-1.5 px-3 pt-2.5 pb-1 text-[11px] font-semibold tracking-[0.07em] text-dim">
        {t('preview.code.outline', { count: info.symbols.length })}
        <span className="flex-1" />
        <span className="font-mono font-normal tracking-normal">{t('preview.code.lines', { count: info.lines })}</span>
      </h4>
      {info.symbols.map((s) => (
        <button
          key={`${s.line}:${s.name}`}
          type="button"
          onClick={() => onPick(s.line)}
          className="flex w-full items-center gap-2 py-1 pr-3 text-left font-mono text-[12px] whitespace-nowrap text-muted -outline-offset-2 hover:bg-panel-2 hover:text-fg"
          style={{ paddingLeft: 12 + s.depth * 10 }}
        >
          <span className="min-w-0 flex-1 truncate">{s.name}</span>
          <small className="text-[11px] text-dim">{s.line}</small>
        </button>
      ))}
    </aside>
  )
}
