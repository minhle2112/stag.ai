import { useContext, useMemo, useState } from 'react'
import { Icon } from '../Icon'
import { Markdown } from './Markdown'
import { useT } from '../../i18n'
import { openFilePath, PathScope } from '../../pathLinks'
import { clipLines, readableOutput, type AskQuestion, type DiffRow, type TodoItem, type ToolDetail } from './toolSummary'
import { CopyButton } from './ui'

const MONO_BOX = 'rounded bg-bg0 px-2 py-1.5 font-mono text-[12px] leading-[1.5] break-all whitespace-pre-wrap'
const OUTPUT_LINES = 12
/** Tham số dài (JSON, lời giao cho agent con) gập sau chừng này dòng. */
const INPUT_LINES = 20
const DIFF_ROWS = 40
const WRITE_LINES = 15

/** Đường dẫn file bấm được: mở ở tab Files. Ngoài hội thoại (không biết workspace) chỉ là chữ. */
export function PathLink({ path, line, className = '' }: { path: string; line?: number; className?: string }): React.JSX.Element {
  const scope = useContext(PathScope)
  if (!scope || !path) return <span className={`font-mono ${className}`}>{path}</span>
  return (
    <button type="button" onClick={() => void openFilePath(scope.wsId, scope.agentId, path, line)} className={`text-left font-mono break-all select-text hover:underline ${className}`}>
      {path}
    </button>
  )
}

/** Dòng đầu của đoạn đã đọc ("L12–61"). */
const rangeLine = (range: string): number | undefined => Number(/L(\d+)/.exec(range)?.[1]) || undefined

/** File của tool Read / Edit / Write; null = tool khác, hoặc sửa nhiều file một lúc (Codex). */
export function fileOf(d: ToolDetail): { path: string; line?: number } | null {
  if (d.kind === 'read') return d.path ? { path: d.path, line: rangeLine(d.range) } : null
  if ((d.kind === 'edit' || d.kind === 'write') && d.path && filesOf(d).length === 1) return { path: d.path }
  return null
}

/** ApplyPatch của Codex gộp nhiều file vào một chuỗi "a, b" (xem toolSummary.ts). */
function filesOf(d: { path: string; edits?: number }): string[] {
  return (d.edits ?? 1) > 1 ? d.path.split(', ') : [d.path]
}

/** Gập / mở thêm cho khối dài. */
function MoreButton({ open, hidden, onClick }: { open: boolean; hidden: number; onClick: () => void }): React.JSX.Element {
  const t = useT()
  return (
    <button type="button" onClick={onClick} className="mt-1 inline-flex items-center gap-1 text-[11px] text-dim hover:text-fg">
      <Icon name="cd" size={12} className={open ? 'rotate-180' : ''} />
      {open ? t('chat.collapse') : t('chat.tool.showMore', { count: hidden })}
    </button>
  )
}

/** Chữ mono gập sau `max` dòng, mở được hết. */
function ClipBox({ text, max, tone }: { text: string; max: number; tone: string }): React.JSX.Element {
  const [all, setAll] = useState(false)
  const c = useMemo(() => clipLines(text, max), [text, max])
  return (
    <div>
      <div className={`${MONO_BOX} ${tone}`}>{all ? text : c.head}</div>
      {c.hidden > 0 && <MoreButton open={all} hidden={c.hidden} onClick={() => setAll(!all)} />}
    </div>
  )
}

/** Output của tool (mono, gập sau 12 dòng), rê chuột có nút chép. */
export function OutputBox({ text, truncated, error }: { text: string; truncated?: boolean; error?: boolean }): React.JSX.Element | null {
  const t = useT()
  const shown = useMemo(() => readableOutput(text), [text])
  if (!shown.trim()) return null
  return (
    <div className="group/out relative">
      <ClipBox text={shown} max={OUTPUT_LINES} tone={error ? 'text-danger' : 'text-muted'} />
      <CopyButton text={text} label={t('chatView.copyResult')} className="absolute top-1 right-1 bg-bg0 opacity-0 group-hover/out:opacity-100 focus-visible:opacity-100" />
      {truncated && <div className="mt-1 text-[11px] text-dim">{t('chat.tool.truncated')}</div>}
    </div>
  )
}

