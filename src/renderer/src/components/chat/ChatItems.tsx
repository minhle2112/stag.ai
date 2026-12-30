import { memo, useContext, useEffect, useMemo, useState } from 'react'
import { sideParent, type ChatBlock, type ChatItem } from '@shared/chat'
import { Icon } from '../Icon'
import { Button } from '../Modal'
import { AgentAvatar } from '../ui/AgentAvatar'
import { AskCard } from './AskCard'
import { ChatImages } from './ChatImages'
import { looksMarkdown } from './chatMarkdown'
import { compactLine, cookWord, formatDuration, rowEqual, stepsActive, stepsSummary, turnLine, type StepEntry, type ViewRow } from './chatLogic'
import { Markdown } from './Markdown'
import { QuoteRef } from './QuoteChip'
import { messageParts } from './quotes'
import { StepRow, ThinkingStep } from './StepRow'
import { runningText } from './subagent'
import { DiffBox, DiffStat, OutputBox } from './ToolCard'
import { fileChanges, mergeFileChanges, shortenPath, type DiffRow } from './toolSummary'
import { CopyButton, Fold } from './ui'
import { UltraText } from './UltraText'
import { WorkflowCard } from './WorkflowCard'
import { useMinute, useNow } from './useNow'
import { useFold, ViewModeCtx } from './viewContext'
import { fmtDateTime, fmtRelative, useLocale, useT } from '../../i18n'
import { askSide } from '../../store/dock'
import { openFilePath, PathScope } from '../../pathLinks'

type Of<K extends ChatItem['kind']> = Extract<ChatItem, { kind: K }>
type ToolBlock = Extract<ChatBlock, { type: 'tool' }>

/** Tin dài (bàn giao, lời mở): gập sau chừng này dòng / ký tự. */
const LONG_LINES = 10
const LONG_CHARS = 900
/** Kết quả lệnh `/` dài hơn chừng này dòng thì gập. */
const COMMAND_LINES = 30
/** Dòng diff thu gọn trên thẻ file. */
const MINI_DIFF_ROWS = 4
/** Thẻ file hiện sẵn; nhiều hơn thì gập. */
const FILES_SHOWN = 3
const NO_IMAGES: readonly [] = []

/** Đoạn trích dẫn trong tin của người dùng. */
function QuoteBlock({ text, refText }: { text: string; refText?: string }): React.JSX.Element {
  return (
    <blockquote className="mb-1.5 border-l-2 border-line-3 pl-2.5 text-[12px] leading-[1.5] text-muted last:mb-0">
      {refText && <QuoteRef text={refText} />}
      <div className="break-words whitespace-pre-wrap">{text}</div>
    </blockquote>
  )
}

