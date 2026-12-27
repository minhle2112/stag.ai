import type { EnNamespace } from '../types'
import type vi from '../vi/shell'

const en: EnNamespace<typeof vi> = {
  // Title bar
  'title.search': 'Search or run a command…',
  'title.minimize': 'Minimize',
  'title.restore': 'Restore',
  'title.maximize': 'Maximize',
  'title.close': 'Close',

  // Rail
  'nav.label': 'Navigation',
  'nav.new': 'New',
  'nav.newTip': 'New agent · Ctrl+Shift+N',
  'nav.search': 'Search',
  'nav.searchTip': 'Search or run a command · Ctrl+K',
  'nav.artifacts': 'Artifacts',
  'nav.vault': 'Vault',
  'rail.artifacts': 'Artifacts · what agents hand in for you to review · Ctrl+2',
  'rail.vault': 'Vault (memory) · Ctrl+3',
  'rail.log': 'Log & memory · Ctrl+4',
  'rail.pluginPage': '{page} · plugin {plugin}',
  'rail.settings': 'Settings · Ctrl+,',

  // Status bar
  'status.agentsTip': { one: '{count} agent · {running} running · {waiting} waiting for you', other: '{count} agents · {running} running · {waiting} waiting for you' },
  'status.running': '{count} running',
  'status.stopped': '{count} stopped',
  'status.waiting': '· {count} waiting for you',
  'status.locksTip': { one: '{count} scope lock held', other: '{count} scope locks held' },
  'status.locksTitle': 'SCOPE LOCKS HELD',
  'status.wholeProject': '(whole project)',
  'status.scopeSettings': 'Scope lock settings…',

  // App
  'app.noWorkspace': 'No workspace yet.',
  'app.newWorkspace': '+ New workspace',
  'app.pluginPageGone': "This plugin page can't be opened anymore (the plugin was removed, is off, or isn't running). See Settings → Plugins.",

  // Command palette (Ctrl+K)
  'palette.groupView': 'Views',
  'palette.groupAction': 'Actions',
  'palette.groupSettings': 'Settings',
  'palette.groupAgent': 'Agents',
  'palette.groupFile': 'Files',
  'palette.agents': 'Agents',
  'palette.artifacts': 'Artifacts',
  'palette.vault': 'Vault (memory)',
  'palette.log': 'Log & memory',
  'palette.newAgent': 'New agent',
  'palette.newProject': 'New project…',
  'palette.openProject': 'Open project {name}',
  'palette.broadcast': 'Broadcast to several agents…',
  'palette.toggleLayout': 'Switch cell layout (main on top / even split)',
  'palette.newWorkspace': 'New workspace…',
  'palette.toggleSidebar': 'Toggle sidebar',
  'palette.settings': 'Settings',
  'palette.toggleTheme': 'Toggle light / dark',
  'palette.theme': 'Appearance: {mode}',
  'palette.language': 'Language: {name}',
  'palette.empty': 'No results.',
  'palette.keyPick': '↑ ↓ select',
  'palette.keyRun': 'Enter run',
  'palette.keyClose': 'Esc close',
  'palette.keyPrefix': '@ agents · > commands',

  // Sidebar
  'side.removeAsk': 'Remove workspace "{name}" from the app?\n\nIts agents will be stopped and removed from the app. No files are deleted on disk (code, vault and agent notes stay as they are).',
  'side.switchWorkspace': 'Switch workspace · Ctrl+Shift+O',
  'side.waitingElsewhere': 'An agent is waiting for you in another workspace',
  'side.findWorkspace': 'Find workspace…',
  'side.noMatch': 'No match',
  'side.addProject': 'Project',
  'side.newAgentHere': 'New agent here',
  'side.createAgent': 'New agent',
  'side.splitProjects': 'Split into projects',
  'side.newWorkspace': 'New workspace',
  'side.pickFolder': '+ Pick a project folder to create a workspace',
  'side.waitingTip': { one: '{count} agent waiting for you', other: '{count} agents waiting for you' },
  'side.actions': 'Actions',
  'side.collapse': 'Collapse',
  'side.expand': 'Expand',
  'side.newProject': 'New project…',
  'side.openFolder': 'Open project folder',
  'side.removeWorkspace': 'Remove workspace from app…',
  'side.noAgents': 'No agents yet',
  'side.working': 'Working on: {title}',
  'side.lockedScope': 'Locked scope: {scope}',
  'side.noTask': 'No task yet',
  'side.cellClosed': 'Cell is closed · click to open',
  'side.dragHint': 'Drag to reorder · double-click to rename',
  'side.rootTip': "The workspace's root folder · agents here see every project",
  'side.monorepo': 'This repo has {folders}{more}. Split it into projects, each with its own team?',
  'side.monorepoMore': { one: ' and {count} more folder', other: ' and {count} more folders' },
  'side.later': 'Later'
}

export default en
