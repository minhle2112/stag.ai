import { useEffect, useState } from 'react'
import { CHUNG, monorepoCandidates, placeOf } from '@shared/projects'
import { agentKind, type Agent, type Project, type Workspace } from '@shared/types'
import { isCliKind } from '@shared/agentApi'
import { CLI_LABEL } from '../kinds'
import { leaves } from '../layout'
import { agentPlace, openAgent, useAgents } from '../store/agents'
import { groupDropAt, moveIndex } from '../store/agentOrder'
import { useBoard } from '../store/board'
import { useExternalAdapters } from '../store/externalAdapters'
import { useKeyTip } from '../store/hotkeys'
import { useUi } from '../store/ui'
import { useWorkspaces } from '../store/workspaces'
import { startNewWorkspace } from '../store/workspaceFlow'
import { useCompactFor } from '../store/settings'
import { contextView, needsYou, statusView, type StatusMark } from '../status'
import { useUnread } from '../store/unread'
import { AgentMenuPanel } from './AgentMenu'
import { Icon } from './Icon'
import { SidebarPluginLinks } from './PluginSlots'
import { RenameAgentDialog } from './RenameAgentDialog'
import { SideFoot, SideNav } from './shell/SideNav'
import { KindLogo } from './ui/KindLogo'
import { t, useT } from '../i18n'

const COLLAPSED_KEY = 'stag.sideCollapsed'
function readCollapsed(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]') as unknown
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

/**
 * Cột trái (độ rộng, cỡ chữ, font theo Claude Desktop, cao hết cửa sổ): Mới / Tìm kiếm,
 * rồi project và agent của workspace đang xem (chọn workspace ở thanh trên cùng), đáy là hàng icon Cài đặt / plugin / Nhật ký. Mỗi agent chỉ có tên + chấm trạng thái ở mép phải; % context và "⋯" hiện khi rê chuột.
 */
export function Sidebar(): React.JSX.Element {
  useT()
  const active = useWorkspaces((s) => s.items.find((w) => w.id === s.activeId))
  const none = useWorkspaces((s) => s.items.length === 0)

  return (
    <aside className="flex w-[272px] shrink-0 flex-col overflow-hidden border-r border-line bg-bg font-ui text-[14px] leading-5 side-ui">
      {/* Chỗ của bốn nút góc trên (App vẽ, đứng yên khi cột trượt đi). */}
      <div className="drag h-11 shrink-0" />
      <SideNav />

      <div className="mt-[18px] min-h-0 flex-1 overflow-y-auto pr-2.5 pb-2 pl-2">
        {active && <WorkspaceBody key={active.id} ws={active} />}
        {none && (
          <button
            onClick={() => void startNewWorkspace()}
            className="mt-2 w-full rounded-md border border-dashed border-line-2 px-3 py-3 text-left text-[12px] text-muted hover:border-line-3 hover:text-fg"
          >
            {t('shell.side.pickFolder')}
          </button>
        )}
      </div>
      <SidebarPluginLinks />
      <SideFoot />
    </aside>
  )
}

