import { memo, useContext, useMemo, useState } from 'react'
import type { ChatBlock } from '@shared/chat'
import { Icon } from '../Icon'
import { blockEqual } from './chatLogic'
import { ChatImages } from './ChatImages'
import { Markdown } from './Markdown'
import { agentReport, isAgentTool, taskLine, taskOf } from './subagent'
import { DiffStat, fileOf, OutputBox, ToolDetailView } from './ToolCard'
import { clipLines, describeTool, firstLine, stepName, stepResult } from './toolSummary'
import { Fold } from './ui'
import { DepthCtx, TasksCtx, useFold, ViewModeCtx } from './viewContext'
import { useLocale, useT } from '../../i18n'
import { openFilePath, PathScope } from '../../pathLinks'

type ToolBlock = Extract<ChatBlock, { type: 'tool' }>

const RESULT_TONE = { ok: 'text-work', err: 'text-danger', dim: 'text-dim' } as const
/** Việc bên trong của một agent con vẽ sẵn (mới nhất); agent con có thể gọi hàng trăm tool. */
const INNER_SHOWN = 40
/** Lồng sâu hơn thì thôi thụt lề (ô chat có thể chỉ ~320px). */
const INDENT_MAX = 2

/** Dòng suy nghĩ trong khối bước: dòng đầu mờ, bấm mở toàn văn (kiểu xem Suy nghĩ / Chi tiết: mở sẵn). */
export function ThinkingStep({ text, active }: { text: string; active: boolean }): React.JSX.Element {
  const t = useT()
  const mode = useContext(ViewModeCtx)
  const [wantOpen, toggle] = useFold(mode !== 'normal')
  const full = !!text.trim()
  const open = wantOpen && full
  return (
    <div className="border-t border-line first:border-t-0">
      <button
        type="button"
        disabled={!full}
        onClick={toggle}
        aria-expanded={open}
        className="flex min-h-[30px] w-full items-center gap-2 px-2.5 py-1 text-left text-[12px] text-dim italic hover:bg-panel disabled:hover:bg-transparent"
      >
        <span className="shrink-0 pl-6 not-italic">{t('chat.think')}</span>
        <span className="min-w-0 flex-1 truncate">{open ? '' : firstLine(text) || t('chat.thinking')}</span>
        {active && <span className="sdot in" />}
      </button>
      {open && <div className="border-t border-line bg-panel px-3 py-2 text-[12px] leading-[1.55] break-words whitespace-pre-wrap text-dim italic select-text">{text}</div>}
    </div>
  )
}

/** Trạng thái sống của agent con / lệnh nền do tool này mở. Đọc TasksCtx nên tự đổi mà không vẽ lại cả dòng bước. */
function TaskStatus({ block, root }: { block: ToolBlock; root?: string }): React.JSX.Element | null {
  useLocale()
  const line = taskLine(block, taskOf(useContext(TasksCtx), block), root)
  if (!line) return null
  return (
    <div className={`flex min-w-0 flex-wrap items-center gap-x-1.5 px-2.5 pb-1.5 pl-[34px] text-[11px] @max-[420px]/chat:pl-2.5 ${line.tone === 'error' ? 'text-danger' : 'text-dim'}`}>
      {/* Tool đã trả về mà tác vụ còn chạy (chạy nền): dòng trên không còn vòng xoay. */}
      {line.running && block.state !== 'running' && <span className="sdot in" />}
      {line.text && <span className="max-w-full min-w-0 truncate">{line.text}</span>}
      {line.stats && (
        <span className="min-w-0 font-mono">
          {line.text && '· '}
          {line.stats}
        </span>
      )}
    </div>
  )
}

/** Việc bên trong một agent con: chữ, suy nghĩ, tool (tool lại mở được như bước thường, agent con lồng nhau cũng vậy). */
function SubagentView({ blocks, running, root }: { blocks: ChatBlock[]; running: boolean; root?: string }): React.JSX.Element {
  const t = useT()
  const depth = useContext(DepthCtx)
  const [all, setAll] = useState(false)
  const skip = all ? 0 : Math.max(0, blocks.length - INNER_SHOWN)
  return (
    <DepthCtx.Provider value={depth + 1}>
      <div role="group" aria-label={t('chatView.agent.inside')} className={`overflow-hidden rounded-md border border-line bg-bg ${depth < INDENT_MAX ? 'ml-2 @max-[420px]/chat:ml-0' : ''}`}>
        {skip > 0 && (
          <button type="button" onClick={() => setAll(true)} className="block w-full px-2.5 py-1 text-left text-[11px] text-dim hover:text-fg">
            {t('chatView.agent.earlier', { count: skip })}
          </button>
        )}
        {blocks.slice(skip).map((b, i) => {
          const at = skip + i
          if (b.type === 'tool') return <StepRow key={b.toolUseId || at} block={b} root={root} />
          if (b.type === 'thinking') return b.text.trim() ? <ThinkingStep key={at} text={b.text} active={running && at === blocks.length - 1} /> : null
          if (b.type === 'text')
            return b.text.trim() ? (
              <div key={at} className="border-t border-line px-2.5 py-1.5 first:border-t-0">
                <Markdown text={b.text} />
              </div>
            ) : null
          return (
            <div key={at} className="border-t border-line p-2 first:border-t-0">
              <OutputBox text={JSON.stringify(b)} />
            </div>
          )
        })}
      </div>
    </DepthCtx.Provider>
  )
}

