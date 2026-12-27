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
  'side.tab': 'Side chat · {name}',
  'side.tip': 'Side chat with {name}\nAsk without interrupting its work',
  'side.empty': "Ask about {name}'s conversation",
  'side.emptyHint': 'The side chat knows everything in the conversation up to your first question. {name} keeps working and does not see what you ask here.',
  'side.readOnly': 'Read-only',
  'side.readOnlyTip': 'Can read and search, but cannot change anything in the project',
  'side.fresh': 'New branch',
  'side.freshTip': 'Drop this chat and branch again from the main conversation as it is now',
  'side.placeholder': 'Ask {name} on the side…',
  'side.use': 'Add to main chat',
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