/** Project và agent của workspace đang xem. */
function WorkspaceBody({ ws }: { ws: Workspace }): React.JSX.Element | null {
  useT()
  const state = useAgents((s) => s.byWs[ws.id])
  const loadAgents = useAgents((s) => s.load)
  const loadBoard = useBoard((s) => s.load)
  const moveAgent = useAgents((s) => s.moveAgent)
  /** Nhóm đang thu gọn, khoá `<workspace>:<chỗ>` (nhớ qua các lần mở app). */
  const [collapsed, setCollapsed] = useState<string[]>(readCollapsed)
  /** Chỗ sẽ chèn agent đang kéo: trong nhóm `place`, trước dòng thứ `at` của nhóm (= số dòng của nhóm: cuối nhóm). */
  const [drop, setDrop] = useState<{ place: string; at: number } | null>(null)
  // Vạch thả chỉ vẽ trong nhóm đang thả (chỉ số trong mảng chung có thể rơi vào dòng của nhóm khác).
  const markFor = (place: string, j: number, n: number): 'before' | 'after' | null =>
    drop?.place !== place ? null : drop.at === j ? 'before' : drop.at === n && j === n - 1 ? 'after' : null

  useEffect(() => {
    if (!useAgents.getState().byWs[ws.id]) loadAgents(ws.id)
    if (!useBoard.getState().byWs[ws.id]) loadBoard(ws.id)
  }, [ws.id, loadAgents, loadBoard])

  const toggle = (place: string): void => {
    const key = `${ws.id}:${place}`
    setCollapsed((c) => {
      const next = c.includes(key) ? c.filter((x) => x !== key) : [...c, key]
      try {
        localStorage.setItem(COLLAPSED_KEY, JSON.stringify(next))
      } catch {
        // Không lưu được thì lần sau mở lại hết.
      }
      return next
    })
  }

  if (!state) return null
  const hasProjects = !!ws.projects?.length
  // Terminal sống ở khung bên phải, không nằm trong danh sách agent.
  const team = state.agents.filter((x) => agentKind(x) !== 'terminal')

  return (
    <div
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(null)
      }}
    >
      {groupsOf(ws, team).map((g, i, all) => {
        const ids = g.agents.map((a) => a.id)
        const closed = g.head && collapsed.includes(`${ws.id}:${g.place}`)
        return (
          // Nhóm trên đang mở thì cách ra; các nhóm thu gọn đứng sát nhau.
          <div key={g.place} className={`flex flex-col gap-0.5 ${!i ? '' : collapsed.includes(`${ws.id}:${all[i - 1].place}`) ? 'mt-1' : 'mt-[18px]'}`}>
            {g.head && <PlaceRow ws={ws} project={g.project} agents={g.agents} open={!closed} onToggle={() => toggle(g.place)} />}
            {!closed &&
              g.agents.map((a, j) => (
                <AgentRow
                  key={a.id}
                  ws={ws}
                  agent={a}
                  mark={markFor(g.place, j, ids.length)}
                  onDragOverRow={(after) => {
                    // Thả ngay tại chỗ cũ thì không đổi gì: không hiện vạch.
                    const at = rowDrag ? groupDropAt(ids, rowDrag.agentId, j, after) : null
                    setDrop(at === null ? null : { place: g.place, at })
                  }}
                  onDropRow={() => {
                    const drag = rowDrag
                    setDrop(null)
                    if (!drag || drag.wsId !== ws.id || drop?.place !== g.place) return
                    const index = moveIndex(state.agents.map((x) => x.id), ids, drag.agentId, drop.at)
                    if (index >= 0) moveAgent(ws.id, drag.agentId, index)
                  }}
                  onDragDone={() => setDrop(null)}
                />
              ))}
          </div>
        )
      })}

      {!team.length && !hasProjects && (
        <div className="flex flex-col items-center gap-2.5 px-3 pt-10 pb-2 text-center text-[12px] text-dim">
          <Icon name="bot" size="l" />
          {t('shell.side.noAgents')}
          <button
            type="button"
            onClick={() => {
              useUi.getState().setTab('agents')
              useUi.getState().setNewAgent({ wsId: ws.id })
            }}
            className="h-7 rounded-md border border-line-2 px-2.5 text-fg hover:bg-panel-2"
          >
            {t('shell.side.createAgent')}
          </button>
        </div>
      )}

      {!hasProjects && !ws.projectHintOff ? <MonorepoHint ws={ws} /> : <AddProjectRow wsId={ws.id} />}
    </div>
  )
}

/** Dòng mờ "+ Project" ở cuối danh sách. */
function AddProjectRow({ wsId }: { wsId: string }): React.JSX.Element {
  useT()
  const keyTip = useKeyTip()
  return (
    <button
      type="button"
      onClick={() => useUi.getState().setNewProject({ wsId })}
      data-tip={keyTip(t('shell.side.newProject'), 'newProject')}
      data-tip-side="right"
      className="mt-[18px] flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-dim hover:bg-panel-2 hover:text-fg"
    >
      <Icon name="plus" size={18} className="-mx-px" />
      {t('shell.side.addProject')}
    </button>
  )
}

/** Agent đang được kéo ở thanh bên (dataTransfer không đọc được lúc dragover nên giữ ở đây). */
let rowDrag: { wsId: string; agentId: string; place: string } | null = null
const ROW_MIME = 'application/x-stag-agent-row'

