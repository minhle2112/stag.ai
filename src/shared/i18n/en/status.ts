import type { EnNamespace } from '../types'
import type vi from '../vi/status'

const en: EnNamespace<typeof vi> = {
  unread: 'unread response',
  'wait.turn': 'idle',
  'wait.permission': 'needs your permission',
  'wait.question': 'asking you',
  'wait.interrupted': 'you interrupted',
  'terminal.opening': 'opening terminal',
  'terminal.closed': 'terminal closed',
  'terminal.open': 'terminal',
  'session.opening': 'opening session',
  'session.stopped': 'session stopped',
  'session.asleep': 'asleep · click to continue',
  'session.failed': 'session error',
  'session.running': 'running',
  'session.starting': 'starting',
  'session.runningTool': 'running {tool}',
  'session.working': 'working',
  'ctx.compactAt': 'auto-compact at {tokens}',
  'ctx.unknownSize': 'Context: {used} tokens (window size unknown)',
  'ctx.known': 'Context: {used} / {size} tokens ({percent}%)',
  'ago.minutes': '{count} min',
  'ago.hours': { one: '{count} hr', other: '{count} hrs' },
  'ago.days': { one: '{count} day', other: '{count} days' }
}

export default en