/** Tin của người dùng / agent khác: bong bóng căn phải (agent khác tông xanh dương kèm avatar + tên). Lời mở của app: dòng gập. */
export const UserItem = memo(function UserItem({ item, ultra }: { item: Of<'user'>; ultra?: boolean }): React.JSX.Element {
  const t = useT()
  const [open, setOpen] = useState(false)
  const long = item.text.length > LONG_CHARS || item.text.split('\n').length > LONG_LINES
  const parts = useMemo(() => messageParts(item.text), [item.text])

  if (item.origin === 'app') {
    return (
      <div>
        <Fold open={open} onClick={() => setOpen(!open)}>
          {t('chat.appIntro')}
        </Fold>
        {open && <div className="mt-1 rounded-md border border-line px-3 py-2 text-[12px] break-words whitespace-pre-wrap text-muted select-text">{item.text}</div>}
      </div>
    )
  }

  const peer = item.origin === 'agent'
  const collapsed = long && !open
  const shown = item.imageData?.length ?? 0
  const lost = Math.max(0, (item.images ?? 0) - shown)
  return (
    <div
      className={`group/msg relative max-w-[82%] self-end rounded-[14px] rounded-br-[4px] px-3 py-2 text-fg ${
        peer ? 'border border-info/25 bg-info/[0.08]' : 'bg-panel-3'
      }`}
    >
      {item.text && (
        <CopyButton text={item.text} label={t('chatView.copyMessage')} className="absolute right-full bottom-1 mr-1 opacity-0 group-hover/msg:opacity-100 focus-visible:opacity-100" />
      )}
      {peer && item.from && (
        <div className="mb-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-info">
          <AgentAvatar name={item.from} size={14} />
          <span className="truncate">{item.from}</span>
        </div>
      )}
      {/* Ảnh / tài liệu ở trên chữ, như lúc soạn. */}
      {(shown > 0 || lost > 0) && (
        <div className={item.text ? 'mb-1.5' : ''}>
          <ChatImages images={item.imageData ?? NO_IMAGES} more={lost} />
        </div>
      )}
      {!!item.docs?.length && (
        <div className={`flex flex-wrap gap-1.5 ${item.text ? 'mb-1.5' : ''}`}>
          {item.docs.map((d, i) => (
            <span key={i} data-tip={d.length > 32 ? d : undefined} className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-md border border-line-2 bg-panel-2 px-2 py-0.5 text-[12px] text-muted">
              <Icon name="file" size={12} className="shrink-0 text-dim" />
              <span className="min-w-0 truncate">{d}</span>
            </span>
          ))}
        </div>
      )}
      <div className={`relative ${collapsed ? 'max-h-[13.5em] overflow-hidden' : ''}`}>
        {parts.map((p, i) =>
          'quote' in p ? (
            <QuoteBlock key={i} text={p.quote} refText={p.ref} />
          ) : (
            <div key={i} className="mb-1.5 break-words whitespace-pre-wrap last:mb-0">
              {ultra && item.origin === 'user' ? <UltraText text={p.text} /> : p.text}
            </div>
          )
        )}
        {collapsed && <div className={`pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t to-transparent ${peer ? 'from-panel' : 'from-panel-3'}`} />}
      </div>
      {long && (
        <div className="mt-1">
          <Fold open={open} onClick={() => setOpen(!open)}>
            {open ? t('chat.collapse') : t('chat.expand')}
          </Fold>
        </div>
      )}
    </div>
  )
})