/** Báo cáo cuối của agent con: Markdown, không lặp lại nếu đã là đoạn chữ cuối bên trong. */
function AgentOutput({ block }: { block: ToolBlock }): React.JSX.Element | null {
  const t = useT()
  const [raw, setRaw] = useState(false)
  const output = block.output ?? ''
  const report = useMemo(() => agentReport(output), [output])
  const last = block.children?.[block.children.length - 1]
  const repeated = last?.type === 'text' && last.text.trim() === report
  if (!output.trim()) return null
  return (
    <div className="flex flex-col gap-1">
      {report && !repeated && (
        <>
          <div className="text-[11px] text-dim">{t('chatView.agent.report')}</div>
          <div className="px-1">
            <Markdown text={report} />
          </div>
        </>
      )}
      {(report !== output.trim() || block.truncated) && (
        <>
          <Fold open={raw} onClick={() => setRaw(!raw)}>
            {t('chatView.agent.raw')}
          </Fold>
          {raw && <OutputBox text={output} truncated={block.truncated} />}
        </>
      )}
    </div>
  )
}

/**
 * Một dòng trong khối bước: biểu tượng, lời tả của agent (không có thì tên việc + tham số), kết quả ngắn (+/− cho file, ✗,
 * số dòng…).
 * Bấm để mở chi tiết (lệnh / diff / output / ảnh / việc của agent con); kiểu xem Chi tiết thì mở sẵn.
 */
export const StepRow = memo(
  function StepRow({ block, root }: { block: ToolBlock; root?: string }): React.JSX.Element {
    const t = useT()
    const locale = useLocale()
    const mode = useContext(ViewModeCtx)
    const depth = useContext(DepthCtx)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const view = useMemo(() => describeTool(block.name, block.input, { root }), [block.name, block.input, root, locale])
    const [open, toggle] = useFold(mode === 'verbose')
    const scope = useContext(PathScope)
    const file = scope && fileOf(view.detail)
    const failed = block.state === 'error' || block.state === 'denied'
    const agent = isAgentTool(block.name)
    /** Lệnh: lời tả hoặc chính lệnh đã đủ nói, không cần chữ "Chạy lệnh". */
    const command = view.detail.kind === 'bash'
    const outcome = stepResult(block.name, block.state, block.output)
    // Xong bình thường thì không cần dấu ✓ ở từng dòng.
    const result = outcome?.tone === 'ok' ? null : outcome
    const stats = view.stats && !failed && block.state !== 'running' ? view.stats : null
    // Lỗi: dòng đầu của thông báo ngay dưới để khỏi phải mở ra mới biết.
    const errLine = failed && block.output ? clipLines(block.output.trim(), 1).head : ''

    return (
      <div className="border-t border-line first:border-t-0">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          className="flex min-h-[30px] w-full items-center gap-2 px-2.5 py-1 text-left text-[12px] hover:bg-panel"
        >
          <span className="grid w-4 shrink-0 place-items-center text-dim" data-tip={stepName(block.name, block.input)}>
            <Icon name={view.icon} size={13} />
          </span>
          {!command && <span className="shrink-0 text-fg">{view.label}</span>}
          <span className={`min-w-0 flex-1 truncate ${view.title ? 'text-fg' : 'font-mono text-muted'}`} data-tip={!view.title && view.summary.length > 60 ? view.summary : undefined}>
            {view.title ? (
              view.title
            ) : file ? (
              // Nằm trong nút của cả dòng nên chỉ là span; bàn phím: mở dòng ra rồi tới đường dẫn bên trong.
              <span
                className="hover:text-fg hover:underline"
                onClick={(e) => {
                  e.stopPropagation()
                  // Không mở được (đã xoá, ngoài workspace): bung dòng như bấm chỗ khác.
                  void openFilePath(scope.wsId, scope.agentId, file.path, file.line).then((ok) => ok || toggle())
                }}
              >
                {view.summary}
              </span>
            ) : (
              view.summary || '…'
            )}
          </span>
          {!!block.images?.length && !open && <Icon name="img" size={12} className="shrink-0 text-dim" />}
          {block.state === 'running' ? (
            <span className="sdot in" data-tip={t('chat.running')} />
          ) : stats && (stats.add || stats.del) ? (
            <DiffStat add={stats.add} del={stats.del} />
          ) : (
            result && <span className={`shrink-0 font-mono text-[11px] ${RESULT_TONE[result.tone]}`}>{result.text}</span>
          )}
        </button>
        {/* Chỉ bước mở tác vụ mới nghe state.tasks, bước thường không vẽ lại theo. */}
        {(agent || block.taskId || !!block.children?.length) && <TaskStatus block={block} root={root} />}
        {!open && errLine && <div className="truncate px-2.5 pb-1.5 pl-[34px] font-mono text-[11px] text-danger/80">{errLine}</div>}
        {/* Ảnh kết quả (chụp màn hình…) hiện ngay cả khi dòng đang gập: đó là thứ đáng xem nhất của bước. */}
        {!open && !!block.images?.length && (
          <div className="px-2.5 pb-1.5 pl-[34px] @max-[420px]/chat:pl-2.5">
            <ChatImages images={block.images} small />
          </div>
        )}
        {open && (
          <div className={`border-t border-line bg-panel ${depth > INDENT_MAX ? 'px-0.5 py-1.5' : 'p-2'}`}>
            <ToolDetailView detail={view.detail}>
              {!!block.children?.length && <SubagentView blocks={block.children} running={block.state === 'running'} root={root} />}
              {agent && !failed ? <AgentOutput block={block} /> : block.output ? <OutputBox text={block.output} truncated={block.truncated} error={failed} /> : null}
              {!!block.images?.length && <ChatImages images={block.images} />}
              {block.state === 'running' && !block.output && !block.children?.length && <div className="text-[11px] text-dim">{t('chat.tool.runningDots')}</div>}
            </ToolDetailView>
          </div>
        )}
      </div>
    )
  },
  (a, b) => a.root === b.root && blockEqual(a.block, b.block)
)
