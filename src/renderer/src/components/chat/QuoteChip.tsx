import type { ChatQuote } from '../../store/chatUi'
import { useT } from '../../i18n'
import { Icon } from '../Icon'

/** Chỗ của đoạn trích: icon file + tên file đậm vừa, thư mục mờ. */
export function QuoteRef({ text }: { text: string }): React.JSX.Element {
  const cut = Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\')) + 1
  return (
    <span data-tip={text} className="mb-0.5 flex max-w-full min-w-0 items-center gap-1 text-[11.5px] text-dim">
      <Icon name="file" size={11} className="shrink-0" />
      <span className="min-w-0 truncate">{text.slice(cut)}</span>
    </span>
  )
}

/** Đoạn trích đang chờ gửi, trong ô soạn tin / ô giao việc. */
export function QuoteChip({ quote, onRemove }: { quote: ChatQuote; onRemove: () => void }): React.JSX.Element {
  const t = useT()
  return (
    <div className="flex shrink-0 items-start gap-1.5 rounded-md border-l-2 border-accent/60 bg-panel-3 py-1 pr-1 pl-2 text-[12px]">
      {quote.picture && <img src={quote.picture.url} alt="" className="h-9 max-w-[72px] shrink-0 rounded-[4px] object-cover" />}
      <div className="min-w-0 flex-1">
        {quote.ref && <QuoteRef text={quote.ref} />}
        <span className={`${quote.note ? 'line-clamp-1' : 'line-clamp-2'} leading-[1.45] break-words whitespace-pre-line text-muted`}>{quote.text}</span>
        {quote.note && <span className="line-clamp-2 leading-[1.45] break-words whitespace-pre-line text-fg">{quote.note}</span>}
      </div>
      <button
        type="button"
        onClick={onRemove}
        data-tip={t('composer.quote.remove')}
        aria-label={t('composer.quote.remove')}
        className="grid h-4 w-4 shrink-0 place-items-center rounded-full text-muted hover:text-fg"
      >
        <Icon name="x" size={10} />
      </button>
    </div>
  )
}
