import { describe, expect, it } from 'vitest'
import type { AgentStatus } from '@shared/types'
import type { ChatState } from '@shared/chat'
import { holdAfterTool, idleSince, pickSleeper, SLEEP_IDLE_LOW_MS, SLEEP_IDLE_MS, sleepCap } from './idleSleep'

const NOW = Date.parse('2026-12-31T12:00:00Z')
const st = (s: Partial<AgentStatus> = {}): AgentStatus => ({ agentId: 'a', activity: 'waiting', reason: 'turn', since: '2026-12-31T11:00:00Z', ...s })
const task = (status: 'running' | 'completed') => ({ id: 't', kind: 'shell' as const, description: '', background: true, status, startedAt: 0 })

describe('idleSleep', () => {
  it('giới hạn theo RAM: 3 GB một phiên, ít nhất 6', () => {
    expect(sleepCap(8 * 1024 ** 3)).toBe(6)
    expect(sleepCap(31.8 * 1024 ** 3)).toBe(10)
  })

  it('chỉ phiên thật sự rảnh mới được ngủ', () => {
    const idle: ChatState = { phase: 'idle' }
    const at = Date.parse('2026-12-31T11:00:00Z')
    for (const reason of ['turn', 'idle', 'interrupted'] as const) expect(idleSince(st({ reason }), idle, 0, NOW)).toBe(at)
    expect(idleSince(st(), { phase: 'idle', tasks: [task('completed')] }, 0, NOW)).toBe(at)
    expect(idleSince(undefined, idle, 0, NOW)).toBeNull()
    expect(idleSince(st({ activity: 'working' }), idle, 0, NOW)).toBeNull()
    expect(idleSince(st({ reason: 'permission' }), idle, 0, NOW)).toBeNull()
    expect(idleSince(st({ reason: 'question' }), idle, 0, NOW)).toBeNull()
    expect(idleSince(st(), { phase: 'busy' }, 0, NOW)).toBeNull()
    expect(idleSince(st(), { phase: 'idle', compacting: true }, 0, NOW)).toBeNull()
    expect(idleSince(st(), { phase: 'idle', tasks: [task('running')] }, 0, NOW)).toBeNull()
    expect(idleSince(st(), idle, NOW + 1, NOW)).toBeNull()
  })

  it('chọn phiên rảnh lâu nhất, chỉ khi quá số phiên hoặc sắp hết RAM', () => {
    const idle = [{ id: 'new', since: NOW - SLEEP_IDLE_MS }, { id: 'old', since: NOW - 2 * SLEEP_IDLE_MS }]
    const o = { open: 11, cap: 10, freeRatio: 0.5, now: NOW, idle }
    expect(pickSleeper(o)).toBe('old')
    expect(pickSleeper({ ...o, open: 10 })).toBeNull()
    expect(pickSleeper({ ...o, open: 2, freeRatio: 0.05 })).toBe('old')
    expect(pickSleeper({ ...o, idle: [] })).toBeNull()
    const fresh = [{ id: 'x', since: NOW - SLEEP_IDLE_LOW_MS }]
    expect(pickSleeper({ ...o, idle: fresh })).toBeNull()
    expect(pickSleeper({ ...o, idle: fresh, freeRatio: 0.05 })).toBe('x')
  })

  it('còn hẹn giờ (/loop, cron) thì giữ phiên mở', () => {
    expect(holdAfterTool(0, 'Bash', {}, NOW)).toBe(0)
    expect(holdAfterTool(0, 'CronCreate', {}, NOW)).toBe(Infinity)
    expect(holdAfterTool(Infinity, 'ScheduleWakeup', { stop: true }, NOW)).toBe(Infinity)
    expect(holdAfterTool(0, 'ScheduleWakeup', { delaySeconds: 600 }, NOW)).toBeGreaterThan(NOW + 600_000)
    expect(holdAfterTool(NOW + 9, 'ScheduleWakeup', { stop: true }, NOW)).toBe(0)
  })
})
