import { useEffect, useRef, useState } from 'react'
import { agentNameProblem, sameAgentName } from '@shared/agentName'
import { isCliKind } from '@shared/agentApi'
import { MODEL_RE } from '@shared/settings'
import type { AdapterStatus, AgentKind, CliAdapterId, PermissionMode } from '@shared/types'
import { useSettings } from '../store/settings'
import { KindPicker, useKindOptions, type KindOption } from './createAgent/KindPicker'
import { Field, FIELD, Stepper } from './createAgent/parts'
import { Icon } from './Icon'
import { Button, Modal } from './Modal'
import { AgentAvatar } from './ui/AgentAvatar'
import { KindLogo } from './ui/KindLogo'
import { useT } from '../i18n'

const ROLES = ['Lead', 'Dev', 'QA', 'Docs']

interface Props {
  workspaceId: string
  /** Loại chọn sẵn khi mở hộp thoại: vào thẳng bước 2 (thẻ loại ở màn hình trống, "Terminal mới"). */
  initialKind?: AgentKind
  /** Kèm `initialKind: 'external'`: adapter ngoài nào. */
  initialAdapterId?: string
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
    model?: string
    firstTask?: string
  }) => Promise<void>
}

/** Bước: 0 = chọn loại, 1 = tên, kiểu ô, model, 2 = vai trò + việc đầu tiên, không bắt buộc. */
type Step = 0 | 1 | 2

/** Bấm chuột trong chừng này (ms) sau khi mở hộp / đổi bước là cú thứ hai của nhấp đúp: bỏ qua. */
const SETTLE_MS = 500

