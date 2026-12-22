import type { EnNamespace } from '../types'
import type vi from '../vi/canvas'

const en: EnNamespace<typeof vi> = {
  // GridBoard
  'empty.noCells': 'No cells are open.',
  'empty.noAgents': 'This workspace has no agents yet.',
  'modeMain': 'Layout: main cell on top',
  'modeEven': 'Layout: even split top / bottom',
  'dropMain': 'Drop to make it the main cell',
  'dropSwap': 'Swap with {name}',
  'maximized': 'Maximized',
  'restore': 'Restore',
  'restoreTip': 'Esc / Ctrl+Shift+M'
}

export default en
