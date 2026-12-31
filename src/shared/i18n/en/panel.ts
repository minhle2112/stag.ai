import type { EnNamespace } from '../types'
import type vi from '../vi/panel'

const en: EnNamespace<typeof vi> = {
  // Changes
  'changes.none': 'No changes',
  'changes.noRepo': 'Not a git repository',
  'changes.noGit': 'Git is not installed',
  'changes.collapse': 'Collapse all',
  'changes.expand': 'Expand all',
  'changes.openFile': 'Open file',
  'changes.more': 'More files not shown',
  'changes.modified': 'Modified',
  'changes.added': 'Added',
  'changes.deleted': 'Deleted',
  'changes.renamed': 'Renamed',
  'changes.untracked': 'New file',
  'changes.conflict': 'Conflict',
  'diff.binary': 'Binary file',
  'diff.missing': 'File is gone',
  'diff.same': 'Same content',
  'diff.truncated': 'Truncated',
  'diff.more': 'Show more',

  // Info column
  'info.environment': 'Environment',
  'info.local': 'Local',
  'info.memory': 'Memory',
  'info.context': 'Context',
  'info.compact': 'Auto-compact',
  'info.connectors': 'Connectors',
  'info.connectorSettings': 'Connector settings',
  'info.mcp.pending': 'connecting',
  'info.mcp.failed': 'failed',
  'info.mcp.needsAuth': 'needs sign-in',
  'info.mcp.disabled': 'off in Claude Code',
  'info.mcp.waiting': 'Applies when the agent is idle. The session reopens by itself and keeps the conversation.',
  'info.plugins': 'Plugins',

  // Share
  'share.title': 'Share',
  'share.copy': 'Copy conversation',
  'share.file': 'Save as file…'
}

export default en
