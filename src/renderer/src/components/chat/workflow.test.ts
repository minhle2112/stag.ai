import { describe, expect, it } from 'vitest'
import type { ChatItem, ChatWorkflow, ChatWorkflowAgent } from '@shared/chat'
import { agentCounts, ultracodeParts, ultracodeSpans, workflowMeta, workflowOfTask, workflowPhases } from './workflow'

describe('ultracodeSpans', () => {
  // Kết quả thật của Claude Code 2.1.358 với từng câu (có / không có dòng workflow_keyword_request trong transcript).
  it.each([
    ['Please ULTRACODE this:', true],
    ['ultracode: fix it.', true],
    ['làm đi, ultracode!', true],
    ['do it with ultracode.', true],
    ['do ultracode, then stop.', true],
    ["don't stop, ultracode it.", true],
    ['@ultracode do it.', true],
    ['`ultracode`', false],
    ['"ultracode"', false],
    ["use 'ultracode' now.", false],
    ['(ultracode)', false],
    ['src/ultracode/x', false],
    ['ultracode.ts', false],
    ['ultracodes', false],
    ['what is ultracode?', false],
    ['my-ultracode', false],
    ['/nothing ultracode do it.', false]
  ])('%s → %s', (text, hit) => expect(ultracodeSpans(text).length > 0).toBe(hit))

  it('cắt chữ không mất ký tự nào', () => {
    const text = 'a ultracode\nb "ultracode" UltraCode, c\n'
    const parts = ultracodeParts(text)
    expect(parts.map((p) => p.text).join('')).toBe(text)
    expect(parts.filter((p) => p.hit).map((p) => p.text)).toEqual(['ultracode', 'UltraCode'])
  })
})

describe('workflowMeta', () => {
  it('đọc khối meta, không lẫn với chữ trong thân script', () => {
    const script = "export const meta = {\n  name: 'tiny-demo',\n  description: \"Add, it's quick\",\n  phases: [{ title: 'Count', detail: 'x' }, { title: 'Check' }],\n}\nphase('Count')\nconst o = { name: 'no', title: 'no' }"
    expect(workflowMeta({ script })).toMatchObject({ name: 'tiny-demo', description: "Add, it's quick", phases: ['Count', 'Check'] })
  })
  it('workflow đã lưu, tham số chưa tới', () => {
    expect(workflowMeta({ name: 'audit' }).name).toBe('audit')
    expect(workflowMeta({ scriptPath: 'C:\\x\\a.js' }).name).toBe('a.js')
    expect(workflowMeta({})).toEqual({ name: '', description: '', phases: [], script: '' })
    expect(workflowMeta(undefined).name).toBe('')
  })
})

describe('workflowPhases', () => {
  const a = (id: number, phase: number, state: ChatWorkflowAgent['state']): ChatWorkflowAgent => ({ id, label: String(id), phase, state })
  it('trạng thái từng giai đoạn; agent ngoài giai đoạn gom cuối', () => {
    const v = workflowPhases({ status: 'running', phases: ['A', 'B', 'C', 'D'], agents: [a(1, 0, 'done'), a(2, 0, 'done'), a(3, 1, 'done'), a(4, 1, 'queued'), a(5, 2, 'failed'), a(6, -1, 'running')] })
    expect(v.map((p) => [p.title, p.state, p.done, p.agents.length])).toEqual([['A', 'done', 2, 2], ['B', 'running', 1, 2], ['C', 'failed', 0, 1], ['D', 'waiting', 0, 0], ['', 'running', 0, 1]])
  })
})

describe('workflowOfTask', () => {
  const flow = { name: 'w', status: 'running', startedAt: 1, phases: [], agents: [] } as unknown as ChatWorkflow
  const tool = (over: object): ChatItem => ({ kind: 'assistant', id: 'a', at: '', blocks: [{ type: 'tool', toolUseId: 'u1', name: 'Workflow', input: {}, state: 'done', ...over }] }) as unknown as ChatItem
  it('tìm theo mã tác vụ, không có thì theo tool đã mở nó', () => {
    expect(workflowOfTask([tool({ taskId: 't1', workflow: flow })], { id: 't1', kind: 'workflow' })).toBe(flow)
    expect(workflowOfTask([tool({ workflow: flow })], { id: 't1', kind: 'workflow', toolUseId: 'u1' })).toBe(flow)
  })
  it('không lấy của tác vụ khác, hay cho tác vụ không phải workflow', () => {
    expect(workflowOfTask([tool({ taskId: 't2', workflow: flow })], { id: 't1', kind: 'workflow' })).toBeUndefined()
    expect(workflowOfTask([tool({ taskId: 't1', workflow: flow })], { id: 't1', kind: 'shell' })).toBeUndefined()
    expect(workflowOfTask(undefined, { id: 't1', kind: 'workflow' })).toBeUndefined()
  })
})

it('agentCounts đếm theo trạng thái', () => {
  const a = (state: string): ChatWorkflowAgent => ({ id: 1, label: '', phase: 0, state }) as ChatWorkflowAgent
  expect(agentCounts([a('done'), a('done'), a('failed')])).toEqual({ queued: 0, running: 0, done: 2, failed: 1, stopped: 0 })
})
