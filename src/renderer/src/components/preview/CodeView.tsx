import { useEffect, useMemo, useRef, useState } from 'react'
import { highlightLines, splitLines } from './code'

/** Chiều cao một dòng (px). Cố định để cuộn tới một dòng chỉ cần phép nhân, không cần một phần tử cho mỗi dòng. */
export const LINE_H = 20
/** Đệm trên của khung code (py-2). */
export const PAD_Y = 8

/**
 * Code / văn bản thường: số dòng, tô màu nhẹ.
 * `goto`: cuộn tới và nháy một dòng; `at` đổi mỗi lần yêu cầu để cùng một dòng vẫn cuộn lại.
 */
export function CodeView({ text, rel, goto }: { text: string; rel: string; goto?: { line: number; at: number } }): React.JSX.Element {
  const lines = useMemo(() => splitLines(text), [text])
  const html = useMemo(() => highlightLines(lines, rel).join('\n'), [lines, rel])
  const gutter = useMemo(() => lines.map((_, i) => i + 1).join('\n'), [lines])
  const scroller = useRef<HTMLDivElement>(null)
  const [flash, setFlash] = useState<number | null>(null)

  useEffect(() => {
    if (flash == null) return
    const t = setTimeout(() => setFlash(null), 1400)
    return () => clearTimeout(t)
  }, [flash])

  const goTo = (line: number): void => {
    const el = scroller.current
    if (el) el.scrollTop = Math.max(0, PAD_Y + (line - 1) * LINE_H - el.clientHeight / 2 + LINE_H / 2)
    setFlash(line)
  }

  useEffect(() => {
    if (goto) goTo(Math.max(1, Math.min(goto.line, lines.length)))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ khi có yêu cầu mới, không phải khi file đổi
  }, [goto?.at])

  return (
    <div className="flex h-full min-h-0">
      <div ref={scroller} tabIndex={-1} data-scroller className="min-w-0 flex-1 overflow-auto outline-none">
        <div className="relative flex min-w-max font-mono text-[12px] leading-[20px]">
          <pre className="sticky left-0 z-[1] w-12 shrink-0 bg-panel py-2 pr-3.5 text-right text-dim select-none">{gutter}</pre>
          {/* `html` do code.ts sinh ra: mọi đoạn chữ của file đã escape, chỉ có <span class> do ta thêm. */}
          <pre data-lines data-find className="py-2 pr-4 pl-3.5 whitespace-pre select-text text-fg" dangerouslySetInnerHTML={{ __html: html }} />
          {flash != null && (
            <div
              className="pointer-events-none absolute inset-x-0 z-[2] border-l-2 border-accent bg-accent/10"
              style={{ top: PAD_Y + (flash - 1) * LINE_H, height: LINE_H }}
            />
          )}
        </div>
      </div>
    </div>
  )
}
