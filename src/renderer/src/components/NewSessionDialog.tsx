import { useT } from '../i18n'
import { newSession, useNewSession } from '../store/session'
import { Button, Modal } from './Modal'

/** `/new` lúc agent còn đang làm: hỏi trước, vì việc dở dừng theo phiên cũ. */
export function NewSessionDialog(): React.JSX.Element | null {
  const t = useT()
  const ask = useNewSession((s) => s.ask)
  if (!ask) return null
  const close = (): void => {
    useNewSession.setState({ ask: null })
    ask.first?.failed?.()
  }
  return (
    <Modal
      title={t('agents.newSession.title')}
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
              useNewSession.setState({ ask: null })
              void newSession(ask.wsId, ask.agentId, ask.first, true)
            }}
          >
            {t('agents.newSession.ok')}
          </Button>
        </>
      }
    >
      <p className="text-[13px] leading-[1.6] text-muted">{ask.background ? t('agents.newSession.background', { count: ask.background }) : t('agents.newSession.busy')}</p>
    </Modal>
  )
}
