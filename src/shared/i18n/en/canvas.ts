import type { EnNamespace } from '../types'
import type vi from '../vi/canvas'

const en: EnNamespace<typeof vi> = {
  // GridBoard
  'empty.noCells': 'No cells are open.',
  'empty.noAgents': 'This workspace has no agents yet.',
  'empty.noCellsHint': 'Click an agent in the sidebar to reopen its cell, or create a new one.',
  'empty.noAgentsHint': 'Create an agent to start working in this workspace.',
  'modeMain': 'Layout: main cell on top',
  'modeEven': 'Layout: even split top / bottom',
  'dropMain': 'Drop to make it the main cell',
  'dropSwap': 'Swap with {name}',
  'maximized': 'Maximized',
  'restore': 'Restore',
  'restoreTip': 'Esc / Ctrl+Shift+F',
  // Title bar
  'layoutMainTip': 'Main cell on top — click for an even split (Ctrl+Shift+G)',
  'layoutEvenTip': 'Even split — click to put one cell on top (Ctrl+Shift+G)',
  'addAgent': 'Agent',
  'addAgentTip': 'New agent (Ctrl+Shift+N)',
  'addMoreTip': 'New terminal, widgets…',
  'broadcastTip': 'Broadcast to several agents',
  'newAgent': 'New agent',
  'newTerminal': 'New terminal',
  'widgetOpenTip': 'Already open — click to go to its cell',
  'widgetPlaceTip': 'Open at the end of the grid',
  'widgetOpen': 'open',
  'widgets': 'Widgets',
  'noWidgets': 'No widgets yet — install plugins in Settings → Plugins.'
}

export default en
