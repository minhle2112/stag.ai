import { useRef } from 'react'
import { autocompletion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete'
import { markdown } from '@codemirror/lang-markdown'
import { yamlFrontmatter } from '@codemirror/lang-yaml'
import { syntaxHighlighting } from '@codemirror/language'
import { StateField, type EditorState, type Extension } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, MatchDecorator, placeholder, ViewPlugin, type ViewUpdate } from '@codemirror/view'
import type { VaultNoteInfo } from '@shared/types'
import { t as tNow } from '../../i18n'
import { wikilinkQuery } from './editSync'
import { noteHighlight, SourceEditor, type EditorStatus } from './SourceEditor'

interface Props {
  vaultPath: string
  rel: string
  /** Nội dung trên đĩa (đọc lại mỗi khi vault đổi); null = file không còn. */
  disk: string | null
  notes: VaultNoteInfo[] | null
  onStatus?: (s: EditorStatus | null) => void
}

/** `[[link]]` tô teal (CodeMirror không tự nhận cú pháp wikilink của Obsidian). */
const wikilinkMatcher = new MatchDecorator({ regexp: /\[\[[^\]\n]+\]\]/g, decoration: Decoration.mark({ class: 'cm-wikilink' }) })
const wikilinks = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    constructor(view: EditorView) {
      this.decorations = wikilinkMatcher.createDeco(view)
    }
    update(u: ViewUpdate): void {
      this.decorations = wikilinkMatcher.updateDeco(u, this.decorations)
    }
  },
  { decorations: (v) => v.decorations }
)

/** Frontmatter `---…---` ở đầu note: mờ cả khối (giống Obsidian Source mode). */
const fmLine = Decoration.line({ class: 'cm-fm' })
const FENCE = /^---\s*$/
function frontmatterLines(state: EditorState): DecorationSet {
  const doc = state.doc
  if (doc.lines < 2 || !FENCE.test(doc.line(1).text)) return Decoration.none
  for (let end = 2; end <= doc.lines; end++) {
    if (!FENCE.test(doc.line(end).text)) continue
    const ranges = []
    for (let n = 1; n <= end; n++) ranges.push(fmLine.range(doc.line(n).from))
    return Decoration.set(ranges)
  }
  return Decoration.none
}
const frontmatterTint: Extension = StateField.define<DecorationSet>({
  create: frontmatterLines,
  update: (value, tr) => (tr.docChanged ? frontmatterLines(tr.state) : value),
  provide: (f) => EditorView.decorations.from(f)
})

/** Markdown thô như chế độ Source của Obsidian: frontmatter `---…---` đầu file là YAML, không phải tiêu đề setext. */
export const markdownSource = (): Extension[] => [yamlFrontmatter({ content: markdown() }), syntaxHighlighting(noteHighlight), wikilinks, frontmatterTint, EditorView.lineWrapping]

/** Trình soạn note của Vault: thêm gợi ý tên note khi gõ `[[`. */
export function NoteEditor({ vaultPath, rel, disk, notes, onStatus }: Props): React.JSX.Element {
  const notesRef = useRef(notes)
  notesRef.current = notes
  const complete = (ctx: CompletionContext): CompletionResult | null => {
    const line = ctx.state.doc.lineAt(ctx.pos)
    const q = wikilinkQuery(line.text.slice(0, ctx.pos - line.from))
    if (q === null || !notesRef.current) return null
    const after = ctx.state.sliceDoc(ctx.pos, ctx.pos + 2)
    return {
      from: ctx.pos - q.length,
      options: notesRef.current.map((n) => ({
        label: n.name,
        detail: n.rel.includes('/') ? n.rel.slice(0, n.rel.lastIndexOf('/')) : undefined,
        apply: after === ']]' ? n.name : `${n.name}]]`
      })),
      validFor: /^[^\]|#\n]*$/
    }
  }
  return (
    <SourceEditor
      disk={disk}
      write={(text, base) => window.stag.vault.write(vaultPath, rel, text, base)}
      extensions={() => [autocompletion({ override: [complete], icons: false }), ...markdownSource(), placeholder(tNow('vault.editor.placeholder'))]}
      onStatus={onStatus}
    />
  )
}