/** Kết quả lệnh `/` chạy tại chỗ (/context, /usage…): thẻ lặng có tên lệnh. Lệnh cần terminal: một dòng mờ. */
const CommandItem = memo(function CommandItem({ item }: { item: Of<'command'> }): React.JSX.Element {
  const t = useT()
  const long = item.text.split('\n').length > COMMAND_LINES
  const [open, toggle] = useFold(false)
  const markdown = useMemo(() => looksMarkdown(item.text), [item.text])
  const name = item.name?.replace(/^\//, '')
  const body = item.text.trim()
  if (item.unavailable) {
    return (
      <div className="px-2 text-center text-[12px] break-words text-dim" data-tip={body || undefined}>
        {name ? t('chatView.cmd.unavailable', { name }) : t('chatView.cmd.unavailableAny')}
      </div>
    )
  }
  const collapsed = long && !open
  return (
    <div className="overflow-hidden rounded-[10px] border border-line bg-bg">
      <div className="flex min-h-[30px] items-center gap-2 px-2.5 py-1 text-[12px] text-muted">
        <Icon name="term" size={12} className="shrink-0 text-dim" />
        <span className="min-w-0 flex-1 truncate font-mono">{name ? `/${name}` : t('chatView.cmd.result')}</span>
        {body ? <CopyButton text={item.text} label={t('chatView.copyResult')} /> : <span className="text-dim">{t('chatView.cmd.done')}</span>}
      </div>
      {body && (
        <div className="border-t border-line px-3 py-2">
          <div className={`relative ${collapsed ? 'max-h-[420px] overflow-hidden' : ''}`}>
            {markdown ? (
              <Markdown text={item.text} breaks />
            ) : (
              // Chữ thường canh bằng khoảng trắng (/usage): giữ nguyên dòng và thụt đầu dòng.
              <div className="text-[12px] leading-[1.55] break-words whitespace-pre-wrap text-fg">{body}</div>
            )}
            {collapsed && <div className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-bg to-transparent" />}
          </div>
          {long && (
            <div className="mt-1">
              <Fold open={open} onClick={toggle}>
                {open ? t('chat.collapse') : t('chat.expand')}
              </Fold>
            </div>
          )}
        </div>
      )}
    </div>
  )
})

/** Mốc nén context: vạch mảnh có chữ ở giữa. */
const CompactItem = memo(function CompactItem({ item }: { item: Of<'compact'> }): React.JSX.Element {
  useLocale()
  return (
    <div role="separator" className="flex items-center gap-2.5 text-[11px] text-dim">
      <span className="h-px min-w-3 flex-1 bg-line-2" />
      <span className="min-w-0 text-center break-words">{compactLine(item)}</span>
      <span className="h-px min-w-3 flex-1 bg-line-2" />
    </div>
  )
})

/** Suy nghĩ đứng riêng (kiểu xem Suy nghĩ): chữ nghiêng mờ có vạch bên trái, gập được. */
function ThinkingRow({ text, active }: { text: string; active: boolean }): React.JSX.Element {
  const t = useT()
  const [open, toggle] = useFold(true)
  return (
    <div>
      <div className="flex items-center gap-1.5">
        <Fold open={open} onClick={toggle}>
          {active ? t('chat.thinking') : t('chat.steps.thinking')}
        </Fold>
        {active && <span className="sdot in" />}
      </div>
      {open && text.trim() && (
        <div className="mt-1 ml-[5px] border-l-2 border-line-2 pl-3 text-[12px] leading-[1.6] break-words whitespace-pre-wrap text-dim italic">{text.trim()}</div>
      )}
    </div>
  )
}

/** Khối / mục mà giao diện chưa biết: tên loại + JSON đọc được, để không thứ gì biến mất. */
function RawRow({ name, value }: { name: string; value: unknown }): React.JSX.Element {
  const t = useT()
  return (
    <div className="flex flex-col gap-1.5 rounded-[10px] border border-dashed border-line-2 p-2">
      <div className="text-[11px] text-dim">{t('chatView.unknown', { name })}</div>
      <OutputBox text={JSON.stringify(value, null, 2)} />
    </div>
  )
}

const NOTICE_TONE = { info: 'text-muted', warn: 'text-wait', error: 'text-danger' } as const

export const NoticeItem = memo(function NoticeItem({ item }: { item: Of<'notice'> }): React.JSX.Element {
  return <div className={`px-2 text-center text-[12px] break-words whitespace-pre-wrap select-text ${NOTICE_TONE[item.level]}`}>{item.text}</div>
})

// ---------- khối "Đã làm N bước" ----------

/** Lúc renderer thấy mỗi tool bắt đầu chạy (tính "· 14s" cho tool đang chạy; main không gửi giờ bắt đầu). */
const firstSeen = new Map<string, number>()

function seenAt(id: string): number {
  let t = firstSeen.get(id)
  if (t === undefined) {
    t = Date.now()
    firstSeen.set(id, t)
    if (firstSeen.size > 500) firstSeen.delete(firstSeen.keys().next().value as string)
  }
  return t
}

/** Vẽ lại mỗi giây khi `on`. */
function useTick(on: boolean): void {
  const [, setN] = useState(0)
  useEffect(() => {
    if (!on) return
    const t = setInterval(() => setN((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [on])
}

/**
 * Mọi tool + suy nghĩ liên tiếp của một lượt: một dòng chữ "Đã chạy 4 lệnh, sửa 2 file", đang chạy thì là việc đang làm
 * "· 14s". Luôn đóng tới khi bấm (như Claude Desktop); kiểu xem Chi tiết: mở sẵn.
 */
function StepsGroup({ entries, agentId, agentName, root }: { entries: StepEntry[]; agentId: string; agentName: string; root?: string }): React.JSX.Element {
  const t = useT()
  const locale = useLocale()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const s = useMemo(() => stepsSummary(entries), [entries, locale])
  const active = stepsActive(entries)
  const mode = useContext(ViewModeCtx)
  const [open, toggle] = useFold(mode === 'verbose')
  useTick(!!s.running)
  const since = s.running ? Math.max(0, Date.now() - seenAt(s.running.toolUseId)) : 0

  return (
    <div data-steps>
      <button type="button" onClick={toggle} aria-expanded={open} className="group/steps flex max-w-full items-center gap-1.5 py-0.5 text-left text-[13px] text-muted hover:text-fg">
        {active && <span className="sdot in shrink-0" />}
        <span className="min-w-0 truncate">{active ? (s.running ? runningText(s.running, root) : t('chat.thinking')) : s.label}</span>
        {active && since >= 1000 && <span className="shrink-0 text-dim">· {formatDuration(since)}</span>}
        {s.failed > 0 && <span className="shrink-0 text-danger">· {t('chat.errors', { count: s.failed })}</span>}
        <Icon name="cr" size={12} className={`shrink-0 text-dim transition-transform group-hover/steps:text-fg ${open ? 'rotate-90' : ''}`} />
      </button>
      {open && (
        <div className="mt-1.5 overflow-hidden rounded-[10px] border border-line bg-bg">
          {entries.map((e) =>
            e.type === 'tool' ? (
              <StepRow key={e.key} block={e.block} root={root} />
            ) : e.type === 'thinking' ? (
              <ThinkingStep key={e.key} text={e.text} active={e.active} />
            ) : (
              <div key={e.key} className="border-t border-line px-1.5 py-1.5">
                <AskCard item={e.item} agentId={agentId} agentName={agentName} root={root} primary={false} />
              </div>
            )
          )}
        </div>
      )}
    </div>
  )
}

// ---------- thẻ file đã sửa ----------

/** Một file đã sửa trong lượt: tên, +/−, nút Mở, vài dòng diff (bấm để xem hết). */
function FileCard({ path, rows, add, del, root, wsId }: { path: string; rows: DiffRow[]; add: number; del: number; root?: string; wsId: string }): React.JSX.Element {
  const t = useT()
  const [all, setAll] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const agentId = useContext(PathScope)?.agentId ?? null
  const changed = useMemo(() => rows.filter((r) => r.t === '+' || r.t === '-'), [rows])
  const mini = changed.slice(0, MINI_DIFF_ROWS)
  const name = shortenPath(path, root)
  const open = (): void => {
    setErr(null)
    openFilePath(wsId, agentId, path)
      // Không hiện được ở tab Files (đã xoá, ngoài dự án): để main mở, hoặc báo lý do.
      .then((ok) => (ok ? undefined : window.stag.files.open(wsId, path)))
      .catch((e: unknown) => setErr(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e)))
  }
  // Main báo file ngoài dự án (câu theo ngôn ngữ giao diện).
  const errLabel = err && /ngoài dự án|outside (the|this) project/i.test(err) ? t('chat.file.outside') : t('chat.file.openFailed') // i18n-ignore: khớp lỗi tiếng Việt của main
  return (
    <div className="border-t border-line first:border-t-0">
      <div className="flex min-w-0 items-center gap-2 px-2.5 py-1.5">
        <Icon name="file" size="s" className="shrink-0 text-dim" />
        <button type="button" onClick={open} className="min-w-0 truncate font-mono text-[12px] text-fg hover:underline" data-tip={name !== path ? path : undefined}>
          {name}
        </button>
        <DiffStat add={add} del={del} />
        <span className="flex-1" />
        {err && (
          <span className="min-w-0 truncate text-[11px] text-danger" data-tip={err}>
            {errLabel}
          </span>
        )}
        <Button small onClick={open}>
          {t('common.open')}
        </Button>
      </div>
      {all ? (
        <div className="border-t border-line bg-bg p-2">
          <DiffBox rows={rows} />
          <button type="button" onClick={() => setAll(false)} className="mt-1 text-[11px] text-dim hover:text-fg">
            {t('chat.collapse')}
          </button>
        </div>
      ) : (
        mini.length > 0 && (
          <button type="button" onClick={() => setAll(true)} data-tip={t('chat.fullDiff')} className="block w-full border-t border-line bg-bg py-0.5 text-left font-mono text-[11.5px] leading-[1.6]">
            {mini.map((r, i) => (
              <div key={i} className={`truncate px-2.5 whitespace-pre ${r.t === '+' ? 'bg-work/[0.08] text-add-text' : 'bg-danger/[0.08] text-del-text'}`}>
                {r.t}
                {r.s || ' '}
              </div>
            ))}
            {changed.length > mini.length && (
              <div className="px-2.5 font-sans text-[11px] text-dim">{t('chat.moreLines', { count: changed.length - mini.length })}</div>
            )}
          </button>
        )
      )}
    </div>
  )
}

function FilesCard({ tools, root, wsId }: { tools: ToolBlock[]; root?: string; wsId: string }): React.JSX.Element | null {
  const t = useT()
  const files = useMemo(() => mergeFileChanges(tools.flatMap((x) => fileChanges(x.name, x.input))), [tools])
  const [all, setAll] = useState(false)
  if (!files.length) return null
  const shown = all ? files : files.slice(0, FILES_SHOWN)
  return (
    <div className="overflow-hidden rounded-[10px] border border-line-2 bg-panel-2">
      {shown.map((f) => (
        <FileCard key={f.path} path={f.path} rows={f.rows} add={f.add} del={f.del} root={root} wsId={wsId} />
      ))}
      {files.length > FILES_SHOWN && (
        <button type="button" onClick={() => setAll(!all)} className="block w-full border-t border-line px-2.5 py-1 text-left text-[11px] text-dim hover:text-fg">
          {all ? t('chat.collapse') : t('chat.moreFiles', { count: files.length - FILES_SHOWN })}
        </button>
      )}
    </div>
  )
}

// ---------- cuối lượt ----------

/** "5 phút trước", để chuột vào hiện ngày giờ đầy đủ. */
function Ago({ at }: { at: string }): React.JSX.Element | null {
  useMinute()
  if (Number.isNaN(Date.parse(at))) return null
  return (
    <span data-tip={fmtDateTime(at, { dateStyle: 'medium', timeStyle: 'short' })} className="min-w-0 cursor-default truncate pl-1">
      {fmtRelative(at)}
    </span>
  )
}

/** "✻ Cooked for 1m 42s · $0,21"; di chuột vào câu trả lời (nhóm `turn`) thì hiện thêm nút chép, side chat và giờ. */
function MetaLine({ row, ctx }: { row: Extract<ViewRow, { type: 'meta' }>; ctx: RowCtx }): React.JSX.Element | null {
  const t = useT()
  const { turn, copyText, at } = row
  const line = turn ? turnLine(turn, copyText || turn.id) : null
  const failed = !!turn && turn.outcome !== 'success'
  if (!line && !copyText) return null
  // Trong side chat: không mở side chat nữa.
  const main = sideParent(ctx.agentId) === null
  return (
    <div data-turn-meta className="flex h-5 items-center gap-2 text-[11.5px] whitespace-nowrap text-dim">
      {line && (
        <span className={`shrink-0 font-mono text-[11px] ${failed ? 'text-wait' : ''}`}>
          {!failed && '✻ '}
          {line}
        </span>
      )}
      <span className="flex min-w-0 items-center gap-0.5 opacity-0 transition-opacity duration-100 group-hover/turn:opacity-100 has-[:focus-visible]:opacity-100">
        {copyText && <CopyButton text={copyText} label={t('chat.copyAnswer')} />}
        {copyText && main && (
          <button
            type="button"
            onClick={() => askSide(ctx.wsId, ctx.agentId, copyText)}
            data-tip={t('chat.askSide')}
            aria-label={t('chat.askSide')}
            className="inline-flex h-5 shrink-0 items-center rounded px-1 hover:bg-panel-3 hover:text-fg"
          >
            <Icon name="chat" size={12} />
          </button>
        )}
        {copyText && ctx.onUse && (
          <button type="button" onClick={() => ctx.onUse?.(copyText)} className="inline-flex h-5 shrink-0 items-center gap-1 rounded px-1.5 text-muted hover:bg-panel-3 hover:text-fg">
            <Icon name="import" size={12} />
            {t('dock.side.use')}
          </button>
        )}
        <Ago at={at} />
      </span>
    </div>
  )
}

/** Lượt đang chạy, như CLI: "✻ Cooking… 12s". `since` vắng = chưa biết lượt bắt đầu lúc nào. */
export function WorkingLine({ since, compacting }: { since?: number; compacting?: boolean }): React.JSX.Element {
  const t = useT()
  const now = useNow(true)
  const spent = since ? now - since : 0
  return (
    <div className="flex h-5 items-center gap-1.5 font-mono text-[11.5px] text-dim">
      <span className="cook-star text-accent" aria-hidden="true" />
      {/* Trình đọc màn hình: chữ cố định, không đọc lại mỗi giây. */}
      <span role="status" className="sr-only">
        {compacting ? t('chatView.compact.running') : t('chat.working')}
      </span>
      <span aria-hidden="true">{compacting ? t('chatView.compact.running') : `${cookWord(String(since ?? ''), false)}…`}</span>
      {spent >= 1000 && <span aria-hidden="true">{formatDuration(spent)}</span>}
    </div>
  )
}

export interface RowCtx {
  /** Phiên nhận từ khoá "ultracode": tô nó trong tin đã gửi. */
  ultra?: boolean
  agentId: string
  agentName: string
  wsId: string
  root?: string
  onUse?: (text: string) => void
}

/**
 * Một dòng của hội thoại (đã gom bằng buildRows). Đây là chỗ chặn vẽ lại duy nhất: buildRows trả đối tượng mới mỗi lần
 * stream, so nội dung ở đây nên chỉ dòng đổi thật mới chạy tiếp. `primary` = thẻ xin quyền đang nhận phím tắt.
 */
export const ChatRow = memo(
  function ChatRow({ row, ctx, primary }: { row: ViewRow; ctx: RowCtx; primary: boolean }): React.JSX.Element | null {
    return <RowBody row={row} ctx={ctx} primary={primary} />
  },
  (a, b) => a.ctx === b.ctx && a.primary === b.primary && rowEqual(a.row, b.row)
)

function RowBody({ row, ctx, primary }: { row: ViewRow; ctx: RowCtx; primary: boolean }): React.JSX.Element | null {
  switch (row.type) {
    case 'user':
      return <UserItem item={row.item} ultra={ctx.ultra} />
    case 'notice':
      return <NoticeItem item={row.item} />
    case 'ask':
      return <AskCard item={row.item} agentId={ctx.agentId} agentName={ctx.agentName} root={ctx.root} primary={primary} />
    case 'text':
      return <Markdown text={row.text} caret={row.caret} />
    case 'thinking':
      return <ThinkingRow text={row.text} active={row.active} />
    case 'command':
      return <CommandItem item={row.item} />
    case 'compact':
      return <CompactItem item={row.item} />
    case 'raw':
      return <RawRow name={row.name} value={row.value} />
    case 'steps':
      return <StepsGroup entries={row.entries} agentId={ctx.agentId} agentName={ctx.agentName} root={ctx.root} />
    case 'workflow':
      return <WorkflowCard block={row.block} agentId={ctx.agentId} />
    case 'files':
      return <FilesCard tools={row.tools} root={ctx.root} wsId={ctx.wsId} />
    case 'meta':
      return <MetaLine row={row} ctx={ctx} />
  }
}