function AgentRow({
  ws,
  agent,
  mark,
  onDragOverRow,
  onDropRow,
  onDragDone
}: {
  ws: Workspace
  agent: Agent
  /** Vạch báo chỗ thả: trên hay dưới dòng này. */
  mark: 'before' | 'after' | null
  onDragOverRow: (after: boolean) => void
  onDropRow: () => void
  onDragDone: () => void
}): React.JSX.Element {
  useT()
  const state = useAgents((s) => s.byWs[ws.id])!
  const status = useBoard((s) => s.byWs[ws.id]?.statuses.find((x) => x.agentId === agent.id))
  const onAgentsTab = useUi((s) => s.tab === 'agents')
  const selected = onAgentsTab && state.focused === agent.id
  const [menu, setMenu] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const compact = useCompactFor(agent.id)
  const [dragging, setDragging] = useState(false)

  const running = !!state.running[agent.id]
  const starting = !!state.starting[agent.id]
  const place = agentPlace(ws.id, agent)
  const shown = leaves(place === state.place ? state.layout : (state.layouts[place] ?? state.layout)).includes(agent.id)
  const task = useBoard((s) => s.byWs[ws.id]?.tasks.find((t) => t.agentId === agent.id && t.status === 'open'))
  const kind = agentKind(agent)
  const extLabel = useExternalAdapters((s) => (kind === 'external' ? s.items.find((x) => x.manifest.id === agent.adapterId)?.manifest.label : undefined))
  const unread = useUnread((s) => !!s.ids[agent.id])
  const view = statusView(running, starting, status, kind, { unread, failed: !!state.errors[agent.id] })
  const ctx = running ? contextView(status, compact) : null

  const tip =
    `${agent.name}${agent.role ? ` · ${agent.role}` : ''}\n${isCliKind(kind) ? `${CLI_LABEL[kind]} · ` : extLabel ? `${extLabel} · ` : ''}${view.label}${ctx ? ` · ctx ${ctx.text}` : ''}` +
    (task ? `\n${t('shell.side.working', { title: task.title })}${task.scope ? `\n${t('shell.side.lockedScope', { scope: task.scope })}` : ''}` : `\n${t('shell.side.noTask')}`) +
    `${shown ? '' : `\n${t('shell.side.cellClosed')}`}\n${t('shell.side.dragHint')}`

  return (
    <div
      className="relative"
      onDragOver={(e) => {
        // Chỉ sắp xếp trong cùng workspace và cùng chỗ (agent không chuyển sang project khác).
        if (rowDrag?.wsId !== ws.id || rowDrag.place !== agentPlace(ws.id, agent)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        const r = e.currentTarget.getBoundingClientRect()
        onDragOverRow(e.clientY > r.top + r.height / 2)
      }}
      onDrop={(e) => {
        if (rowDrag?.wsId !== ws.id || rowDrag.place !== agentPlace(ws.id, agent)) return
        e.preventDefault()
        onDropRow()
      }}
    >
      {mark && <div className={`pointer-events-none absolute right-0 left-2 z-10 h-0.5 rounded bg-accent ${mark === 'before' ? '-top-px' : '-bottom-px'}`} />}
      <div
        draggable
        onDragStart={(e) => {
          rowDrag = { wsId: ws.id, agentId: agent.id, place: agentPlace(ws.id, agent) }
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData(ROW_MIME, agent.id)
          setMenu(false)
          setDragging(true)
        }}
        onDragEnd={() => {
          rowDrag = null
          setDragging(false)
          onDragDone()
        }}
        onClick={() => openAgent(ws.id, agent.id)}
        onDoubleClick={() => setRenaming(true)}
        data-tip={tip}
        data-tip-side="right"
        className={`group flex h-8 cursor-pointer items-center gap-2 rounded-lg px-2.5 hover:bg-panel-2 ${dragging ? 'opacity-40' : ''} ${
          selected ? 'bg-panel-3' : ''
        }`}
      >
        <span className={`flex shrink-0 ${shown || running ? '' : 'opacity-45'}`}>
          <KindLogo kind={kind} label={extLabel} />
        </span>
        <span className={`min-w-0 flex-1 truncate ${shown || running ? '' : 'text-dim'}`}>{agent.name}</span>
        {ctx && (
          // % context: bình thường chỉ hiện khi rê chuột; gần / quá ngưỡng tự nén thì luôn hiện.
          <span
            className={`shrink-0 font-mono text-[11px] tabular-nums ${ctx.tone === 'full' ? 'text-danger' : 'text-dim'} ${
              ctx.tone === 'normal' && !menu ? 'hidden group-hover:inline' : ''
            }`}
          >
            {ctx.text}
          </span>
        )}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            setMenu(!menu)
          }}
          aria-label={t('shell.side.actions')}
          data-tip={t('shell.side.actions')}
          className={`h-5 w-5 shrink-0 place-items-center rounded text-dim hover:bg-panel-3 hover:text-fg ${menu ? 'grid' : 'hidden group-hover:grid'}`}
        >
          <Icon name="more" size="s" />
        </button>
        {/* Chấm trạng thái luôn ở sát mép phải; % và "⋯" hiện bên trái nó khi rê chuột. */}
        <ReadDot agentId={agent.id} mark={view.mark} canUnread={running && status?.activity === 'waiting'} />
      </div>

      {menu && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setMenu(false)} />
          <AgentMenuPanel ws={ws} agent={agent} onClose={() => setMenu(false)} onRename={() => setRenaming(true)} className="absolute top-full right-0" />
        </>
      )}
      {renaming && <RenameAgentDialog wsId={ws.id} agentId={agent.id} onClose={() => setRenaming(false)} />}
    </div>
  )
}

