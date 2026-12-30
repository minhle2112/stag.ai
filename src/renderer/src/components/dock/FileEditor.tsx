// Sửa file chữ bằng tay ngay trong tab Files: cùng trình soạn với Vault (tự lưu, Ctrl+S, Ctrl+F, báo khi agent sửa chồng).
import { useEffect, useRef, useState } from 'react'
import { Decoration, type DecorationSet, EditorView, lineNumbers, placeholder, ViewPlugin, type ViewUpdate } from '@codemirror/view'
import { Prec, RangeSetBuilder, type Extension } from '@codemirror/state'
import type { FileEdit } from '@shared/files'
import type { Workspace } from '@shared/types'
import { t as tNow, useT } from '../../i18n'
import { codeSpans, symbolsOf, type CodeSpan, type CodeSymbol } from '../preview/code'
import { Note } from '../preview/previewers'
import { previewKind } from '../preview/stacks'
import { markdownSource } from '../vault/NoteEditor'
import { SourceEditor, type EditorPlace, type EditorStatus } from '../vault/SourceEditor'

/** File dài hơn thì thôi tô màu: phải quét lại cả file mỗi lần gõ. */
const COLOR_MAX = 300_000

/** Tô màu code như khi xem (preview/code.ts), chỉ dựng phần đang nhìn thấy. */
function codeColor(rel: string): Extension {
  return ViewPlugin.fromClass(
    class {
      spans: CodeSpan[][] | null
      decorations: DecorationSet
      constructor(view: EditorView) {
        this.spans = this.scan(view)
        this.decorations = this.build(view)
      }
      update(u: ViewUpdate): void {
        if (u.docChanged) this.spans = this.scan(u.view)
        if (u.docChanged || u.viewportChanged) this.decorations = this.build(u.view)
      }
      scan(view: EditorView): CodeSpan[][] | null {
        return view.state.doc.length > COLOR_MAX ? null : codeSpans(view.state.doc.toString().split('\n'), rel)
      }
      build(view: EditorView): DecorationSet {
        const b = new RangeSetBuilder<Decoration>()
        if (this.spans)
          for (const { from, to } of view.visibleRanges)
            for (let line = view.state.doc.lineAt(from); ; line = view.state.doc.line(line.number + 1)) {
              for (const [a, z, cls] of this.spans[line.number - 1] ?? []) b.add(line.from + a, line.from + z, Decoration.mark({ class: cls }))
              if (line.to >= to || line.number === view.state.doc.lines) break
            }
        return b.finish()
      }
    },
    { decorations: (v) => v.decorations }
  )
}

/** Ngừng gõ chừng này thì tính lại cột cấu trúc. */
const OUTLINE_MS = 250

/** Báo cấu trúc file lúc mở và sau mỗi lần sửa. */
const outlineOf = (rel: string, report: (symbols: CodeSymbol[], lines: number) => void): Extension =>
  ViewPlugin.define((view) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const run = (): void => report(symbolsOf(view.state.doc.toString().split('\n'), rel), view.state.doc.lines)
    run()
    return {
      update(u) {
        if (!u.docChanged) return
        clearTimeout(timer)
        timer = setTimeout(run, OUTLINE_MS)
      },
      destroy: () => clearTimeout(timer)
    }
  })

/** Code: cỡ chữ, số dòng, lề như khi xem, để bấm Sửa chữ không nhảy chỗ. */
const codeLook = Prec.highest(
  EditorView.theme({
    '&': { fontSize: '12px', color: 'var(--color-fg)' },
    '.cm-scroller': { lineHeight: '20px' },
    '.cm-content': { padding: '8px 0 30vh' },
    '.cm-line': { padding: '0 16px 0 14px' },
    '.cm-gutters': { backgroundColor: 'var(--color-panel)', color: 'var(--color-dim)', border: 'none' },
    '.cm-lineNumbers .cm-gutterElement': { minWidth: '48px', padding: '0 14px 0 0' },
    '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--color-fg)' }
  })
)

interface Props {
  ws: Workspace
  rel: string
  version: string
  gone: boolean
  onStatus: (s: EditorStatus | null) => void
  place: EditorPlace | undefined
  onPlace: (p: EditorPlace) => void
  seek: { line: number; at: number } | undefined
  /** Đã nhảy tới `seek`. */
  onSeen: () => void
  onOutline: (symbols: CodeSymbol[], lines: number) => void
}

export function FileEditor({ ws, rel, version, gone, onStatus, place, onPlace, seek, onSeen, onOutline }: Props): React.JSX.Element | null {
  const t = useT()
  const outline = useRef(onOutline)
  outline.current = onOutline
  const [got, setGot] = useState<FileEdit | 'failed' | null>(null)
  useEffect(() => {
    let alive = true
    window.stag.files
      .read(ws.id, rel)
      .then((r) => alive && setGot(r))
      // Đang sửa mà một lần đọc lại lỗi: giữ trình soạn, lần đổi sau đọc tiếp.
      .catch(() => alive && setGot((g) => g ?? 'failed'))
    return () => {
      alive = false
    }
  }, [ws.id, rel, version, gone])

  // Mở được rồi thì giữ trình soạn: file bị xoá hay đổi thành thứ không đọc được lúc đang sửa là xung đột, không phải mất chữ.
  const [opened, setOpened] = useState(false)
  useEffect(() => {
    if (got !== 'failed' && got?.status === 'ok') setOpened(true)
  }, [got])
  const ready = opened || (got !== null && got !== 'failed' && got.status === 'ok')
  useEffect(() => {
    if (ready && seek) onSeen()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, seek?.at])
  // Không mở được để sửa: không có cấu trúc.
  const shut = got !== null && !ready
  useEffect(() => {
    if (shut) outline.current([], 0)
  }, [shut])
  if (got === null) return null
  const text = got !== 'failed' && got.status === 'ok' ? got.text : null
  if (text === null && !opened) return <Note>{got === 'failed' ? t('files.readFailed') : got.status === 'tooBig' ? t('files.tooBig') : got.status === 'missing' ? t('files.deleted') : t('files.notEditable')}</Note>
  return (
    <SourceEditor
      disk={text}
      write={(next, base) => window.stag.files.write(ws.id, rel, next, base)}
      extensions={() => [...(previewKind(rel) === 'markdown' ? markdownSource() : [lineNumbers(), codeColor(rel), codeLook]), outlineOf(rel, (s, n) => outline.current(s, n)), placeholder(tNow('files.emptyFile'))]}
      onStatus={onStatus}
      place={place}
      onPlace={onPlace}
      seek={seek}
    />
  )
}
