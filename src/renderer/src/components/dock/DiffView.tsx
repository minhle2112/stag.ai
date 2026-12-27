import { memo, useEffect, useMemo, useRef, useState } from 'react'
import type { ChangedFile, DiffLine, FileDiff } from '@shared/files'
import { useT } from '../../i18n'
import { pluginErr } from '../../store/plugins'
import { diffHtml, hunkLabel } from './changes'

/** Số dòng vẽ mỗi lần: diff rất dài (file sinh tự động) không làm khựng giao diện. */
const PAGE = 1500

/**
 * Diff của một file trong tab Thay đổi. Chỉ đọc khi phần này cuộn tới gần vùng nhìn thấy (mở tất cả vài trăm file cùng
 * lúc không gọi git vài trăm lần). `rev` đổi = nội dung file đổi, đọc lại và giữ bản đang hiện tới khi có bản mới.
 */
export function DiffView({ wsId, file, rev, onLoaded }: { wsId: string; file: ChangedFile; rev: number; onLoaded: (rel: string, mtime: string) => void }): React.JSX.Element {
  const t = useT()
  const ref = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  const [diff, setDiff] = useState<FileDiff | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { rel, from, status, add, del } = file

  useEffect(() => {
    const el = ref.current
    if (near || !el) return
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setNear(true), { root: el.closest('[data-changes]'), rootMargin: '300px' })
    io.observe(el)
    return () => io.disconnect()
  }, [near])

  useEffect(() => {
    if (!near) return
    let alive = true
    const run = async (): Promise<void> => {
      // Lấy giờ sửa TRƯỚC khi đọc diff: file đổi giữa chừng thì lần kiểm sau thấy khác và đọc lại.
      const stat = await window.stag.artifacts.stat(wsId, [rel]).catch(() => ({}) as Record<string, null>)
      const next = await window.stag.files.diff(wsId, { rel, status, ...(from ? { from } : {}) })
      if (!alive) return
      onLoaded(rel, stat[rel]?.mtime ?? '')
      setDiff(next)
      setError(null)
    }
    run().catch((e: unknown) => alive && setError(pluginErr(e)))
    return () => {
      alive = false
    }
  }, [near, wsId, rel, from, status, add, del, rev, onLoaded])

  let body: React.JSX.Element
  if (error) body = <Note text={error} bad />
  else if (!diff) body = <div className="flex h-16 items-center justify-center">{near && <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-line-2 border-t-accent" />}</div>
  else if (diff.status !== 'ok') body = <Note text={diff.status === 'binary' ? t('panel.diff.binary') : t('panel.diff.missing')} />
  else if (!diff.lines.length) body = <Note text={t('panel.diff.same')} />
  else
    body = (
      <>
        <DiffRows lines={diff.lines} rel={rel} />
        {diff.truncated && <Note text={t('panel.diff.truncated')} />}
      </>
    )
  return <div ref={ref}>{body}</div>
}

function Note({ text, bad }: { text: string; bad?: boolean }): React.JSX.Element {
  return <div className={`px-9 pt-1 pb-3 text-[12px] break-words ${bad ? 'text-danger' : 'text-dim'}`}>{text}</div>
}

const TINT = { '+': 'bg-work/10', '-': 'bg-danger/10', ' ': '', '@': '' }
const SIGN = { '+': 'text-work', '-': 'text-danger', ' ': '', '@': '' }

const DiffRows = memo(function DiffRows({ lines, rel }: { lines: DiffLine[]; rel: string }): React.JSX.Element {
  const t = useT()
  const [limit, setLimit] = useState(PAGE)
  const html = useMemo(() => diffHtml(lines, rel), [lines, rel])
  const width = useMemo(() => `${String(lines.reduce((m, l) => Math.max(m, l.a ?? 0, l.b ?? 0), 0)).length}ch`, [lines])

  return (
    <>
      <div className="overflow-x-auto pb-1">
        <div className="w-max min-w-full font-mono text-[12px] leading-[20px] [tab-size:4]">
          {lines.slice(0, limit).map((l, i) => {
            if (l.t === '@') {
              const label = hunkLabel(l.s)
              // Đoạn đầu tiên không có tên hàm thì không cần vạch ngăn.
              if (i === 0 && !label) return null
              return (
                <div key={i} className="my-1 min-h-5 bg-panel-2 text-dim">
                  <span className="sticky left-0 inline-block px-3 whitespace-pre select-none">{`⋯ ${label}`}</span>
                </div>
              )
            }
            return (
              <div key={i} data-ln={l.b ?? l.a} className={`flex ${TINT[l.t]}`}>
                {/* Cột số đứng yên khi cuộn ngang: nền đặc che chữ trôi qua, rồi phủ lại màu của dòng. */}
                <span className="sticky left-0 z-[1] flex shrink-0 bg-bg select-none">
                  <span className={`flex gap-2 pl-3 text-dim ${TINT[l.t]}`}>
                    <span className="text-right" style={{ width }}>
                      {l.a}
                    </span>
                    <span className="text-right" style={{ width }}>
                      {l.b}
                    </span>
                    <span className={`w-4 text-center ${SIGN[l.t]}`}>{l.t}</span>
                  </span>
                </span>
                {/* `html` do code.ts sinh ra: mọi đoạn chữ của file đã escape, chỉ có <span class> do ta thêm. */}
                <span className="min-h-5 pr-4 pl-1 whitespace-pre text-fg select-text" dangerouslySetInnerHTML={{ __html: html[i] }} />
              </div>
            )
          })}
        </div>
      </div>
      {lines.length > limit && (
        <button type="button" onClick={() => setLimit(limit + PAGE)} className="flex h-8 w-full items-center px-9 text-[12px] text-muted hover:bg-panel-2 hover:text-fg">
          {t('panel.diff.more')}
        </button>
      )}
    </>
  )
})