/** Diff +/- (xanh lá nhạt / đỏ nhạt), gập sau `max` dòng. */
export function DiffBox({ rows, max = DIFF_ROWS }: { rows: DiffRow[]; max?: number }): React.JSX.Element {
  const [all, setAll] = useState(false)
  const shown = all ? rows : rows.slice(0, max)
  return (
    <div>
      <div className="overflow-hidden rounded bg-bg0 py-1 font-mono text-[12px] leading-[1.5]">
        {shown.map((r, i) =>
          r.t === '~' ? (
            <div key={i} className="my-1 border-t border-dashed border-line-2" />
          ) : (
            <div key={i} className={`flex ${r.t === '+' ? 'bg-work/10 text-work' : r.t === '-' ? 'bg-danger/10 text-danger' : 'text-dim'}`}>
              <span className="w-5 shrink-0 text-center opacity-70 select-none">{r.t === ' ' ? '' : r.t}</span>
              <span className="min-w-0 flex-1 pr-2 break-all whitespace-pre-wrap">{r.s || ' '}</span>
            </div>
          )
        )}
      </div>
      {rows.length > max && <MoreButton open={all} hidden={rows.length - max} onClick={() => setAll(!all)} />}
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="flex min-w-0 items-baseline gap-2 text-[12px]">
      <span className="shrink-0 text-dim">{label}</span>
      <span className="min-w-0 break-all text-muted">{children}</span>
    </div>
  )
}

function Todos({ items }: { items: TodoItem[] }): React.JSX.Element {
  return (
    <ul className="flex flex-col gap-1">
      {items.map((t, i) => (
        <li key={i} className="flex items-start gap-2 text-[12px]">
          <span
            className={`mt-[3px] grid h-3 w-3 shrink-0 place-items-center rounded-[3px] border ${
              t.status === 'completed' ? 'border-work bg-work text-accent-on' : t.status === 'in_progress' ? 'border-accent' : 'border-line-3'
            }`}
          >
            {t.status === 'completed' && <Icon name="check" size={10} />}
          </span>
          <span className={t.status === 'completed' ? 'text-dim line-through' : t.status === 'in_progress' ? 'text-fg' : 'text-muted'}>{t.text}</span>
        </li>
      ))}
    </ul>
  )
}

/** Câu hỏi + các lựa chọn (chỉ đọc); nhãn đã chọn được tô viền teal. */
function QuestionsView({ questions, answers }: { questions: AskQuestion[]; answers: Record<string, string> }): React.JSX.Element {
  return (
    <div className="flex flex-col gap-2.5">
      {questions.map((q, i) => {
        const picked = (answers[q.question] ?? '').split(', ')
        return (
          <div key={i} className="flex flex-col gap-1">
            <div className="text-[12px] text-fg">
              {q.header && <span className="mr-1.5 rounded bg-panel-3 px-1.5 py-px text-[11px] text-muted">{q.header}</span>}
              {q.question}
            </div>
            <div className="flex flex-wrap gap-1">
              {q.options.map((o) => (
                <span
                  key={o.label}
                  data-tip={o.description || undefined}
                  className={`rounded border px-1.5 py-0.5 text-[11px] ${picked.includes(o.label) ? 'border-accent/60 text-accent' : 'border-line-2 text-muted'}`}
                >
                  {o.label}
                </span>
              ))}
            </div>
          </div>
        )
      })}
    </div>
  )
}

/**
 * Phần mở rộng của một tool: tham số (lệnh / diff / đường dẫn…) rồi `children` = kết quả (output, ảnh, việc của agent
 * con). Dùng chung cho dòng bước và thẻ xin quyền (thẻ này chưa có kết quả).
 */
