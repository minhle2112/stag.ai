import { useEffect, useRef, useState } from 'react'
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { HighlightStyle } from '@codemirror/language'
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search'
import { EditorState, type Extension } from '@codemirror/state'
import { drawSelection, EditorView, highlightActiveLine, keymap } from '@codemirror/view'
import { tags } from '@lezer/highlight'
import type { NoteWriteResult } from '@shared/types'
import { useT } from '../../i18n'
import { Button } from '../Modal'
import { syncAction } from './editSync'
import { textChanges } from '../../keepPlace'

/** Ngừng gõ chừng này thì tự lưu (Obsidian cũng tự lưu). */
const AUTOSAVE_MS = 800

export type SaveState = 'saved' | 'dirty' | 'saving' | 'error'

/** Trạng thái lưu báo lên thanh đầu (null = trình soạn đã đóng). */
export interface EditorStatus {
  state: SaveState
  error: string | null
  /** Đang chờ người dùng chọn bản nào khi file bị sửa chồng. */
  conflict: boolean
}

interface Props {
  /** Nội dung trên đĩa (đọc lại mỗi khi file đổi); null = file không còn. */
  disk: string | null
  /** Lưu; `base` = nội dung lúc bắt đầu sửa (file đã khác → 'conflict'), null = ghi đè. */
  write: (text: string, base: string | null) => Promise<NoteWriteResult>
  /** Phần riêng của loại file (ngôn ngữ, tô màu, gợi ý). Chỉ gọi một lần lúc dựng. */
  extensions: () => Extension[]
  onStatus?: (s: EditorStatus | null) => void
  /** Chỗ mở ra: dòng (từ 1, có phần lẻ) ở mép trên và con trỏ. Chỉ đọc một lần lúc dựng. */
  place?: EditorPlace
  onPlace?: (p: EditorPlace) => void
  /** Đưa con trỏ tới một dòng; `at` đổi mỗi lần yêu cầu. */
  seek?: { line: number; at: number }
}

export interface EditorPlace {
  /** 0 = đầu file. */
  line: number
  sel?: { anchor: number; head: number }
}

/** Màu cú pháp markdown theo bảng màu của app (bản "Xưởng": tiêu đề sáng + đậm, link teal, code xanh lá nhạt). */
export const noteHighlight = HighlightStyle.define([
  { tag: [tags.heading1, tags.heading2, tags.heading3, tags.heading4, tags.heading5, tags.heading6], color: 'var(--color-fg)', fontWeight: '600' },
  { tag: tags.strong, color: 'var(--color-fg)', fontWeight: '600' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: [tags.link, tags.url], color: 'var(--color-accent)' },
  { tag: tags.monospace, color: 'var(--color-code-str)' },
  { tag: [tags.processingInstruction, tags.meta, tags.contentSeparator, tags.quote], color: 'var(--color-dim)' },
  // Frontmatter YAML (Obsidian: Properties).
  { tag: [tags.propertyName, tags.definition(tags.propertyName)], color: 'var(--color-dim)' }
])