export function CreateAgentDialog({ workspaceId, initialKind, initialAdapterId, suggestName, takenNames, where, onCancel, onSubmit }: Props): React.JSX.Element {
  const t = useT()
  const adapters = useSettings((s) => s.value.app.adapters)
  const kinds = useKindOptions()
  const preset = initialKind ? kinds.find((k) => k.kind === initialKind && k.adapterId === initialAdapterId) : undefined
  const first = preset ?? kinds[0]
  // Đã biết loại (mở sẵn, hoặc chỉ có một loại) thì bỏ qua bước chọn.
  const [step, setStep] = useState<Step>(preset || kinds.length === 1 ? 1 : 0)
  /** Đã chọn loại lần nào chưa (chưa thì bước 1 không đánh dấu thẻ nào). */
  const [picked, setPicked] = useState(!!preset || kinds.length === 1)
  const [key, setKey] = useState(first.key)
  const opt = kinds.find((k) => k.key === key) ?? kinds[0]
  const kind = opt.kind
  const [name, setName] = useState(suggestName(first.kind))
  const [role, setRole] = useState('')
  const [firstTask, setFirstTask] = useState('')
  const [model, setModel] = useState('')
  const [status, setStatus] = useState<AdapterStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const cli = isCliKind(kind)
  const last: Step = 2
  // Gợi ý model của adapter (chạy CLI hỏi danh sách; lỗi thì để ô nhập tay). Chỉ hỏi khi tới bước 2.
  const wantModels = cli && step === 1
  useEffect(() => {
    if (!wantModels) return
    let alive = true
    window.stag.settings
      .checkAdapter(kind as CliAdapterId)
      .then((st) => alive && setStatus(st))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [wantModels, kind])

  const trimmed = name.trim()
  const problem =
    agentNameProblem(trimmed) ??
    (takenNames.some((n) => sameAgentName(n, trimmed)) ? t('agents.name.taken', { name: trimmed }) : null)
  const modelBad = cli && !MODEL_RE.test(model.trim())
  const models = status?.models ?? []
  const whoBad = !!problem || modelBad

  // Hộp đổi cỡ theo bước nên cú bấm thứ hai của nhấp đúp có thể rơi vào nút tạo hoặc nền mờ (đóng hộp, mất chữ đã gõ).
  const movedAt = useRef(performance.now())
  const settled = (): boolean => performance.now() - movedAt.current > SETTLE_MS
  const click = (fn: () => void) => () => {
    if (settled()) fn()
  }

  function pick(k: KindOption): void {
    if (k.key !== key) {
      // Tên còn là tên gợi ý của loại cũ thì đổi theo loại mới. Model mỗi loại một danh sách → về mặc định.
      if (name === suggestName(kind)) setName(suggestName(k.kind))
      setModel('')
      setStatus(null)
      setKey(k.key)
    }
    setPicked(true)
    go(1)
  }

  function go(s: Step): void {
    setError(null)
    movedAt.current = performance.now()
    setStep(s)
  }

  async function submit(): Promise<void> {
    if (busy) return
    // Lỗi nằm ở bước khác (vd. tên vừa bị agent khác lấy): mở đúng bước đó.
    if (whoBad) return go(1)
    setBusy(true)
    setError(null)
    try {
      await onSubmit({
        kind,
        adapterId: opt.adapterId,
        name: trimmed,
        role: role.trim(),
        // Quyền theo mặc định của loại agent (Cài đặt → Adapter).
        permissionMode: isCliKind(kind) ? adapters[kind].defaultPermission : 'default',
        ...(cli && model.trim() ? { model: model.trim() } : {}),
        ...(firstTask.trim() ? { firstTask: firstTask.trim() } : {})
      })
    } catch (e) {
      setError(String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
      setBusy(false)
    }
  }

  function next(): void {
    if (step === last) void submit()
    else if (step === 1 && !whoBad) go(2)
  }

  const steps = [
    { label: picked ? opt.label : t('agents.req.kind'), icon: <KindLogo kind={kind} label={opt.label} /> },
    { label: t('agents.create.stepWho') },
    { label: t('agents.create.stepTask') }
  ]
  const create = busy ? t('agents.create.creating') : t('agents.create.okAgent')

  return (
    <Modal
      title={<span data-tip={where?.folder ?? undefined}>{`${t('agents.create.titleAgent')}${where ? ` · ${where.name}` : ''}`}</span>}
      width="w-[560px]"
      onClose={busy ? undefined : click(onCancel)}
      footer={
        <>
          {step > 0 && (
            <div className="mr-auto">
              <Button variant="ghost" onClick={click(() => go((step - 1) as Step))} disabled={busy}>
                <Icon name="al" size="s" />
                {t('common.back')}
              </Button>
            </div>
          )}
          {step === 0 && (
            <Button onClick={onCancel} disabled={busy}>
              {t('common.cancel')}
            </Button>
          )}
          {step === 1 && (
            <Button onClick={click(() => void submit())} disabled={busy || whoBad}>
              {busy ? t('agents.create.creating') : t('agents.create.now')}
            </Button>
          )}
          {step > 0 && (
            <Button primary onClick={click(next)} disabled={busy || (step === 1 && whoBad)}>
              {step === last ? create : t('common.next')}
              {step !== last && <Icon name="ar" size="s" />}
            </Button>
          )}
        </>
      }
    >
      <form
        className="px-2.5 pt-2 pb-2.5"
        onKeyDown={(e) => {
          // Giữ phím Enter không được chạy một mạch qua các bước rồi tạo luôn agent.
          if (e.key === 'Enter' && e.repeat && !(e.target instanceof HTMLTextAreaElement)) e.preventDefault()
        }}
        onSubmit={(e) => {
          e.preventDefault()
          next()
        }}
      >
        <Stepper steps={steps} current={step} disabled={busy} onGo={(i) => click(() => go(i as Step))()} />

        <fieldset
          key={step}
          className="mt-5 min-w-0 transition-[opacity,translate] duration-200 ease-out motion-reduce:transition-none starting:translate-y-1.5 starting:opacity-0"
        >
          {step === 0 && <KindPicker kinds={kinds} chosen={picked ? key : undefined} focus={key} onPick={(k) => click(() => pick(k))()} />}

          {step === 1 && (
            <div className="space-y-5">
              <Field label={t('agents.create.nameAgent')} error={trimmed !== '' ? problem : null}>
                <span className="flex items-center gap-3">
                  <AgentAvatar name={trimmed} size={36} />
                  <input autoFocus onFocus={(e) => e.target.select()} value={name} onChange={(e) => setName(e.target.value)} className={`${FIELD} h-9`} />
                </span>
              </Field>
              {cli && (
                <Field label="Model" error={modelBad ? t('agents.create.modelBad') : null}>
                  <input
                    list="create-agent-models"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder={t('agents.create.modelPlaceholder')}
                    className={`${FIELD} h-9 ${modelBad ? 'border-danger' : ''}`}
                  />
                  <datalist id="create-agent-models">
                    {models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </datalist>
                </Field>
              )}
            </div>
          )}

          {step === 2 && (
            <div className="space-y-5">
              <div>
                <Field label={t('agents.create.role')}>
                  <input autoFocus value={role} onChange={(e) => setRole(e.target.value)} placeholder={t('agents.create.rolePlaceholder')} className={`${FIELD} h-9`} />
                </Field>
                <div className="mt-2 flex gap-1.5">
                  {ROLES.map((r) => (
                    <button
                      type="button"
                      key={r}
                      onClick={() => setRole(role === r ? '' : r)}
                      aria-pressed={role === r}
                      className={`h-6 rounded-full border px-2.5 text-[12px] transition-colors ${
                        role === r ? 'border-accent bg-accent/10 font-medium text-accent-text' : 'border-line-2 text-muted hover:border-line-3 hover:text-fg'
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>
              <Field label={t('agents.create.firstTask')}>
                <textarea
                  value={firstTask}
                  onChange={(e) => setFirstTask(e.target.value)}
                  rows={3}
                  placeholder={t('agents.create.firstTaskPlaceholder')}
                  className={`${FIELD} resize-none py-2`}
                />
              </Field>
            </div>
          )}
        </fieldset>

        {error && (
          <div role="alert" ref={(el) => el?.scrollIntoView({ block: 'nearest' })} className="mt-4 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-danger-text">
            {error}
          </div>
        )}
        <button type="submit" className="sr-only" tabIndex={-1} aria-hidden />
      </form>
    </Modal>
  )
}
