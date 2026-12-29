import { useT } from '../i18n'
import { otherCell, toggleCell, useCellSwitch } from '../store/cellSwitch'
import type { Agent } from '@shared/types'
import { Icon } from './Icon'
import { Button, Modal } from './Modal'

/** Nút lặng ở góc trên phải ô (cạnh con mắt của ô Chat, ô CLI cũng ở đúng chỗ đó): đổi qua lại CLI ↔ Chat, giữ nguyên hội thoại. */
export function CellSwitchButton({ wsId, agent }: { wsId: string; agent: Agent }): React.JSX.Element {
  const t = useT()
  const waiting = useCellSwitch((s) => !!s.waiting[agent.id])
  const toChat = otherCell(agent) === 'chat'
  const tip = waiting ? t('agents.switch.waiting') : toChat ? t('agents.switch.toChat') : t('agents.switch.toCli')
  return (
    <button
      type="button"
      data-cell-switch
      data-tip={tip}
      aria-label={tip}
      onClick={(e) => {
        e.stopPropagation()
        toggleCell(wsId, agent.id)
      }}
      className={`absolute top-1.5 right-3 z-10 grid h-6 w-6 place-items-center rounded-md transition-opacity hover:bg-panel-3 hover:text-fg hover:opacity-100 focus-visible:opacity-100 ${waiting ? 'bg-panel-3 text-fg' : 'bg-panel text-dim opacity-60'}`}
    >
      {waiting ? <span className="sdot in" /> : <Icon name={toChat ? 'chat' : 'term'} size={14} />}
    </button>
  )
}

/** Hỏi trước khi đổi lúc còn việc chạy nền (chúng dừng theo phiên cũ). */
export function CellSwitchDialog(): React.JSX.Element | null {
  const t = useT()
  const ask = useCellSwitch((s) => s.confirm)
  if (!ask) return null
  const close = (): void => useCellSwitch.setState({ confirm: null })
  return (
    <Modal
      title={t('agents.switch.confirmTitle')}
      width="w-[440px]"
      onClose={close}
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button
            primary
            onClick={() => {
              close()
              toggleCell(ask.wsId, ask.agentId, true)
            }}
          >
            {t('agents.switch.confirmGo')}
          </Button>
        </>
      }
    >
      <p className="text-[13px] leading-[1.6] text-muted">{t('agents.switch.confirmBody', { count: ask.count })}</p>
    </Modal>
  )
}
