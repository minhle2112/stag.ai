import type { PlainKey } from '@shared/i18n'
import type { AgentKind } from '@shared/types'
import { useT } from '../../i18n'
import { useExternalAdapters } from '../../store/externalAdapters'
import { useSettings } from '../../store/settings'
import { KindCard } from './parts'

/** Một lựa chọn "Loại": adapter có sẵn, hoặc adapter ngoài (key `ext:<id>`). */
export interface KindOption {
  key: string
  kind: Exclude<AgentKind, 'terminal'>
  adapterId?: string
  label: string
  hint: string
}

const KINDS: Array<Omit<KindOption, 'hint'> & { hint: PlainKey }> = [
  { key: 'claude', kind: 'claude', label: 'Claude Code', hint: 'agents.create.hintClaude' },
  { key: 'codex', kind: 'codex', label: 'Codex', hint: 'agents.create.hintCodex' },
  { key: 'antigravity', kind: 'antigravity', label: 'Antigravity', hint: 'agents.create.hintAntigravity' }
]

/** Các loại agent đang bật ở Cài đặt → Adapter. Tắt hết thì vẫn trả về đủ loại có sẵn (không để chỗ chọn cụt). */
export function useKindOptions(): KindOption[] {
  const t = useT()
  const adapters = useSettings((s) => s.value.app.adapters)
  const external = useExternalAdapters((s) => s.items)
  const builtin: KindOption[] = KINDS.map((k) => ({ ...k, hint: t(k.hint) }))
  const all: KindOption[] = [
    ...builtin.filter((k) => adapters[k.kind as 'claude' | 'codex' | 'antigravity'].enabled),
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
  return all.length ? all : builtin
}

/** Lưới thẻ chọn loại: bước 1 của hộp tạo agent, và màn hình trống khi chưa mở ô nào. Terminal mở ở khung bên phải nên không có ở đây. */
export function KindPicker({
  kinds,
  chosen,
  focus,
  onPick
}: {
  kinds: KindOption[]
  /** Key của loại đang chọn (đánh dấu ✓). */
  chosen?: string
  /** Key của thẻ nhận focus khi hiện ra. */
  focus?: string
  onPick: (k: KindOption) => void
}): React.JSX.Element {
  const card = (k: KindOption, row: boolean): React.JSX.Element => (
    <KindCard key={k.key} kind={k.kind} label={k.label} hint={k.hint} row={row} chosen={k.key === chosen} autoFocus={k.key === focus} onPick={() => onPick(k)} />
  )
  return (
    <div className="@container/kinds w-full">
      <div className={`grid gap-3 ${kinds.length === 1 ? '' : kinds.length === 2 || kinds.length === 4 ? 'grid-cols-2' : 'grid-cols-3 @max-[380px]/kinds:grid-cols-2'}`}>
        {kinds.map((k) => card(k, kinds.length === 1))}
      </div>
    </div>
  )
}
