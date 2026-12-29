import type { EnNamespace } from '../types'
import type vi from '../vi/chatPanels'

const en: EnNamespace<typeof vi> = {
  // ContextPopover
  'ctx.open': 'Click to see the context breakdown',
  'ctx.title': 'Session context',
  'ctx.loading': 'Measuring context…',
  'ctx.failed': 'Could not load context details',
  'ctx.total': '{used} / {max} tokens',
  'ctx.barLabel': '{pct} of context used: {parts}',
  'ctx.part': '{name}: {tokens} tokens ({pct})',
  'ctx.autoAt': 'Auto-compacts at {tokens} tokens',
  'ctx.byCategory': 'By category',
  'ctx.largest': 'Largest items',
  'ctx.deferred': 'not loaded',
  'ctx.deferredTip': 'Loaded only when needed, takes no context yet',
  'ctx.compact': 'Compact now',
  'ctx.compacting': 'Compacting…',
  'ctx.busyHint': 'Wait for the agent to finish first',
  'cat.systemPrompt': 'System prompt',
  'cat.systemTools': 'System tools',
  'cat.mcpTools': 'MCP tools',
  'cat.agents': 'Custom agents',
  'cat.memory': 'Memory files',
  'cat.skills': 'Skills',
  'cat.messages': 'Messages',
  'cat.buffer': 'Auto-compact buffer',
  'cat.free': 'Free space',
  'group.memory': 'Memory files',
  'group.mcp': 'MCP tools',
  'group.skills': 'Skills',
  'group.agents': 'Custom agents',

  // TasksBar
  'tasks.label': 'Background tasks',
  'tasks.sec.running': 'Running',
  'tasks.sec.finished': 'Finished',
  'tasks.running': { one: '{count} task running', other: '{count} tasks running' },
  'tasks.finished': { one: '{count} task finished', other: '{count} tasks finished' },
  'tasks.failed': '{count} failed',
  'tasks.dismissAll': 'Hide finished tasks',
  'tasks.dismiss': 'Hide {name}',
  'tasks.stop': 'Stop {name}',
  'tasks.stopping': 'Stopping…',
  'tasks.foreground': 'in this turn',
  'tasks.tokens': '{tokens} tokens',
  'tasks.tools': { one: '{count} tool use', other: '{count} tool uses' },
  'tasks.kind.agent': 'Subagent',
  'tasks.kind.shell': 'Background command',
  'tasks.kind.workflow': 'Workflow',
  'tasks.kind.other': 'Task',
  'tasks.status.running': 'running',
  'tasks.status.completed': 'done',
  'tasks.status.failed': 'failed',
  'tasks.status.stopped': 'stopped'
}

export default en