export const noteTheme = EditorView.theme(
  {
    '&': { height: '100%', backgroundColor: 'transparent', color: 'var(--color-muted)', fontSize: '13px' },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.7', overflow: 'auto' },
    '.cm-content': { padding: '24px 40px 40vh', caretColor: 'var(--color-accent)' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--color-accent)' },
    '.cm-activeLine': { backgroundColor: 'color-mix(in srgb, var(--color-fg) 3%, transparent)' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'color-mix(in srgb, var(--color-accent) 20%, transparent) !important' },
    '.cm-selectionMatch': { backgroundColor: 'color-mix(in srgb, var(--color-accent) 12%, transparent)' },
    // [[wikilink]] và frontmatter (decorations bên dưới).
    '.cm-wikilink': { color: 'var(--color-accent)' },
    '.cm-fm, .cm-fm span': { color: 'var(--color-dim)' },
    '.cm-panels': { backgroundColor: 'var(--color-bg0)', color: 'var(--color-muted)', borderColor: 'var(--color-line)' },
    '.cm-panel.cm-search': { fontFamily: 'var(--font-sans)', fontSize: '12px' },
    '.cm-panels input, .cm-panels button': { fontSize: '12px' },
    '.cm-textfield': {
      backgroundColor: 'var(--color-bg)',
      color: 'var(--color-fg)',
      border: '1px solid var(--color-line-2)',
      borderRadius: '4px',
      padding: '2px 6px',
      outline: 'none'
    },
    '.cm-textfield:focus': { borderColor: 'color-mix(in srgb, var(--color-accent) 42%, transparent)' },
    '.cm-button': {
      backgroundImage: 'none',
      backgroundColor: 'var(--color-panel-2)',
      color: 'var(--color-fg)',
      border: '1px solid var(--color-line-2)',
      borderRadius: '4px',
      padding: '1px 8px'
    },
    '.cm-button:hover': { backgroundColor: 'var(--color-panel-3)' },
    '.cm-tooltip': { backgroundColor: 'var(--color-panel)', border: '1px solid var(--color-line-2)', borderRadius: '6px', overflow: 'hidden' },
    '.cm-tooltip-autocomplete ul': { fontFamily: 'var(--font-sans)', fontSize: '12px' },
    '.cm-tooltip-autocomplete ul li': { padding: '2px 8px' },
    '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: 'var(--color-panel-3)', color: 'var(--color-fg)' },
    '.cm-completionDetail': { color: 'var(--color-dim)' },
    '.cm-completionMatchedText': { textDecoration: 'none', color: 'var(--color-accent)' },
    '.cm-placeholder': { color: 'var(--color-dim)' }
  },
  { dark: true }
)

/** Dòng đang ở mép trên khung (từ 1, có phần lẻ); 0 = đầu file. CodeMirror đo chiều cao sau khi phóng (`scaleY`), `scrollTop` thì chưa. */
function topLine(v: EditorView): number {
  const y = v.scrollDOM.scrollTop * v.scaleY - v.documentPadding.top
  if (v.scrollDOM.scrollTop <= 0) return 0
  if (y <= 0) return 1
  const b = v.lineBlockAtHeight(y)
  return v.state.doc.lineAt(b.from).number + Math.min(0.999, Math.max(0, (y - b.top) / b.height))
}

/** Đưa dòng `line` về mép trên. Dòng dài tự xuống hàng chỉ biết cao bao nhiêu sau khi đã vẽ, nên chỉnh phần lẻ ở lần đo sau. */
function scrollToLine(v: EditorView, line: number): void {
  const pos = v.state.doc.line(Math.min(Math.floor(line), v.state.doc.lines)).from
  v.dispatch({ effects: EditorView.scrollIntoView(pos, { y: 'start', yMargin: 0 }) })
  v.requestMeasure({
    read: () => {
      const b = v.lineBlockAt(pos)
      return (v.documentPadding.top + b.top + (line % 1) * b.height) / v.scaleY
    },
    write: (top) => {
      v.scrollDOM.scrollTop = top
    }
  })
}

/**
 * Trình soạn chữ (CodeMirror 6) cho note của Vault và file ở khung bên. Tự lưu sau khi ngừng gõ,
 * Ctrl+S lưu ngay, rời file thì lưu nốt. Ai đó sửa file cùng lúc → không ghi đè, hỏi người dùng (editSync.ts).
 * Trạng thái lưu báo lên qua `onStatus` (hiện ở thanh đầu); ở đây chỉ còn thanh xung đột / lỗi.
 */
