import { describe, expect, it } from 'vitest'
import type { ChatBlock, ChatTask } from '@shared/chat'
import { agentReport, countTools, taskLine, taskOf } from './subagent'

type ToolBlock = Extract<ChatBlock, { type: 'tool' }>
const tool = (id: string, more: Partial<ToolBlock> = {}): ToolBlock => ({ type: 'tool', toolUseId: id, name: 'Read', input: {}, state: 'ok', ...more })
const task = (more: Partial<ChatTask> = {}): ChatTask => ({ id: 't1', toolUseId: 'a', kind: 'agent', description: 'd', background: false, status: 'running', startedAt: 1000, ...more })

describe('taskOf / countTools', () => {
  it('ghép theo taskId hoặc toolUseId; tool không có tác vụ thì null', () => {
    expect(taskOf([task({ toolUseId: undefined })], tool('x', { taskId: 't1' }))?.id).toBe('t1')
    expect(taskOf([task()], tool('a'))?.id).toBe('t1')
    expect(taskOf([task({ toolUseId: undefined })], tool('x'))).toBeNull()
  })

  it('đếm cả tool của agent con lồng nhau', () => {
    expect(countTools([{ type: 'text', text: 'x' }, tool('1'), tool('2', { name: 'Agent', children: [tool('3')] })])).toBe(3)
    expect(countTools(undefined)).toBe(0)
  })
})

describe('taskLine', () => {
  it('đang chạy: việc đang làm + số lần gọi tool + token', () => {
    const b = tool('a', { name: 'Agent', state: 'running', children: [tool('1')] })
    expect(taskLine(b, task({ activity: 'Reading note.txt', tokens: 26413, toolUses: 1 }))).toEqual({
      running: true,
      text: 'Reading note.txt',
      tone: 'normal',
      stats: '1 lần gọi tool · 26k token'
    })
  })

  it('chưa có activity thì lấy tool đang chạy bên trong', () => {
    const b = tool('a', { name: 'Agent', state: 'running', children: [tool('1', { state: 'running', input: { file_path: 'a.ts' } })] })
    expect(taskLine(b, null)?.text).toBe('Đọc file a.ts')
    expect(taskLine(tool('a', { name: 'Agent', state: 'running' }), null)?.text).toBe('Đang làm…')
  })

  it('xong: chỉ còn số liệu; lỗi / dừng thì có nhãn', () => {
    const b = tool('a', { name: 'Task' })
    expect(taskLine(b, task({ status: 'completed', endedAt: 13_000, tokens: 500 }))).toMatchObject({ running: false, text: '', stats: '500 token · 12s' })
    expect(taskLine(b, task({ status: 'stopped' }))?.text).toBe('Đã dừng')
    expect(taskLine(b, task({ status: 'failed' }))?.tone).toBe('error')
    expect(taskLine(b, null)).toBeNull()
  })

  it('lệnh nền: tool đã xong nhưng tác vụ còn chạy; lệnh thường thì không có dòng', () => {
    const b = tool('a', { name: 'Bash', input: { command: 'sleep 9' } })
    expect(taskLine(b, task({ kind: 'shell', background: true }))).toMatchObject({ running: true, text: 'Đang chạy nền' })
    expect(taskLine(b, task({ kind: 'shell' }))).toBeNull()
    expect(taskLine(b, null)).toBeNull()
  })
})

describe('agentReport', () => {
  it('bỏ khung hand-back, dòng agentId và <usage>', () => {
    const raw =
      '  <tools-used-before-summary>Read</tools-used-before-summary>\n  \n[Subagent hand-back] The text below is the final report. The report follows:\n  Từ khoá là **PLUM**.\n    - thụt\nagentId: a06e (use SendMessage)\n<usage>subagent_tokens: 1\ntool_uses: 1</usage>'
    expect(agentReport(raw)).toBe('Từ khoá là **PLUM**.\n  - thụt')
  })

  it('báo cáo trần giữ nguyên', () => {
    expect(agentReport('Xong.\n\nagentId không phải ở đây: x')).toBe('Xong.\n\nagentId không phải ở đây: x')
  })
})
