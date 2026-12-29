import type { EnNamespace } from '../types'
import type vi from '../vi/composer'

const en: EnNamespace<typeof vi> = {
  'menu.keys': '↑↓ select · Enter insert · Esc close',

  'slash.title': 'Commands',
  'slash.filter': 'Type to filter',
  'slash.skills': 'Skills',
  'slash.allSkills': 'All skills',
  'slash.allCommands': 'All commands',
  'slash.plugins': 'Plugins',
  'slash.compact': 'Compact session',
  'slash.newTip': 'Clear this chat and start a new session · /new <task> starts it with a task',
  'slash.btw': 'Side chat',
  'slash.btwTip': 'Ask in the side panel without interrupting the agent',
  'slash.btwHint': '[question]',
  'slash.loading': 'Loading commands…',
  'slash.empty': 'No matching command. Enter still sends this as a message.',

  'at.title': 'Mention',
  'at.files': 'Project files',
  'at.loading': 'Reading the file list…',
  'at.noFile': 'No matching file',
  'at.empty': 'No matching file or window',

  'placeholder': 'Type / for commands',
  'plus.tip': 'Add to message',
  'plus.attach': 'Add files or photos',
  'plus.folder': 'Add folder',
  'plus.slash': 'Slash commands',
  'folder.failed': 'Could not add the folder: {error}',

  'attach.readFailed': "Couldn't read {name}",
  'attach.pdfTooBig': 'PDFs in one message can be up to {size} MB',
  'attach.noPath': "Couldn't get the path of this file",
  'attach.remove': 'Remove file',
  'drop': 'Drop here to attach',
  'quote.remove': 'Remove quote',

  'model.title': 'Model',
  'model.default': 'Default',
  'model.more': 'More models',
  'perm.title': 'Permission mode',
  'model.settings': 'Model settings…',
  'effort.title': 'Thinking effort',
}

export default en