/** Chấm ở cuối dòng agent. Như Claude Desktop: bấm chấm xanh dương = đã đọc, bấm vòng rỗng = đánh dấu chưa đọc. */
function ReadDot({ agentId, mark, canUnread }: { agentId: string; mark: StatusMark; canUnread: boolean }): React.JSX.Element {
  const t = useT()
  const dot = mark === 'er' ? <Icon name="alert" size={12} className="text-danger" /> : <span className={`sdot ${mark}`} />
  const box = 'grid h-[18px] w-[18px] shrink-0 place-items-center rounded'
  if (mark !== 'un' && !(mark === 'off' && canUnread)) return <span className={box}>{dot}</span>
  const label = mark === 'un' ? t('shell.side.markRead') : t('shell.side.markUnread')
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        useUnread.getState().mark(agentId, mark !== 'un')
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      aria-label={label}
      data-tip={label}
      className={box}
    >
      {dot}
    </button>
  )
}

/** Nhóm dòng ở thanh bên: không có project → một nhóm không đầu; có → Chung rồi từng project, mỗi nhóm có dòng đầu. */
function groupsOf(ws: Workspace, agents: Agent[]): Array<{ place: string; project: Project | null; agents: Agent[]; head: boolean }> {
  const projects = ws.projects ?? []
  if (!projects.length) return [{ place: CHUNG, project: null, agents, head: false }]
  return [{ id: CHUNG, project: null as Project | null }, ...projects.map((p) => ({ id: p.id, project: p as Project | null }))].map((g) => ({
    place: g.id,
    project: g.project,
    agents: agents.filter((a) => placeOf(ws, a) === g.id),
    head: true
  }))
}

