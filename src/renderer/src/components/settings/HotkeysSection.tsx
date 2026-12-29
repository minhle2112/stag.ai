import { useEffect, useRef, useState } from 'react'
import { assignHotkey, bindings, chordLabel, chordOf, chordProblem, heldOf, HOTKEY_GROUPS, HOTKEY_IDS, HOTKEYS, type HotkeyId } from '@shared/hotkeys'
import type { PlainKey } from '@shared/i18n'
import { useT } from '../../i18n'
import { systemKeys, useHotkeys } from '../../store/hotkeys'
import { useSettings } from '../../store/settings'
import { useUi } from '../../store/ui'
import { ErrorBar, Group, Row, SectionTitle, SmallButton, useSaveError } from './controls'

const NAME = (id: HotkeyId): PlainKey => `hotkeys.a.${id}`
const DESC: Partial<Record<HotkeyId, PlainKey>> = { zoomReset: 'hotkeys.d.zoomReset', closeCell: 'hotkeys.d.closeCell', ask: 'hotkeys.d.ask' }
const KEY = 'inline-flex h-7 min-w-[92px] items-center justify-center rounded-md border px-2.5 font-mono text-[12px]'

/** Cài đặt → Phím tắt: bấm vào phím rồi nhấn tổ hợp mới, lưu ngay. Trùng phím lệnh khác thì hỏi trước khi lấy. */
export function HotkeysSection(): React.JSX.Element {
  const t = useT()
  const app = useSettings((s) => s.value.app)
  const save = useSettings((s) => s.save)
  const layout = useHotkeys((s) => s.layout)
  const openSettings = useUi((s) => s.openSettings)
  const [error, run] = useSaveError()
  /** Đang chờ phím mới cho lệnh này. */
  const [rec, setRec] = useState<HotkeyId | null>(null)
  const [held, setHeld] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [clash, setClash] = useState<{ id: HotkeyId; chord: string; other: HotkeyId } | null>(null)
  const custom = app.hotkeys
  const now = bindings(custom)
  const show = (chord: string): string => chordLabel(chord, layout)

  // Phím đặt ở mục khác (giọng nói, computer use): không lấy được ở đây, chỉ tới đó mà đổi.
  const system = systemKeys(app)
  const systemOf = (chord: string): string | null => {
    const k = chord && system.find((x) => x.chord === chord)
    return k ? t('hotkeys.problem.system', { key: show(chord), name: t(`hotkeys.s.${k.id}`) }) : null
  }

  const put = (id: HotkeyId, chord: string): void => {
    setClash(null)
    run(save({ hotkeys: assignHotkey(custom, id, chord) }))
  }
  /** Chọn `chord` cho `id`: đang là phím chính của lệnh khác thì hỏi. */
  const choose = (id: HotkeyId, chord: string): void => {
    setRec(null)
    const other = chord ? now.ids.get(chord) : undefined
    if (other && other !== id && now.keys[other] === chord) return setClash({ id, chord, other })
    if (chord !== now.keys[id]) put(id, chord)
  }

  const onPress = (e: KeyboardEvent): void => {
    e.preventDefault()
    e.stopImmediatePropagation()
    if (!rec || e.repeat) return
    const bare = !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey
    if (bare && e.key === 'Escape') return setRec(null)
    if (bare && (e.key === 'Backspace' || e.key === 'Delete')) return choose(rec, '')
    setHeld(heldOf(e))
    const chord = chordOf(e)
    if (!chord) return
    const why = chordProblem(chord)
    const taken = systemOf(chord)
    if (why) setProblem(t(why === 'modifier' ? 'hotkeys.problem.modifier' : 'hotkeys.problem.reserved', { key: show(chord) }))
    else if (taken) setProblem(taken)
    else choose(rec, chord)
  }
  const press = useRef(onPress)
  press.current = onPress

  useEffect(() => {
    if (!rec) return
    setHeld('')
    setProblem(null)
    useHotkeys.setState({ recording: true })
    const down = (e: KeyboardEvent): void => press.current(e)
    const up = (e: KeyboardEvent): void => setHeld(heldOf(e))
    const stop = (): void => setRec(null)
    const away = (e: PointerEvent): void => {
      if (!(e.target as Element).closest('[data-hotkey-rec]')) stop()
    }
    window.addEventListener('keydown', down, true)
    window.addEventListener('keyup', up, true)
    window.addEventListener('blur', stop)
    window.addEventListener('pointerdown', away, true)
    return () => {
      useHotkeys.setState({ recording: false })
      window.removeEventListener('keydown', down, true)
      window.removeEventListener('keyup', up, true)
      window.removeEventListener('blur', stop)
      window.removeEventListener('pointerdown', away, true)
    }
  }, [rec])

  const changed = HOTKEY_IDS.filter((id) => custom[id] !== undefined)

  return (
    <>
      <SectionTitle
        title={t('settings.nav.hotkeys')}
        desc={<>{t('hotkeys.desc')}</>}
        right={
          <SmallButton disabled={!changed.length} onClick={() => (setClash(null), run(save({ hotkeys: Object.fromEntries(changed.map((id) => [id, null])) })))}>
            {t('hotkeys.resetAll')}
          </SmallButton>
        }
      />
      <ErrorBar error={error} />

      {HOTKEY_GROUPS.map((g) => (
        <Group key={g} title={t(`hotkeys.group.${g}`)}>
          {HOTKEY_IDS.filter((id) => HOTKEYS[id].group === g).map((id) => {
            const on = rec === id
            const ask = clash?.id === id ? clash : null
            const name = t(NAME(id))
            const key = now.keys[id]
            return (
              <Row
                key={id}
                label={name}
                desc={DESC[id] && t(DESC[id])}
                sub={
                  ask ? (
                    <span
                      className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-fg"
                      onKeyDown={(e) => {
                        if (e.key !== 'Escape') return
                        e.stopPropagation()
                        setClash(null)
                      }}
                    >
                      <span role="alert">{t('hotkeys.clash', { key: show(ask.chord), name: t(NAME(ask.other)) })}</span>
                      <SmallButton variant="primary" onClick={() => put(id, ask.chord)}>
                        {t('hotkeys.clashOk')}
                      </SmallButton>
                      <SmallButton onClick={() => setClash(null)}>{t('common.cancel')}</SmallButton>
                    </span>
                  ) : on ? (
                    <span role="status" className={problem ? 'text-danger-text' : undefined}>
                      {problem ?? t('hotkeys.pressHint')}
                    </span>
                  ) : systemOf(key) ? (
                    <span className="text-danger-text">{systemOf(key)}</span>
                  ) : undefined
                }
              >
                {custom[id] !== undefined && !on && <SmallButton icon="ref" tip={t('hotkeys.reset', { key: show(HOTKEYS[id].key) })} onClick={() => choose(id, HOTKEYS[id].key)} />}
                <button
                  type="button"
                  {...(on ? { 'data-hotkey-rec': '' } : {})}
                  data-hotkey={id}
                  aria-label={`${t('hotkeys.change', { name })} (${key ? show(key) : t('hotkeys.none')})`}
                  onClick={() => {
                    setClash(null)
                    setRec(on ? null : id)
                  }}
                  className={`${KEY} ${on ? 'border-accent text-accent-text ring-1 ring-accent' : `border-line-2 bg-panel hover:border-line-3 hover:bg-panel-2 ${key ? 'text-fg' : 'text-dim'}`}`}
                >
                  {on ? held || t('hotkeys.press') : key ? show(key) : t('hotkeys.none')}
                </button>
              </Row>
            )
          })}
        </Group>
      ))}

      <Group title={t('hotkeys.group.system')}>
        {system.map((x) => (
          <Row key={x.id} label={t(`hotkeys.s.${x.id}`)}>
            <span className="font-mono text-[12px] text-muted">{show(x.chord)}</span>
            <SmallButton onClick={() => openSettings(x.section)}>{t('common.open')}</SmallButton>
          </Row>
        ))}
      </Group>
    </>
  )
}
