import { useEffect, useState } from 'react'
import { agentNameProblem, sameAgentName } from '@shared/agentName'
import { MODEL_RE } from '@shared/settings'
import type { AdapterModel, AgentCell, AgentKind, PermissionMode } from '@shared/types'
import { permissionModes } from '../permissionModes'
import { useExternalAdapters } from '../store/externalAdapters'
import { useSettings } from '../store/settings'
import { Icon } from './Icon'
import { Button, Modal } from './Modal'
import { Seg } from './ui/Seg'
import { tx, useT } from '../i18n'
import type { PlainKey } from '@shared/i18n'

const ROLES = ['Lead', 'Dev', 'QA', 'Docs']

/** Một lựa chọn "Loại": adapter có sẵn, hoặc adapter ngoài (key `ext:<id>`). */
interface KindOption {
  key: string
  kind: AgentKind
  adapterId?: string
  label: string
  hint: string
}

const KINDS: Array<Omit<KindOption, 'hint'> & { hint: PlainKey }> = [
  { key: 'claude', kind: 'claude', label: 'Claude Code', hint: 'agents.create.hintClaude' },
  { key: 'codex', kind: 'codex', label: 'Codex', hint: 'agents.create.hintCodex' },
  { key: 'antigravity', kind: 'antigravity', label: 'Antigravity', hint: 'agents.create.hintAntigravity' },
  { key: 'terminal', kind: 'terminal', label: 'Terminal', hint: 'agents.create.hintTerminal' }
]

interface Props {
  /** Loại chọn sẵn khi mở hộp thoại (mặc định: loại đầu tiên đang bật). */
  initialKind?: AgentKind
  /** Tên gợi ý theo loại ô ("Agent 3", "Terminal 1"). */
  suggestName: (kind: AgentKind) => string
  /** Tên các agent đã có trong workspace, để báo trùng ngay khi gõ. */
  takenNames: string[]
  /** Workspace có project: agent mới thuộc chỗ này (project, `folder` = thư mục; Chung = folder null). */
  where?: { name: string; folder: string | null }
  onCancel: () => void
  onSubmit: (v: {
    kind: AgentKind
    adapterId?: string
    name: string
    role: string
    permissionMode: PermissionMode
    cell?: AgentCell
    model?: string
    effort?: string
    firstTask?: string
    scope?: string
  }) => Promise<void>
}

const EFFORT_LABEL: Record<string, PlainKey> = {
  minimal: 'agents.effort.minimal',
  low: 'agents.effort.low',
  medium: 'agents.effort.medium',
  high: 'agents.effort.high',
  xhigh: 'agents.effort.xhigh',
  max: 'agents.effort.max',
  ultra: 'agents.effort.ultra'
}
const FALLBACK_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']

const FIELD = 'w-full rounded-md border border-line-2 bg-bg px-2 py-1.5 outline-none focus:border-accent'