/** Dòng đầu nhóm (Chung / project): bấm để mở tab đó trên lưới; mũi tên cạnh tên thu gọn / mở nhóm; "+" tạo agent ở đó. */
function PlaceRow({
  ws,
  project,
  agents,
  open,
  onToggle
}: {
  ws: Workspace
  project: Project | null
  agents: Agent[]
  open: boolean
  onToggle: () => void
}): React.JSX.Element {
  useT()
  const id = project?.id ?? CHUNG
  const state = useAgents((s) => s.byWs[ws.id])
  const statuses = useBoard((s) => s.byWs[ws.id]?.statuses)
  const onAgentsTab = useUi((s) => s.tab === 'agents')
  const current = onAgentsTab && state?.place === id
  const unreadIds = useUnread((s) => s.ids)
  // Nhóm đang thu gọn: một chấm cho trạng thái đáng chú ý nhất bên trong (như Claude Desktop). Mở ra thì từng dòng đã có chấm.
  const waiting = open ? 0 : agents.filter((a) => state?.running[a.id] && needsYou(statuses?.find((st) => st.agentId === a.id))).length
  const unread = !open && agents.some((a) => unreadIds[a.id])
  const show = (): void => {
    useUi.getState().setTab('agents')
    useAgents.getState().setPlace(ws.id, id)
  }
  return (
    <div
      onClick={show}
      data-tip={project ? `${project.folder}${project.goal ? `\n${project.goal}` : ''}` : t('shell.side.rootTip')}
      data-tip-side="right"
      className={`group flex h-8 cursor-pointer items-center gap-1 rounded-lg px-2.5 text-[12px] font-semibold hover:bg-panel-2 ${current ? 'text-fg' : 'text-dim'}`}
    >
      <span className="min-w-0 truncate">{project ? project.name : t('common.name.rootProject')}</span>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          onToggle()
        }}
        aria-label={open ? t('shell.side.collapse') : t('shell.side.expand')}
        aria-expanded={open}
        className="grid h-5 w-5 shrink-0 place-items-center rounded text-dim hover:bg-panel-3 hover:text-fg"
      >
        <Icon name="cd" size={12} className={`transition-transform ${open ? '' : '-rotate-90'}`} />
      </button>
      <span className="flex-1" />
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          show()
          useUi.getState().setNewAgent({ wsId: ws.id })
        }}
        data-tip={t('shell.side.newAgentHere')}
        aria-label={t('shell.side.newAgentHere')}
        className="invisible grid h-5 w-5 shrink-0 place-items-center rounded text-dim group-hover:visible hover:bg-panel-3 hover:text-fg"
      >
        <Icon name="plus" size="s" />
      </button>
      <span className="invisible w-4 shrink-0 text-center font-mono text-[11px] font-normal text-dim group-hover:visible">{agents.length}</span>
      {(waiting > 0 || unread) && (
        <span className="grid w-[18px] shrink-0 place-items-center">
          <span className={`sdot ${waiting ? 'wa' : 'un'}`} data-tip={waiting ? t('shell.side.waitingTip', { count: waiting }) : t('shell.side.unreadTip')} />
        </span>
      )}
    </div>
  )
}

/**
 * Gợi ý tách monorepo (`apps/*`, `packages/*` có package.json) thành project: một dòng gọn, "x" = tắt luôn cho
 * workspace này. Không có gì để gợi ý thì là dòng "+ Project" thường.
 */
function MonorepoHint({ ws }: { ws: Workspace }): React.JSX.Element {
  useT()
  const [found, setFound] = useState<string[]>([])
  useEffect(() => {
    let alive = true
    window.stag.project
      .folders(ws.id)
      .then((f) => alive && setFound(monorepoCandidates(f)))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [ws.id])
  if (found.length < 2) return <AddProjectRow wsId={ws.id} />
  const shown = found.slice(0, 3)
  const tip = t('shell.side.monorepo', {
    folders: shown.join(', '),
    more: found.length > shown.length ? t('shell.side.monorepoMore', { count: found.length - shown.length }) : ''
  })
  return (
    <div className="mt-[18px] flex h-8 items-center rounded-lg text-muted hover:bg-panel-2">
      <button
        type="button"
        onClick={() => useUi.getState().setNewProject({ wsId: ws.id, folder: found[0] })}
        data-tip={tip}
        data-tip-side="right"
        className="flex h-full min-w-0 flex-1 items-center gap-2.5 px-2.5 text-left hover:text-fg"
      >
        <span className="flex shrink-0 text-accent">
          <Icon name="spark" size="s" />
        </span>
        <span className="min-w-0 truncate">{t('shell.side.splitProjects')}</span>
      </button>
      <button
        type="button"
        onClick={() => void window.stag.project.hideHint(ws.id).then((w) => useWorkspaces.getState().replace(w))}
        data-tip={t('shell.side.later')}
        aria-label={t('shell.side.later')}
        className="mr-1 grid h-5 w-5 shrink-0 place-items-center rounded text-dim hover:bg-panel-3 hover:text-fg"
      >
        <Icon name="x" size="s" />
      </button>
    </div>
  )
}
