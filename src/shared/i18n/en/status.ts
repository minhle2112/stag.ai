import type { EnNamespace } from '../types'
import type vi from '../vi/status'

const en: EnNamespace<typeof vi> = {
  'wait.turn': 'waiting for your reply',
  'wait.permission': 'needs your permission',
  'wait.question': 'asking you',
  'wait.idle': 'waiting for you for a while',
  'wait.interrupted': 'you interrupted',
  'terminal.opening': 'opening terminal',
  'terminal.closed': 'terminal closed',
  'terminal.open': 'terminal',
  'session.opening': 'opening session',
  'session.stopped': 'session stopped',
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
