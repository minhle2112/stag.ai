import type { EnNamespace } from '../types'
import type vi from '../vi/chatView'

const en: EnNamespace<typeof vi> = {
  // Slash command results
  'cmd.unavailable': '/{name} needs a terminal, so it can’t run here',
  'cmd.unavailableAny': 'This command needs a terminal, so it can’t run here',
  'cmd.result': 'Command result',
  'cmd.done': 'Finished',

  // Context compaction marker
  'compact.manual': 'Context compacted',
  'compact.auto': 'Context compacted automatically',
  'compact.change': '{from} → {to} tokens',
  'compact.from': 'from {from} tokens',
  'compact.running': 'Compacting context…',

  // View modes
  'mode.title': 'View',
  'mode.tip': 'View: {mode}',
  'mode.normal': 'Normal',
  'mode.normalHint': 'Steps grouped, thinking hidden',
  'mode.thinking': 'Thinking',
  'mode.thinkingHint': 'Thinking shown, steps still grouped',
  'mode.verbose': 'Verbose',
  'mode.verboseHint': 'Everything open: input and output of each step',

  // Quote, copy
  'quote': 'Quote',
  'copyMessage': 'Copy this message',
  'copyResult': 'Copy output',

  // Images
  'image.open': 'View larger',
  'image.viewer': 'Image viewer',
  'image.prev': 'Previous image',
  'image.next': 'Next image',

  // Subagents / background tasks
  'agent.inside': 'Inner steps',
  'agent.earlier': { one: 'Show {count} earlier entry', other: 'Show {count} earlier entries' },
  'agent.report': 'Result',
  'agent.raw': 'Raw output',
  'agent.working': 'Working…',
  'agent.background': 'Running in background',
  'agent.failed': 'Failed',
  'agent.stopped': 'Stopped',
  'agent.tools': { one: '{count} tool call', other: '{count} tool calls' },
  'agent.tokens': '{n} tokens',

  // Antigravity-only tools
  'tool.listDir': 'List folder',
  'tool.image': 'Generate image',
  'tool.message': 'Message subagent',
  'tool.task': 'Check background task',
  'tool.subagents': 'Manage subagents',
  'tool.workflow': 'Run workflow',
  'tool.schedule': 'Schedule',
  'tool.browser': 'Use browser',

  // Other
  'unknown': 'Unknown content: {name}',
  'inPath': 'in {path}',

  // Dynamic workflow card
  'workflow.title': 'Dynamic workflow',
  'workflow.starting': 'Starting workflow',
  'workflow.ran': 'Ran workflow',
  'workflow.ranFailed': 'Workflow failed',
  'workflow.ranStopped': 'Stopped workflow',
  'workflow.dots': '{done} of {total} agents done, {running} running, {failed} failed',
  'workflow.count.running': '{count} running',
  'workflow.count.failed': '{count} failed',
  'workflow.count.queued': '{count} queued',
  'workflow.count.done': '{count} done',
  'workflow.count.stopped': '{count} stopped',
  'workflow.col.agent': 'Agent',
  'workflow.col.tokens': 'Tokens',
  'workflow.col.time': 'Time',
  'workflow.state.queued': 'queued',
  'workflow.state.running': 'running',
  'workflow.state.done': 'done',
  'workflow.state.failed': 'failed',
  'workflow.state.stopped': 'stopped',
  'workflow.agents': { one: '{count} agent', other: '{count} agents' },
  'workflow.moreAgents': { one: '{count} more agent', other: '{count} more agents' },
  'workflow.noPhase': 'Other agents',
  'workflow.stop': 'Stop workflow',
  'workflow.script': 'Script'
}

export default en
