// Thanh tìm trong file (Ctrl+F), kiểu Claude Desktop. Đặt ngay trong khung chứa nội dung (thẻ cha): nó tự tìm chữ ở đó, dù là
// bản hiển thị, mã nguồn hay trình soạn, và tìm lại khi nội dung đổi.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { EditorView } from '@codemirror/view'
import { useT } from '../../i18n'
import { IconButton } from '../shell/IconButton'
import { finderIn, type Finder } from './finder'
import { findAll, findRegex, MAX_MATCHES, nextIndex, replacements, type FindOpts, type Match } from './findText'

/** Yêu cầu mở: `n` đổi mỗi lần bấm phím, để đang mở rồi thì con trỏ quay lại ô nhập. */
export interface FindAsk {
  n: number
  replace: boolean
}

interface Memo extends FindOpts {
  q: string
  rep: string
}
/** Chữ và lựa chọn tìm của từng khung, tới khi tắt app. */
const memos = new Map<string, Memo>()
const NEW: Memo = { q: '', rep: '', matchCase: false, word: false, regex: false }

/** File sang tab khác (ghép, tách tab chia đôi): mang theo chữ đang tìm. */
export function moveFind(from: string, to: string): void {
  const m = memos.get(from)
  memos.delete(from)
  if (m) memos.set(to, m)
  else memos.delete(to)
}

const TOGGLES = [
  ['matchCase', 'Aa', ''],
  ['word', 'ab', 'underline underline-offset-2'],
  ['regex', '.*', '']
] as const

