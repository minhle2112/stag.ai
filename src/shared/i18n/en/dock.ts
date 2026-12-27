import type { EnNamespace } from '../types'
import type vi from '../vi/dock'

const en: EnNamespace<typeof vi> = {
  'changes': 'Changes',
  'browser': 'Browser',
  'files': 'Files',
  'terminal': 'Terminal',
  'computer': 'Computer',
  'add': 'New tab',
  'info': 'Session info',
  'toggle': 'Side panel',
  'ask.attach': 'Add to chat',
  'ask.ask': 'Ask agent',
  'ask.attachTo': "Add to {name}'s message box · Ctrl+L",
  'ask.placeholder': 'Ask about this or request a change…',
  'ask.send': 'Send to {name} · Enter',
  'ask.add': 'Add to chat',
  'ask.addTip': "Collect in {name}'s message box without sending · Ctrl+Enter",
  'ask.who': 'Which agent to ask',
  'ask.added': 'Added to {name}',
  'ask.sent': 'Sent to {name}',
  'ask.approval': '{name} is waiting for your approval, not sent',
  'ask.failed': "Couldn't add to {name}"
}

export default en