export function ToolDetailView({ detail, children: out }: { detail: ToolDetail; children?: React.ReactNode }): React.JSX.Element {
  const t = useT()
  switch (detail.kind) {
    case 'bash':
      return (
        <div className="flex flex-col gap-1.5">
          {detail.description && <div className="text-[12px] text-muted">{detail.description}</div>}
          <div className={`${MONO_BOX} text-fg`}>{detail.command || '…'}</div>
          {out}
        </div>
      )
    case 'read':
      return (
        <div className="flex flex-col gap-1.5">
          <Field label="File">
            <PathLink path={detail.path} line={rangeLine(detail.range)} />
            {detail.range && <span className="ml-2 font-mono text-dim">{detail.range}</span>}
          </Field>
          {out}
        </div>
      )
    case 'edit':
      return (
        <div className="flex flex-col gap-1.5">
          <Field label="File">
            {filesOf(detail).map((p, i) => (
              <span key={p}>
                {i > 0 && ', '}
                <PathLink path={p} />
              </span>
            ))}
            {detail.replaceAll && <span className="ml-2 text-dim">{t('chat.tool.replaceAll')}</span>}
            {detail.edits > 1 && <span className="ml-2 text-dim">{t('chat.tool.edits', { count: detail.edits })}</span>}
          </Field>
          <DiffBox rows={detail.rows} />
          {out}
        </div>
      )
    case 'write':
      return (
        <div className="flex flex-col gap-1.5">
          <Field label="File">
            <PathLink path={detail.path} />
            <span className="ml-2 text-dim">{t('chat.tool.lines', { count: detail.lines })}</span>
          </Field>
          <DiffBox rows={detail.content.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n').map((s): DiffRow => ({ t: '+', s }))} max={WRITE_LINES} />
          {out}
        </div>
      )
    case 'search':
      return (
        <div className="flex flex-col gap-1.5">
          <Field label={t('chat.tool.pattern')}>
            <span className="font-mono text-fg">{detail.pattern}</span>
          </Field>
          {detail.path && (
            <Field label={t('chat.tool.in')}>
              <span className="font-mono">{detail.path}</span>
            </Field>
          )}
          {detail.extra && <Field label={t('chat.tool.filter')}>{detail.extra}</Field>}
          {out}
        </div>
      )
    case 'web':
      return (
        <div className="flex flex-col gap-1.5">
          <Field label={detail.isQuery ? t('common.search') : 'URL'}>
            <span className="font-mono">{detail.target}</span>
          </Field>
          {detail.prompt && <Field label={t('chat.tool.ask')}>{detail.prompt}</Field>}
          {out}
        </div>
      )
    case 'agent':
      return (
        <div className="flex flex-col gap-1.5">
          {detail.description && <div className="text-[12px] text-fg">{detail.description}</div>}
          {detail.subagent && <Field label={t('agents.req.kind')}>{detail.subagent}</Field>}
          {detail.prompt && <ClipBox text={detail.prompt} max={6} tone="text-muted break-normal! wrap-anywhere" />}
          {out}
        </div>
      )
    case 'todo':
      return (
        <div className="flex flex-col gap-1.5">
          <Todos items={detail.items} />
          {out}
        </div>
      )
    case 'questions':
      return (
        <div className="flex flex-col gap-1.5">
          <QuestionsView questions={detail.questions} answers={detail.answers} />
          {out}
        </div>
      )
    case 'plan':
      return (
        <div className="flex flex-col gap-1.5">
          <div className="max-h-[320px] overflow-y-auto">
            <Markdown text={detail.plan} />
          </div>
          {out}
        </div>
      )
    case 'text':
      return (
        <div className="flex flex-col gap-1.5">
          <div className="text-[12px] break-words whitespace-pre-wrap text-muted">{detail.text}</div>
          {out}
        </div>
      )
    case 'json':
      return (
        <div className="flex flex-col gap-1.5">
          {detail.json && detail.json !== '{}' && <ClipBox text={detail.json} max={INPUT_LINES} tone="text-muted" />}
          {out}
        </div>
      )
  }
}

/** Số thêm / bớt: "+3 −1". */
export function DiffStat({ add, del, className = '' }: { add: number; del: number; className?: string }): React.JSX.Element | null {
  if (!add && !del) return null
  return (
    <span className={`shrink-0 font-mono text-[11px] ${className}`}>
      {add > 0 && <span className="text-work">+{add}</span>}
      {add > 0 && del > 0 && ' '}
      {del > 0 && <span className="text-danger">−{del}</span>}
    </span>
  )
}