export function SourceEditor({ disk, write, extensions, onStatus, place, onPlace, seek }: Props): React.JSX.Element {
  const t = useT()
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  /** Nội dung coi như đang có trên đĩa: lần đọc / lưu gần nhất. */
  const base = useRef(disk ?? '')
  /** Chữ đang được ghi (lần đọc lại tới trước khi ghi xong thì không phải sửa bên ngoài). */
  const inflight = useRef<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [state, setState] = useState<SaveState>('saved')
  const [error, setError] = useState<string | null>(null)
  /** Bản trên đĩa khi bị sửa chồng (null = file đã bị xoá); khác undefined = đang chờ người dùng chọn. */
  const [conflict, setConflict] = useState<{ disk: string | null } | undefined>(undefined)
  const conflictRef = useRef(conflict)
  conflictRef.current = conflict

  const onStatusRef = useRef(onStatus)
  onStatusRef.current = onStatus
  useEffect(() => {
    onStatusRef.current?.({ state, error, conflict: !!conflict })
  }, [state, error, conflict])
  useEffect(() => () => onStatusRef.current?.(null), [])

  const onPlaceRef = useRef(onPlace)
  onPlaceRef.current = onPlace

  const text = (): string => view.current?.state.doc.toString() ?? base.current

  async function save(force = false): Promise<void> {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    if (conflictRef.current && !force) return
    const now = text()
    if (now === base.current && !force) {
      setState('saved')
      return
    }
    setState('saving')
    inflight.current = now
    try {
      const r = await write(now, force ? (conflictRef.current?.disk ?? null) : base.current)
      if (r.status === 'conflict') {
        setConflict({ disk: r.disk })
        setState('dirty')
        return
      }
      base.current = now
      setConflict(undefined)
      setError(null)
      // Người dùng gõ tiếp trong lúc đang lưu → còn phải lưu nữa.
      if (text() !== now) schedule()
      else setState('saved')
    } catch (e) {
      setError(String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
      setState('error')
    } finally {
      inflight.current = null
    }
  }
  const saveRef = useRef(save)
  saveRef.current = save

  function schedule(): void {
    if (timer.current) clearTimeout(timer.current)
    setState('dirty')
    timer.current = setTimeout(() => void saveRef.current(), AUTOSAVE_MS)
  }
  const scheduleRef = useRef(schedule)
  scheduleRef.current = schedule

  function replaceDoc(next: string): void {
    const v = view.current
    if (!v) return
    // Chỉ thay những dòng khác nhau: con trỏ và chỗ đang xem đi theo chữ, không nhảy về đầu file.
    const changes = v.state.changes(textChanges(v.state.doc.toString(), next.replace(/\r\n?/g, '\n')))
    const place = v.scrollSnapshot().map(changes)
    v.dispatch({ changes, effects: place ?? [] })
  }

  // Tạo trình soạn một lần cho mỗi file (component được gắn key theo file).
  useEffect(() => {
    let line = place?.line ?? 0
    const doc = EditorState.create({ doc: disk ?? '' }).doc
    // Đến từ bản xem: đặt con trỏ ở dòng đầu đang thấy trọn, để phím mũi tên không kéo về đầu file.
    const caret = line >= 1 ? doc.line(Math.min(Math.ceil(line), doc.lines)).from : 0
    const sel = place?.sel ? { anchor: Math.min(place.sel.anchor, doc.length), head: Math.min(place.sel.head, doc.length) } : { anchor: caret, head: caret }
    const report = (view: EditorView): void => {
      const { anchor, head } = view.state.selection.main
      onPlaceRef.current?.({ line, sel: { anchor, head } })
    }
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc,
        selection: sel,
        extensions: [
          history(),
          drawSelection(),
          highlightActiveLine(),
          closeBrackets(),
          highlightSelectionMatches(),
          ...extensions(),
          noteTheme,
          keymap.of([
            { key: 'Mod-s', preventDefault: true, run: () => (void saveRef.current(), true) },
            indentWithTab,
            ...closeBracketsKeymap,
            // Tìm và thay là thanh của app (find/FindBar.tsx), Ctrl+G là "Đồ thị" của Vault.
            ...searchKeymap.filter((k) => !['Mod-f', 'Mod-g', 'F3', 'Escape'].includes(k.key ?? '')),
            ...historyKeymap,
            ...defaultKeymap
          ]),
          EditorView.updateListener.of((u) => {
            if (u.selectionSet || u.docChanged) report(u.view)
            if (u.docChanged && u.transactions.some((t) => t.isUserEvent('input') || t.isUserEvent('delete') || t.isUserEvent('undo') || t.isUserEvent('redo') || t.isUserEvent('move')))
              scheduleRef.current()
          })
        ]
      })
    })
    view.current = v
    if (line >= 1) scrollToLine(v, line)
    v.focus()
    const onScroll = (): void => {
      const now = topLine(v)
      // Trình soạn tự chỉnh vài điểm ảnh khi đo lại dòng: chưa phải người dùng cuộn.
      if (now > 0 && Math.abs(now - line) < 0.5) return
      line = now
      report(v)
    }
    v.scrollDOM.addEventListener('scroll', onScroll)
    return () => {
      v.scrollDOM.removeEventListener('scroll', onScroll)
      // Rời note / đổi chế độ: lưu nốt phần chưa lưu (trừ khi đang có xung đột chờ chọn).
      if (v.state.doc.toString() !== base.current && !conflictRef.current)
        void write(v.state.doc.toString(), base.current)
      if (timer.current) clearTimeout(timer.current)
      v.destroy()
      view.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Sau effect dựng trình soạn: nhảy được cả ngay khi vừa mở.
  useEffect(() => {
    const v = view.current
    if (!v || !seek) return
    const pos = v.state.doc.line(Math.max(1, Math.min(seek.line, v.state.doc.lines))).from
    v.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'center' }) })
    v.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ khi có yêu cầu mới
  }, [seek?.at])

  // File trên đĩa đổi (Obsidian, agent, hoặc chính lần lưu của mình).
  useEffect(() => {
    if (!view.current || (disk !== null && disk === inflight.current)) return
    switch (syncAction(disk, base.current, text())) {
      case 'same':
        return
      case 'adopt':
        base.current = disk!
        setConflict(undefined)
        setState('saved')
        return
      case 'reload':
        base.current = disk!
        replaceDoc(disk!)
        return
      case 'conflict':
        if (timer.current) clearTimeout(timer.current)
        setConflict({ disk })
    }
  }, [disk])

  return (
    <div className="flex h-full min-h-0 flex-col">
      {conflict && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-wait/40 bg-wait/10 px-4 py-2 text-[12px] text-wait">
          <span className="min-w-0 grow basis-[260px]">
            {conflict.disk === null
              ? t('vault.editor.deleted')
              : t('vault.editor.changed')}
          </span>
          {conflict.disk !== null && (
            <Button
              small
              onClick={() => {
                base.current = conflict.disk!
                replaceDoc(conflict.disk!)
                setConflict(undefined)
                setState('saved')
              }}
            >
              {t('vault.editor.takeDisk')}
            </Button>
          )}
          <Button small onClick={() => void save(true)}>
            {conflict.disk === null ? t('vault.editor.rewrite') : t('vault.editor.keepMine')}
          </Button>
        </div>
      )}
      {state === 'error' && (
        <div className="flex shrink-0 items-center gap-2 border-b border-danger/40 bg-danger/10 px-4 py-2 text-[12px] text-danger-text">
          <span className="min-w-0 flex-1 break-words">{error ? t('vault.editor.saveFailedWith', { error }) : t('vault.editor.saveFailed')}</span>
          <Button small onClick={() => void save()}>
            {t('vault.editor.retry')}
          </Button>
        </div>
      )}
      <div ref={host} className="min-h-0 flex-1 select-text" />
    </div>
  )
}

/** Trạng thái lưu trên thanh đầu. */
export function SaveBadge({ status }: { status: EditorStatus }): React.JSX.Element {
  const t = useT()
  const { state, conflict } = status
  const [label, tone, dot] = conflict
    ? [t('vault.save.conflict'), 'text-wait', 'bg-wait']
    : state === 'error'
      ? [t('vault.save.error'), 'text-danger', 'bg-danger']
      : state === 'saved'
        ? [t('vault.save.saved'), 'text-dim', '']
        : [state === 'saving' ? t('vault.save.saving') : t('vault.save.dirty'), 'text-fg', 'bg-fg']
  return (
    <span data-tip={t('vault.save.tip')} className={`inline-flex shrink-0 items-center gap-1.5 text-[12px] ${tone}`}>
      {dot && <span className={`h-[7px] w-[7px] rounded-full ${dot}`} />}
      {label}
    </span>
  )
}
