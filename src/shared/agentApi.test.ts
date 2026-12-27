import { describe, expect, it } from 'vitest'
import { checkCreateInput, parseKind, taskPrompt, userFirstTaskOpening, userTaskOpening } from './agentApi'

const defaults = (): 'acceptEdits' => 'acceptEdits'

describe('parseKind', () => {
  it('nhận claude / codex / terminal / external:<id>', () => {
    expect(parseKind('Claude Code')).toEqual({ kind: 'claude' })
    expect(parseKind(' codex ')).toEqual({ kind: 'codex' })
    expect(parseKind('Antigravity')).toEqual({ kind: 'antigravity' })
    expect(parseKind('agy')).toEqual({ kind: 'antigravity' })
    expect(parseKind('terminal')).toEqual({ kind: 'terminal' })
    expect(parseKind('external:aider')).toEqual({ kind: 'external', adapterId: 'aider' })
    expect(parseKind('gemini')).toBeNull()
  })
})

describe('checkCreateInput', () => {
  it('chuẩn hoá: quyền mặc định theo adapter, mở ô mặc định', () => {
    const r = checkCreateInput({ name: ' Tester ', role: ' Viết test ', kind: 'codex', model: 'gpt-5.6-terra', effort: 'HIGH', task: ' viết test cho src/x ' }, defaults)
    expect(r).toEqual({
      draft: { name: 'Tester', role: 'Viết test', kind: 'codex', model: 'gpt-5.6-terra', effort: 'high', permissionMode: 'acceptEdits', task: 'viết test cho src/x', open: true }
    })
  })

  it('quyền ghi rõ thắng mặc định; sai tên quyền → lỗi', () => {
    const ok = checkCreateInput({ name: 'A', kind: 'claude', permission_mode: 'plan' }, defaults)
    expect('draft' in ok && ok.draft.permissionMode).toBe('plan')
    expect(checkCreateInput({ name: 'A', kind: 'claude', permission_mode: 'yolo' }, defaults)).toHaveProperty('error')
  })

  it('fullAccess có ở Claude Code, Codex và Antigravity; terminal thì không', () => {
    for (const kind of ['claude', 'codex', 'antigravity']) {
      const ok = checkCreateInput({ name: 'A', kind, permission_mode: 'fullaccess' }, defaults)
      expect('draft' in ok && ok.draft.permissionMode).toBe('fullAccess')
    }
    expect(checkCreateInput({ name: 'A', kind: 'terminal', permission_mode: 'fullAccess' }, defaults)).toHaveProperty('error')
  })

  it('terminal: không model, không việc, không vai trò', () => {
    expect(checkCreateInput({ name: 'Sh', kind: 'terminal', task: 'npm test' }, defaults)).toHaveProperty('error')
    expect(checkCreateInput({ name: 'Sh', kind: 'terminal', model: 'opus' }, defaults)).toHaveProperty('error')
    const r = checkCreateInput({ name: 'Sh', kind: 'terminal', role: 'shell' }, defaults)
    expect(r).toEqual({ draft: expect.objectContaining({ kind: 'terminal', role: '', permissionMode: 'default' }) })
  })

  it('loại / model / effort sai, quá dài → lỗi', () => {
    expect(checkCreateInput({ name: 'A', kind: 'gemini' }, defaults)).toHaveProperty('error')
    expect(checkCreateInput({ name: 'A', kind: 'claude', model: 'op us' }, defaults)).toHaveProperty('error')
    expect(checkCreateInput({ name: 'A', kind: 'claude', effort: 'very-high' }, defaults)).toHaveProperty('error')
    expect(checkCreateInput({ name: 'A', kind: 'external:aider', model: 'x' }, defaults)).toHaveProperty('error')
    expect(checkCreateInput({ name: 'A', kind: 'claude', role: 'x'.repeat(301) }, defaults)).toHaveProperty('error')
  })
})

describe('userTaskOpening / taskPrompt', () => {
  it('việc là tin đầu tiên: luật chỉ dặn bắt đầu ngay, không chép lại việc', () => {
    const t = userTaskOpening({})
    expect(t).toContain('first message')
    expect(t).toContain('right away')
    expect(t).not.toContain('unfinished')
  })
  it('kèm phạm vi, việc còn dở, và việc nằm trong luật (adapter ngoài)', () => {
    const t = userTaskOpening({ inline: 'Sửa giỏ hàng', scope: 'src/cart/', open: { title: 'Việc cũ', scope: 'src/old/' } })
    for (const x of ['Sửa giỏ hàng', 'src/cart/', 'Việc cũ', 'task_done']) expect(t).toContain(x)
  })
  it('việc còn dở là bản bàn giao chưa làm: đóng thẻ phải nói rõ là chưa làm', () => {
    expect(userTaskOpening({ open: { title: 'Việc cũ', scope: 'src/' }, handedBy: 'Lead' })).toContain('not started, postponed')
  })
  it('một từ trùng tên lệnh con của CLI không bị chạy như lệnh; việc dài đi qua file', () => {
    expect(taskPrompt('update')).toBe('update ')
    // node-pty coi tham số có nháy ở hai đầu là đã bọc sẵn.
    expect(taskPrompt('"Add to cart" đổi thành\n"Mua ngay"')).toBe('"Add to cart" đổi thành\n"Mua ngay" ')
    expect(taskPrompt('Sửa lỗi\ndòng 2')).toBe('Sửa lỗi\ndòng 2')
    expect(taskPrompt('x', 'C:/p/.sessions/s.task.md')).toContain('C:/p/.sessions/s.task.md')
  })
})

describe('userFirstTaskOpening', () => {
  it('có việc đầu tiên: bắt đầu ngay và nhắc phạm vi', () => {
    const t = userFirstTaskOpening('Thêm phí ship quốc tế', 'src/orders/')
    expect(t).toContain('Thêm phí ship quốc tế')
    expect(t).toContain('src/orders/')
    expect(t).toContain('task_start')
    expect(t).toContain('right away')
  })
  it('chỉ có phạm vi: chào rồi hỏi, không tự bắt đầu', () => {
    const t = userFirstTaskOpening('', 'src/**/*.ts')
    expect(t).toContain('src/**/*.ts')
    expect(t).toContain('ask what they want')
    expect(t).not.toContain('right away')
  })
})
