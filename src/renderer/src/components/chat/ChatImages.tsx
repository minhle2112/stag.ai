import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ChatImage } from '@shared/chat'
import { useUi } from '../../store/ui'
import { Icon } from '../Icon'
import { useT } from '../../i18n'

export const imageUrl = (im: ChatImage): string => `data:${im.mediaType};base64,${im.data}`

/**
 * Ảnh thu nhỏ trong hội thoại, bấm để xem lớn. `more` = số ảnh có trong tin mà không còn dữ liệu (ảnh cũ bị main bỏ bớt).
 */
export function ChatImages({ images, more = 0, small = false }: { images: readonly ChatImage[]; more?: number; small?: boolean }): React.JSX.Element | null {
  const t = useT()
  const [at, setAt] = useState<number | null>(null)
  const urls = useMemo(() => images.map(imageUrl), [images])
  if (!urls.length && more <= 0) return null
  // Một ảnh trong tin người dùng: cho to để đọc được ngay; nhiều ảnh / ảnh của tool thì hàng ô nhỏ.
  const box = small ? 'h-16 max-w-[140px]' : urls.length === 1 ? 'max-h-[180px] max-w-full' : 'h-20 max-w-[160px]'
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {urls.map((u, i) => (
        <button
          key={i}
          type="button"
          onClick={() => setAt(i)}
          data-tip={t('chatView.image.open')}
          aria-label={t('chatView.image.open')}
          className="max-w-full cursor-zoom-in overflow-hidden rounded-md border border-line-2 bg-bg0 hover:border-line-3"
        >
          <img src={u} alt={t('chat.image.alt')} decoding="async" draggable={false} className={`block w-auto object-contain ${box}`} />
        </button>
      ))}
      {more > 0 && (
        <span className="inline-flex items-center gap-1 rounded bg-panel-2 px-1.5 py-0.5 text-[11px] text-muted">
          <Icon name="img" size={12} />
          {t('chat.images', { count: more })}
        </span>
      )}
      {at !== null && urls[at] && <ImageViewer urls={urls} index={at} onIndex={setAt} onClose={() => setAt(null)} />}
    </div>
  )
}

/** Xem ảnh lớn phủ cả cửa sổ: Esc / bấm để đóng, ← → sang ảnh khác. */
export function ImageViewer({ urls, index, onIndex, onClose }: { urls: readonly string[]; index: number; onIndex: (i: number) => void; onClose: () => void }): React.JSX.Element {
  const t = useT()
  const box = useRef<HTMLDivElement>(null)

  // Tính là hộp thoại: trang web (view gốc) ẩn đi, phím tắt toàn app nhường.
  useEffect(() => {
    const ui = useUi.getState()
    const before = document.activeElement as HTMLElement | null
    ui.modalOpened()
    // Lấy con trỏ khỏi ô soạn tin: Enter lúc đang xem ảnh không được gửi tin / cho phép tool.
    box.current?.focus({ preventScroll: true })
    return () => {
      ui.modalClosed()
      before?.focus?.({ preventScroll: true })
    }
  }, [])

  const live = useRef({ index, onIndex, onClose })
  live.current = { index, onIndex, onClose }
  useEffect(() => {
    // Pha capture: Esc chỉ đóng ảnh, không tới ô soạn tin (ở đó Esc là dừng lượt).
    const onKey = (e: KeyboardEvent): void => {
      const s = live.current
      const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
      if (e.key === 'Escape') s.onClose()
      else if (step && urls.length > 1) s.onIndex((s.index + step + urls.length) % urls.length)
      else return
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [urls.length])

  const go = (step: number) => (e: React.MouseEvent) => {
    e.stopPropagation()
    onIndex((index + step + urls.length) % urls.length)
  }
  const nav = 'absolute top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full border border-line-2 bg-panel text-muted hover:bg-panel-3 hover:text-fg'

  return createPortal(
    <div
      ref={box}
      role="dialog"
      aria-modal="true"
      aria-label={t('chatView.image.viewer')}
      tabIndex={-1}
      onClick={(e) => {
        e.stopPropagation()
        onClose()
      }}
      className="no-drag fixed inset-0 z-50 flex cursor-zoom-out items-center justify-center bg-scrim p-6 outline-none!"
    >
      <img src={urls[index]} alt={t('chat.image.alt')} className="max-h-full max-w-full rounded-md bg-bg0 object-contain shadow-modal" />
      {urls.length > 1 && (
        <>
          <button type="button" onClick={go(-1)} aria-label={t('chatView.image.prev')} data-tip={t('chatView.image.prev')} className={`${nav} left-4`}>
            <Icon name="al" />
          </button>
          <button type="button" onClick={go(1)} aria-label={t('chatView.image.next')} data-tip={t('chatView.image.next')} className={`${nav} right-4`}>
            <Icon name="ar" />
          </button>
          <span className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full border border-line-2 bg-panel px-2.5 py-0.5 font-mono text-[12px] text-muted">
            {index + 1} / {urls.length}
          </span>
        </>
      )}
      <button
        type="button"
        onClick={onClose}
        aria-label={t('common.close')}
        className="absolute top-4 right-4 grid h-8 w-8 place-items-center rounded-full border border-line-2 bg-panel text-muted hover:bg-panel-3 hover:text-fg"
      >
        <Icon name="x" />
      </button>
    </div>,
    document.body
  )
}
