import { useEffect, useState } from 'react'
import { parseTokens, resolveCompact, tokensText } from '@shared/settings'
import { useSettings } from '../../store/settings'
import { TokensInput } from '../ui/TokensInput'
import { ErrorBar, Row, SectionTitle, useSaveError } from './controls'
import { LevelBar, useLevel, type LevelKey } from './levels'
import { useT } from '../../i18n'

/** Cài đặt → Tự nén context: phiên agent tự compact ở bao nhiêu token (app → workspace → agent). */
export function CompactSection(): React.JSX.Element {
  const t = useT()
  const settings = useSettings((s) => s.value)
  const save = useSettings((s) => s.save)
  const saveOverrides = useSettings((s) => s.saveOverrides)
  const [level, setLevel] = useState<LevelKey>('app')
  const [error, run] = useSaveError()
  const { lvl, wsId, agentId } = useLevel(level)

  const own = lvl === 'ws' ? settings.workspaces[wsId!]?.compact : lvl === 'agent' ? settings.agents[agentId!]?.compact : settings.app.compact
  const parent = lvl === 'agent' ? resolveCompact(settings, wsId, null) : settings.app.compact.tokens
  const value = own?.tokens ?? parent

  const [text, setText] = useState(tokensText(value))
  useEffect(() => setText(tokensText(value)), [value, level])
  const parsed = parseTokens(text)

  /** null = theo cấp trên. */
  function set(tokens: number | null): void {
    if (lvl === 'app') run(save({ compact: { tokens: tokens ?? 0 } }))
    else run(saveOverrides(lvl === 'ws' ? 'workspace' : 'agent', lvl === 'ws' ? wsId! : agentId!, { compact: tokens === null ? null : { tokens } }))
  }

  return (
    <>
      <SectionTitle title={t('compact.title')} right={<LevelBar level={level} setLevel={setLevel} has={(o) => !!o?.compact} />} />
      <ErrorBar error={error} />
      <Row
        label={t('compact.at')}
        desc={t('compact.atTip')}
        override={lvl === 'app' ? undefined : { on: !!own, onReset: () => set(null), parent: tokensText(parent) || t('compact.default') }}
      >
        {parsed === null && <span className="text-[12px] text-danger-text">{t('compact.bad')}</span>}
        <TokensInput
          label={t('compact.at')}
          value={text}
          onChange={setText}
          bad={parsed === null}
          onCommit={() => {
            if (parsed === null) return
            setText(tokensText(parsed))
            if (parsed !== value) set(parsed)
          }}
          className="h-7 w-28 rounded-md border border-line-2 bg-bg px-2 font-mono text-[12px] outline-none focus:border-accent focus:ring-1 focus:ring-accent/50"
        />
      </Row>
    </>
  )
}
