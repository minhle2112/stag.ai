import { describe, expect, it } from 'vitest'
import type { Task } from '@shared/types'
import { draftText, drafts, focusStopped, registerStopped, setDraftText } from '../store/drafts'
import { lastTaskOf } from './stoppedTask'

const task = (o: Partial<Task>): Task => ({ id: 'x', agentId: 'a', agentName: 'A', sessionId: 's1', title: 't', scope: '', status: 'done', createdAt: '2026-12-22T08:00:00Z', ...o })

describe('lastTaskOf', () => {
  it('Claude: chỉ việc của đúng phiên sắp tiếp tục, lấy việc mới nhất', () => {
    const tasks = [
      task({ id: '1', doneAt: '2026-12-22T09:00:00Z' }),
      task({ id: '2', createdAt: '2026-12-22T09:30:00Z' }),
      task({ id: '3', sessionId: 's2', createdAt: '2026-12-22T12:00:00Z' }),
      task({ id: '4', agentId: 'b', createdAt: '2026-12-22T13:00:00Z' })
    ]
    expect(lastTaskOf(tasks, { id: 'a', kind: 'claude', lastSessionId: 's1' })?.id).toBe('2')
    expect(lastTaskOf(tasks, { id: 'a', kind: 'claude', lastSessionId: 's9' })).toBeUndefined()
  })
  it('Codex: việc gần nhất của agent (id phiên không đối chiếu được)', () => {
    const tasks = [task({ id: '1' }), task({ id: '3', sessionId: 's2', createdAt: '2026-12-22T12:00:00Z' })]
    expect(lastTaskOf(tasks, { id: 'a', kind: 'codex', lastSessionId: 'th-1' })?.id).toBe('3')
    expect(lastTaskOf(undefined, { id: 'a', kind: 'codex' })).toBeUndefined()
  })
})

describe('drafts', () => {
  it('đổi chữ giữ ảnh đã đính; hết cả chữ lẫn ảnh thì bỏ', () => {
    const img = { id: 'i', url: 'data:', image: { mediaType: 'image/png', data: '' } } as never
    drafts.set('a', { text: 'x', images: [img] })
    setDraftText('a', '')
    expect(drafts.get('a')).toMatchObject({ text: '', images: [img] })
    setDraftText('b', 'việc')
    expect(draftText('b')).toBe('việc')
    setDraftText('b', '')
    expect(drafts.has('b')).toBe(false)
  })
  it('focusStopped: chỉ khi ô đang dừng', () => {
    let n = 0
    const off = registerStopped('a', () => n++)
    expect(focusStopped('a')).toBe(true)
    off()
    expect(focusStopped('a')).toBe(false)
    expect(n).toBe(1)
  })
})
