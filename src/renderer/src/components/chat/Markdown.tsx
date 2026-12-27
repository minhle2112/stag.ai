import { memo, useContext, useMemo } from 'react'
import { CHAT_PROSE, renderChatMarkdown } from './chatMarkdown'
import { t, useLocale } from '../../i18n'
import { openPath, PathScope } from '../../pathLinks'

const OPENABLE = /^(https?|mailto):/i

type Scope = { wsId: string; agentId: string } | null

/** Mở link quanh `target`: đường dẫn file ở tab Files, http(s) / mailto ở trình duyệt hệ thống. */
function openLink(e: React.SyntheticEvent, target: HTMLElement, scope: Scope): void {
  const a = target.closest<HTMLElement>('a[data-href],a[data-path]')
  const path = a?.getAttribute('data-path')
  if (path) {
    e.preventDefault()
    // File không có thật: không làm gì.
    if (scope) void openPath(scope.wsId, scope.agentId, path)
    return
  }
  const href = a?.getAttribute('data-href')
  // Main chặn mọi điều hướng và mở http(s) / mailto bằng trình duyệt hệ thống (setWindowOpenHandler).
  if (href && OPENABLE.test(href)) {
    e.preventDefault()
    window.open(href)
  }
}

/** Ủy quyền sự kiện cho HTML do chatMarkdown.ts sinh ra: nút Sao chép của khối code, link và đường dẫn file. */
function onClick(e: React.MouseEvent<HTMLDivElement>, scope: Scope): void {
  const target = e.target as HTMLElement
  const copy = target.closest<HTMLElement>('[data-copy]')
  if (copy) {
    const code = copy.closest('.cc-code')?.querySelector('pre')?.textContent ?? ''
    void navigator.clipboard.writeText(code)
    const label = copy.querySelector<HTMLElement>('[data-copy-label]')
    if (label) {
      label.textContent = t('common.copied')
      setTimeout(() => {
        label.textContent = t('chat.copy')
      }, 1200)
    }
    return
  }
  // Kéo để bôi đen đường dẫn (rồi chép) không phải là bấm.
  if (target.closest('[data-path]') && window.getSelection()?.toString()) return
  openLink(e, target, scope)
}

/** Chữ markdown của assistant. `caret` = đang stream (con trỏ nhấp nháy cuối chữ). `breaks` = giữ xuống dòng đơn. */
export const Markdown = memo(function Markdown({ text, caret, breaks }: { text: string; caret?: boolean; breaks?: boolean }): React.JSX.Element {
  // Nút Sao chép trong HTML theo ngôn ngữ giao diện: đổi ngôn ngữ thì dựng lại.
  const locale = useLocale()
  const scope = useContext(PathScope)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const html = useMemo(() => renderChatMarkdown(text, { caret, breaks }), [text, caret, breaks, locale])
  // `html` do chatMarkdown.ts sinh: html:false nên chữ thô trong tin đã bị escape, chỉ có thẻ do ta thêm.
  return (
    <div
      className={CHAT_PROSE}
      onClick={(e) => onClick(e, scope)}
      onKeyDown={(e) => e.key === 'Enter' && openLink(e, e.target as HTMLElement, scope)}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
})