export function FindBar({
  id,
  name,
  ask,
  onClose,
  blocked
}: {
  id: string
  /** Tên file, hiện trong ô nhập. */
  name: string
  ask: FindAsk
  onClose: () => void
  /** Bản đang xem không tìm được (HTML, bảng tính…): hiện dòng này thay cho ô nhập. */
  blocked?: React.ReactNode
}): React.JSX.Element {
  const t = useT()
  const bar = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [memo, setMemo] = useState<Memo>(() => memos.get(id) ?? NEW)
  const [more, setMore] = useState(ask.replace)
  const [editor, setEditor] = useState(false)
  const [found, setFound] = useState<{ n: number; at: number } | 'bad' | null>(null)
  const [done, setDone] = useState<number | null>(null)

  const now = useRef(memo)
  now.current = memo
  const s = useRef<{ finder: Finder | null; matches: Match[]; at: number; anchor: number | null; fresh: boolean }>({ finder: null, matches: [], at: -1, anchor: null, fresh: true })

  const set = (part: Partial<Memo>): void => {
    const next = { ...now.current, ...part }
    memos.set(id, next)
    now.current = next
    setMemo(next)
  }

  /** `type`: người dùng vừa đổi chữ tìm, đi tới kết quả. Không thì chỉ tô lại, khung đứng yên. */
  const run = useCallback((why: 'type' | 'content'): void => {
    const host = bar.current?.parentElement
    if (!host) return
    const st = s.current
    const old = st.finder
    if (why === 'content' || !old || old.view) {
      const next = finderIn(host)
      // Vị trí chữ của bản kia không còn nghĩa: lấy kết quả gần chỗ đang xem.
      if (old && old.root !== next?.root) {
        old.clear()
        st.anchor = null
      }
      st.finder = next
    }
    const { finder } = st
    setEditor(!!finder?.view)
    const { q, ...o } = now.current
    const re = q ? findRegex(q, o) : null
    st.matches = finder && re ? findAll(finder.text, re) : []
    const from = finder && st.matches.length ? (st.anchor ??= finder.top()) : 0
    st.at = nextIndex(st.matches, from)
    st.fresh = why === 'content'
    finder?.paint(st.matches, st.at)
    if (why === 'type' && st.at >= 0) finder!.reveal(st.matches[st.at])
    setFound(!q || !finder ? null : re ? { n: st.matches.length, at: st.at } : 'bad')
  }, [])

  const go = useCallback(
    (dir: 1 | -1): void => {
      const st = s.current
      if (st.finder?.view && st.finder.view.state.doc.length !== st.finder.text.length) run('content')
      const n = st.matches.length
      if (!n || !st.finder) return
      // Kết quả đang đánh dấu nằm ngoài khung (vừa mở thanh, vừa đổi cách xem): tới nó trước đã.
      if (!st.fresh || st.finder.seen(st.matches[st.at])) st.at = (st.at + dir + n) % n
      st.fresh = false
      st.anchor = st.matches[st.at].from
      st.finder.paint(st.matches, st.at)
      st.finder.reveal(st.matches[st.at])
      setFound({ n, at: st.at })
      setDone(null)
    },
    [run]
  )

  const replace = (all: boolean): void => {
    run('content')
    const st = s.current
    const { q, rep, ...o } = now.current
    const view = st.finder?.view
    const re = q ? findRegex(q, o) : null
    if (!view || !re || st.at < 0) return
    const list = replacements(st.finder!.text, re, rep, o.regex, all ? undefined : st.matches[st.at].from)
    if (!list.length) return
    view.dispatch({ changes: list, userEvent: 'input.replace' })
    if (all) {
      run('content')
      setDone(list.length)
      // Ctrl+Z hoàn tác được ngay.
      view.focus()
      return
    }
    st.anchor = list[0].from + list[0].insert.length
    run('type')
  }

  // Mở bằng phím: lấy chữ đang bôi đen (một dòng) làm chữ tìm.
  useLayoutEffect(() => {
    const host = bar.current?.parentElement
    if (ask.replace) setMore(true)
    if (host && !now.current.regex) {
      const view = finderIn(host)?.view
      const sel = window.getSelection()
      const picked = view
        ? view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to)
        : sel?.anchorNode && host.querySelector('[data-find]')?.contains(sel.anchorNode)
          ? sel.toString()
          : ''
      if (picked.trim() && picked.length <= 200 && !picked.includes('\n')) {
        if (view) s.current.anchor = view.state.selection.main.from
        set({ q: picked })
      }
    }
    input.current?.focus({ preventScroll: true })
    input.current?.select()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask.n])

  const typed = useRef(false)
  useEffect(() => {
    run(typed.current ? 'type' : 'content')
    typed.current = true
    setDone(null)
  }, [run, memo.q, memo.matchCase, memo.word, memo.regex])

  // Nội dung đổi: file vừa đọc xong, đổi cách xem, agent sửa, hay người dùng gõ trong trình soạn.
  useEffect(() => {
    const host = bar.current!.parentElement!
    let timer: ReturnType<typeof setTimeout> | undefined
    const mo = new MutationObserver((list) => {
      if (list.every((m) => bar.current?.contains(m.target))) return
      clearTimeout(timer)
      timer = setTimeout(() => {
        const f = s.current.finder
        const cm = host.querySelector<HTMLElement>('.cm-editor')
        // Cuộn trình soạn cũng dựng lại dòng: chữ không đổi thì thôi.
        if (f?.view && cm && EditorView.findFromDOM(cm) === f.view && f.view.state.doc.toString() === f.text) return
        run('content')
      }, 60)
    })
    mo.observe(host, { childList: true, characterData: true, subtree: true })
    const st = s.current
    return () => {
      mo.disconnect()
      clearTimeout(timer)
      st.finder?.clear()
      st.finder = null
    }
  }, [run])

  const close = (): void => {
    const f = s.current.finder
    onClose()
    f?.focus()
  }
  const keys = useRef({ go, close })
  keys.current = { go, close }
  useEffect(() => {
    const host = bar.current!.parentElement!
    const onKey = (e: KeyboardEvent): void => {
      if (e.isComposing || e.ctrlKey || e.altKey || e.metaKey) return
      // Bảng gợi ý của trình soạn đang mở: Esc là để đóng nó.
      if (e.key === 'Escape' && !host.querySelector('.cm-tooltip-autocomplete')) keys.current.close()
      else if (e.key === 'F3') keys.current.go(e.shiftKey ? -1 : 1)
      else return
      e.preventDefault()
      e.stopPropagation()
    }
    // Bắt trước trình soạn: nó dùng Esc để bỏ chọn, mà kết quả vừa tìm thì đang được chọn.
    host.addEventListener('keydown', onKey, true)
    return () => host.removeEventListener('keydown', onKey, true)
  }, [])

  const none = found === 'bad' || (!!found && !found.n)
  const box = 'flex h-7 min-w-0 flex-1 items-center rounded-lg bg-panel-3 pl-2.5'
  const field = 'min-w-0 flex-1 bg-transparent text-[13px] text-fg outline-none placeholder:text-dim'
  const total = found && found !== 'bad' ? (found.n >= MAX_MATCHES ? `${MAX_MATCHES}+` : String(found.n)) : ''
  return (
    <div ref={bar} role="search" data-find-bar className="@container shrink-0 border-b border-line bg-panel-2 px-2 py-1.5">
      <div className="flex items-center gap-1">
        {blocked ? (
          <div className="flex h-7 min-w-0 flex-1 items-center gap-2 px-1 text-[12.5px] text-muted">{blocked}</div>
        ) : (
          <>
            {editor && <IconButton icon={more ? 'cd' : 'cr'} size="s" tip={t('files.find.replaceRow')} on={more} onClick={() => setMore(!more)} />}
            <div className={`${box} pr-1`}>
              <input
                ref={input}
                value={memo.q}
                onChange={(e) => set({ q: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
                  e.preventDefault()
                  go(e.shiftKey ? -1 : 1)
                }}
                placeholder={t('files.find.placeholder', { name })}
                aria-label={t('files.find.placeholder', { name })}
                spellCheck={false}
                className={field}
              />
              <span aria-live="polite" data-tip={found === 'bad' ? t('files.find.bad') : undefined} className={`shrink-0 px-1.5 text-[12px] tabular-nums ${none ? 'text-danger-text' : 'text-dim'}`}>
                {found === 'bad' ? '!' : found ? (found.n ? `${found.at + 1}/${total}` : '0') : ''}
              </span>
              <div className="flex shrink-0 gap-0.5">
                {TOGGLES.map(([k, label, cls]) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={memo[k]}
                    aria-label={t(`files.find.${k}`)}
                    data-tip={t(`files.find.${k}`)}
                    onClick={() => {
                      set({ [k]: !memo[k] })
                      input.current?.focus()
                    }}
                    className={`grid h-5 w-[22px] place-items-center rounded-[5px] text-[11.5px] leading-none ${cls} ${memo[k] ? 'bg-accent/20 text-accent-text' : 'text-muted hover:bg-line-2 hover:text-fg'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {/* Khung hẹp: nhường chỗ cho ô nhập, đã có Enter / Shift+Enter. */}
            <IconButton icon="al" size="s" tip={`${t('files.find.prev')} · Shift+Enter`} disabled={!total || none} onClick={() => go(-1)} className="hidden! rotate-90 @[290px]:inline-grid!" />
            <IconButton icon="ar" size="s" tip={`${t('files.find.next')} · Enter`} disabled={!total || none} onClick={() => go(1)} className="hidden! rotate-90 @[290px]:inline-grid!" />
          </>
        )}
        <IconButton icon="x" size="s" tip={`${t('files.find.close')} · Esc`} onClick={close} />
      </div>
      {editor && more && !blocked && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1 pl-7">
          {/* Khung hẹp: hai nút xuống hàng dưới, ô nhập giữ đủ chỗ. */}
          <div className={`${box} basis-full pr-2 @[340px]:basis-0`}>
            <input
              value={memo.rep}
              onChange={(e) => set({ rep: e.target.value })}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
                e.preventDefault()
                replace(false)
              }}
              placeholder={t('files.find.with')}
              aria-label={t('files.find.with')}
              spellCheck={false}
              className={field}
            />
            {done !== null && <span className="shrink-0 pl-1.5 text-[12px] text-muted">{t('files.find.done', { count: done })}</span>}
          </div>
          {([false, true] as const).map((all) => (
            <button
              key={String(all)}
              type="button"
              disabled={!total || none}
              onClick={() => replace(all)}
              className="h-7 shrink-0 rounded-lg px-2 text-[12.5px] whitespace-nowrap text-fg enabled:hover:bg-panel-3 disabled:opacity-40"
            >
              {all ? (total && !none ? t('files.find.allN', { n: total }) : t('files.find.all')) : t('files.find.one')}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
