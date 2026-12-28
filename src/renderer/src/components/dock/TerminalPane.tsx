import { useEffect, useRef } from 'react'
import type { Agent, Workspace } from '@shared/types'
import { useAgents } from '../../store/agents'
import { wantsFocus } from '../../store/dock'
import { attachTerminal, fitTerminal, focusTerminal } from '../../terminals'
import { StoppedPanel } from '../StoppedPanel'
import { VoicePanel } from '../VoicePanel'

/** Một terminal thường ở khung bên. Mở tab là shell chạy luôn; shell tự thoát thì hiện thẻ mở lại. */
export function TerminalPane({ ws, agent }: { ws: Workspace; agent: Agent }): React.JSX.Element {
  const host = useRef<HTMLDivElement>(null)
  const running = useAgents((s) => !!s.byWs[ws.id]?.running[agent.id])
  const starting = useAgents((s) => !!s.byWs[ws.id]?.starting[agent.id])
  const error = useAgents((s) => s.byWs[ws.id]?.errors[agent.id])
  const start = useAgents((s) => s.start)

  useEffect(() => {
    const el = host.current!
    // Gắn (và canh cỡ) trước khi mở shell: shell có ngay số cột / dòng thật.
    const detach = attachTerminal(agent.id, el)
    const ro = new ResizeObserver(() => fitTerminal(agent.id))
    ro.observe(el)
    // start() tự bỏ qua khi phiên đang chạy hoặc đang mở.
    if (!useAgents.getState().byWs[ws.id]?.errors[agent.id]) void start(ws.id, agent.id, false)
    if (wantsFocus(agent.id)) focusTerminal(agent.id)
    return () => {
      ro.disconnect()
      detach()
    }
  }, [ws.id, agent.id, start])

  return (
    <div data-zoom="chat" className="relative h-full bg-t-bg pt-1 pl-2" onClick={() => focusTerminal(agent.id)}>
      <div ref={host} className="h-full w-full overflow-hidden" />
      <VoicePanel agentId={agent.id} />
      {!running && !starting && (
        <StoppedPanel
          ws={ws}
          agent={agent}
          error={error}
          onStart={() => {
            void start(ws.id, agent.id, false)
            focusTerminal(agent.id)
          }}
        />
      )}
    </div>
  )
}