export function CreateAgentDialog({ initialKind, suggestName, takenNames, where, onCancel, onSubmit }: Props): React.JSX.Element {
  const t = useT()
  const adapters = useSettings((s) => s.value.app.adapters)
  const builtin: KindOption[] = KINDS.map((k) => ({ ...k, hint: t(k.hint) }))
  const external = useExternalAdapters((s) => s.items)
  // Adapter tắt ở Cài đặt → Adapter không hiện ở đây. Tắt hết thì vẫn hiện đủ (không để hộp này cụt).
  const all: KindOption[] = [
    ...builtin.filter((k) => adapters[k.kind as 'claude' | 'codex' | 'antigravity' | 'terminal'].enabled),
    ...external
      .filter((a) => a.enabled)
      .map((a) => ({
        key: `ext:${a.manifest.id}`,
        kind: 'external' as const,
        adapterId: a.manifest.id,
        label: a.manifest.label,
        hint: a.manifest.description || t('agents.create.hintExternal')
      }))
  ]
  const kinds = all.length ? all : builtin
  const first = (initialKind ? kinds.find((k) => k.kind === initialKind) : undefined) ?? kinds[0]
  const [key, setKey] = useState(first.key)
  const opt = kinds.find((k) => k.key === key) ?? kinds[0]
  const kind = opt.kind
  const [name, setName] = useState(suggestName(first.kind))
  const terminal = kind === 'terminal'
  const [role, setRole] = useState('')
  const defaultMode = (k: AgentKind): PermissionMode => (k === 'claude' || k === 'codex' || k === 'antigravity' ? adapters[k].defaultPermission : 'default')
  const [mode, setMode] = useState<PermissionMode>(defaultMode(first.kind))
  const [cell, setCell] = useState<AgentCell>('cli')
  const [firstTask, setFirstTask] = useState('')
  const [more, setMore] = useState(false)
  const [model, setModel] = useState('')
  const [effort, setEffort] = useState('')
  const [scope, setScope] = useState('')
  const [models, setModels] = useState<AdapterModel[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const cli = kind === 'claude' || kind === 'codex' || kind === 'antigravity'
  // Ô chat: chỉ Claude Code và Codex (Antigravity chỉ có ô CLI).
  const chatable = kind === 'claude' || kind === 'codex'
  // Gợi ý model / effort của adapter (chạy CLI hỏi danh sách; lỗi thì để ô nhập tay).
  useEffect(() => {
    if (!cli || !more) return
    let alive = true
    window.stag.settings
      .checkAdapter(kind as 'claude' | 'codex' | 'antigravity')
      .then((st) => alive && setModels(st.models))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [cli, kind, more])

  const trimmed = name.trim()
  const problem =
    agentNameProblem(trimmed) ??
    (takenNames.some((n) => sameAgentName(n, trimmed)) ? t('agents.name.taken', { name: trimmed }) : null)
  const modelBad = !MODEL_RE.test(model.trim())
  const modelInfo = models.find((m) => m.id === model.trim())
  const efforts = modelInfo?.efforts.length ? modelInfo.efforts : models.length ? [...new Set(models.flatMap((m) => m.efforts))] : FALLBACK_EFFORTS

  async function submit(): Promise<void> {
    if (busy || problem || modelBad) return
    setBusy(true)
    setError(null)
    try {
      await onSubmit({
        kind,
        adapterId: opt.adapterId,
        name: trimmed,
        role: role.trim(),
        permissionMode: mode,
        ...(chatable && cell === 'chat' ? { cell } : {}),
        ...(cli && model.trim() ? { model: model.trim() } : {}),
        ...(cli && effort ? { effort } : {}),
        ...(!terminal && firstTask.trim() ? { firstTask: firstTask.trim() } : {}),
        ...(!terminal && scope.trim() ? { scope: scope.trim() } : {})
      })
    } catch (e) {
      setError(String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
      setBusy(false)
    }
  }

  return (
    <Modal
      title={`${terminal ? t('agents.create.titleTerminal') : t('agents.create.titleAgent')}${where ? ` · ${where.name}` : ''}`}
      width="w-[520px]"
      onClose={busy ? undefined : onCancel}
      footer={
        <>
          <Button onClick={onCancel} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button primary onClick={submit} disabled={busy || !!problem || modelBad}>
            {busy ? t('agents.create.creating') : terminal ? t('agents.create.okTerminal') : t('agents.create.okAgent')}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <Label text={t('agents.req.kind')}>
          <div
            role="radiogroup"
            aria-label={t('agents.req.kind')}
            className={`grid gap-1.5 ${kinds.length === 1 ? 'grid-cols-1' : kinds.length === 2 || kinds.length === 4 ? 'grid-cols-2' : 'grid-cols-3'}`}
          >
            {kinds.map((k) => (
              <button
                type="button"
                role="radio"
                aria-checked={key === k.key}
                key={k.key}
                title={k.hint}
                onClick={() => {
                  // Tên còn là tên gợi ý của loại cũ thì đổi theo loại mới.
                  if (name === suggestName(kind)) setName(suggestName(k.kind))
                  if (k.key !== key) setMode(defaultMode(k.kind))
                  setKey(k.key)
                }}
                className={`rounded-md border px-2 py-1.5 text-left ${
                  key === k.key ? 'border-accent bg-accent/10' : 'border-line bg-panel-2 hover:border-accent/50'
                }`}
              >
                <div>{k.label}</div>
                <div className="text-[11px] text-muted">{k.hint}</div>
              </button>
            ))}
          </div>
        </Label>
        <Label text={terminal ? t('agents.create.nameTerminal') : t('agents.create.nameAgent')}>
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-md border border-line-2 bg-bg px-2 py-1.5 outline-none focus:border-accent"
          />
          {problem && trimmed !== '' && <div className="mt-1.5 text-[12px] text-danger">{problem}</div>}
        </Label>
        {!terminal && (
          <>
            <Label text={t('agents.create.role')}>
              <input
                value={role}
                onChange={(e) => setRole(e.target.value)}
                placeholder={t('agents.create.rolePlaceholder')}
                className="w-full rounded-md border border-line-2 bg-bg px-2 py-1.5 outline-none focus:border-accent"
              />
              <div className="mt-1.5 flex gap-1.5">
                {ROLES.map((r) => (
                  <button
                    type="button"
                    key={r}
                    onClick={() => setRole(r)}
                    aria-pressed={role === r}
                    className={`rounded px-2 py-0.5 text-[12px] ${role === r ? 'bg-accent/15 text-accent-text ring-1 ring-accent/40' : 'bg-panel-2 text-muted hover:text-fg'}`}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </Label>
            {kind !== 'external' && (
            <Label text={t('agents.req.permission')}>
              <div className="space-y-1">
                {permissionModes(kind).map((m) => (
                  <label key={m.id} className="flex cursor-pointer items-start gap-2 rounded-md px-1 py-1 hover:bg-panel-2">
                    <input type="radio" name="create-agent-permission" checked={mode === m.id} onChange={() => setMode(m.id)} className="mt-0.5" />
                    <span>
                      {m.label} <span className="text-[12px] text-muted">— {m.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
            </Label>
            )}
            {chatable && (
              <Label text={t('agents.create.cellUi')}>
                <div className="flex items-center gap-3">
                  <Seg
                    value={cell}
                    onChange={setCell}
                    options={[
                      { value: 'cli', label: 'CLI (terminal)' },
                      { value: 'chat', label: 'Chat' }
                    ]}
                  />
                  <span className="text-[12px] text-muted">
                    {cell === 'chat' ? t('agents.create.cellChatHint') : t('agents.create.cellCliHint', { cli: kind === 'codex' ? 'Codex' : 'Claude Code' })}
                  </span>
                </div>
              </Label>
            )}
            <Label text={t('agents.create.firstTask')}>
              <textarea
                value={firstTask}
                onChange={(e) => setFirstTask(e.target.value)}
                rows={2}
                placeholder={t('agents.create.firstTaskPlaceholder')}
                className={`${FIELD} resize-none`}
              />
              <div className="mt-1 text-[12px] text-muted">{t('agents.create.firstTaskHint')}</div>
            </Label>
            <button
              type="button"
              onClick={() => setMore((v) => !v)}
              className="mb-3 flex items-center gap-1.5 text-[12px] text-muted hover:text-fg"
              aria-expanded={more}
            >
              <span className={more ? 'rotate-90' : ''}>
                <Icon name="cr" size="s" />
              </span>
              {t('agents.create.more')}
            </button>
            {more && (
              <div className="mb-4 space-y-3 rounded-md border border-line bg-bg p-3">
                {cli && (
                  <>
                    <Label text="Model" compact>
                      <input
                        list="create-agent-models"
                        value={model}
                        onChange={(e) => setModel(e.target.value)}
                        placeholder={t('agents.create.modelPlaceholder')}
                        className={`${FIELD} font-mono text-[12px] ${modelBad ? 'border-danger/60' : ''}`}
                      />
                      <datalist id="create-agent-models">
                        {models.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                          </option>
                        ))}
                      </datalist>
                      {modelBad && <div className="mt-1 text-[12px] text-danger">{t('agents.create.modelBad')}</div>}
                    </Label>
                    <Label text={t('agents.req.effort')} compact>
                      <select value={effort} onChange={(e) => setEffort(e.target.value)} className={FIELD}>
                        <option value="">{t('agents.create.effortDefault')}</option>
                        {efforts.map((e) => (
                          <option key={e} value={e}>
                            {EFFORT_LABEL[e] ? `${t(EFFORT_LABEL[e])} (${e})` : e}
                          </option>
                        ))}
                      </select>
                    </Label>
                  </>
                )}
                <Label text={t('agents.create.scope')} compact>
                  <input
                    value={scope}
                    onChange={(e) => setScope(e.target.value)}
                    placeholder={t('agents.create.scopePlaceholder')}
                    className={`${FIELD} font-mono text-[12px]`}
                  />
                  <div className="mt-1 text-[12px] text-muted">{t('agents.create.scopeHint')}</div>
                </Label>
              </div>
            )}
          </>
        )}
        {terminal ? (
          <p className="text-[12px] text-muted">{t('agents.create.terminalNote')}</p>
        ) : (
          <p className="text-[12px] text-muted">{tx('agents.create.agentNote', { path: <code>60 Agents/{trimmed || '…'}.md</code> })}</p>
        )}
        {where && (
          <p className="mt-2 text-[12px] text-muted">
            {where.folder
              ? tx('agents.create.whereProject', { name: <b className="text-fg">{where.name}</b>, folder: <code>{where.folder}</code> })
              : tx('agents.create.whereRoot', { root: <b className="text-fg">{t('common.name.rootProject')}</b> })}
          </p>
        )}
        {error && <div className="mt-3 rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-danger-text">{error}</div>}
        <button type="submit" className="sr-only" tabIndex={-1} aria-hidden />
      </form>
    </Modal>
  )
}

function Label({ text, children, compact }: { text: string; children: React.ReactNode; compact?: boolean }): React.JSX.Element {
  return (
    <div className={compact ? '' : 'mb-4'}>
      <div className="mb-1.5 text-[11px] uppercase tracking-wider text-muted">{text}</div>
      {children}
    </div>
  )
}
