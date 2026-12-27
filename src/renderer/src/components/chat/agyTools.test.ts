import { describe, expect, it } from 'vitest'
import type { ChatBlock } from '@shared/chat'
import { buildRows, stepsSummary, type StepEntry } from './chatLogic'
import { isAgentTool } from './subagent'
import { askHeadline, describeTool, fileChanges, stepName, stepResult } from './toolSummary'

// Tham số lấy từ nhật ký `agy acp` 1.6.4 (đường dẫn rút gọn); tên đã qua agyTool của main.
const root = 'C:\\proj'
const write = { Content: 'abc', Overwrite: true, Path: 'C:\\proj\\new.txt', file_path: 'C:\\proj\\new.txt' }
const edit = { Path: 'C:\\proj\\note.txt', Replacement: 'line 1', Target: 'line one', file_path: 'C:\\proj\\note.txt' }
const edits = { Path: 'C:\\proj\\note.txt', file_path: 'C:\\proj\\note.txt', Edits: [{ Target: 'a', Replacement: 'b' }, { Target: 'c', Replacement: 'd' }] }
const bash = { CommandLine: 'echo hi > made.txt', WaitMsBeforeAsync: 5000, toolSummary: 'Write hi to made.txt', command: 'echo hi > made.txt' }
const ask = { questions: [{ is_multi_select: false, options: ['Tea', 'Coffee'], question: 'Do you prefer tea or coffee?' }] }

describe('tool sửa file của agy', () => {
  it('write_file: nội dung + số dòng', () => {
    const v = describeTool('Write', write, { root })
    expect(v).toMatchObject({ label: 'Ghi file', stats: { add: 1, del: 0 }, detail: { kind: 'write', content: 'abc' } })
    expect(v.summary).toContain('new.txt')
    expect(fileChanges('Write', write)).toEqual([{ path: 'C:\\proj\\new.txt', rows: [{ t: '+', s: 'abc' }] }])
  })
  it('edit_file: hiện như sửa file, có diff', () => {
    expect(describeTool('Write', edit, { root })).toMatchObject({ label: 'Sửa file', summary: 'note.txt', stats: { add: 1, del: 1 } })
    expect(fileChanges('Write', edit)[0].rows).toEqual([
      { t: '-', s: 'line one' },
      { t: '+', s: 'line 1' }
    ])
    expect(stepName('Write', edit)).toBe('Edit')
    expect(askHeadline('Dev', 'Write', edit)).toBe('Dev muốn sửa file')
    expect(askHeadline('Dev', 'Write', write)).toBe('Dev muốn ghi file')
  })
  it('edit_file nhiều chỗ', () => {
    expect(describeTool('Write', edits, { root })).toMatchObject({ stats: { add: 2, del: 2 }, detail: { kind: 'edit', edits: 2 } })
  })
  it('main đã đổi đủ tham số, hoặc đang stream chưa có tham số: để nguyên', () => {
    expect(describeTool('Edit', { file_path: 'C:\\proj\\a.ts', old_string: 'x', new_string: 'y', Target: 'z' }, { root }).stats).toEqual({ add: 1, del: 1 })
    expect(describeTool('Write', {}).detail).toMatchObject({ kind: 'write', path: '', content: '' })
  })
})

describe('tool đọc / chạy lệnh / hỏi của agy', () => {
  it('read_file: khoảng dòng và số dòng đọc được', () => {
    expect(describeTool('Read', { Path: 'C:\\proj\\a.md', file_path: 'C:\\proj\\a.md', StartLine: 21, EndLine: 40 }, { root }).summary).toBe('a.md · L21–40')
    expect(stepResult('Read', 'ok', 'Showing lines 1-1 of 1\nThe secret word is PEAR.')?.text).toBe('1 dòng')
  })
  it('run_command: lệnh + câu agy tự tóm tắt', () => {
    expect(describeTool('Bash', bash).detail).toEqual({ kind: 'bash', command: 'echo hi > made.txt', description: 'Write hi to made.txt' })
  })
  it('ask_question: bước đã xong có câu hỏi và lựa chọn', () => {
    const v = describeTool('AskUserQuestion', ask)
    expect(v.summary).toBe('Do you prefer tea or coffee?')
    expect(v.detail).toMatchObject({ kind: 'questions', questions: [{ multiSelect: false, options: [{ label: 'Tea' }, { label: 'Coffee' }] }] })
    const block: ChatBlock = { type: 'tool', toolUseId: 'call_1', name: 'AskUserQuestion', input: ask, state: 'ok' }
    const rows = buildRows([{ kind: 'assistant', id: 'a', at: '', blocks: [block, { type: 'text', text: 'Do you prefer tea or coffee?' }] }], 'idle')
    expect(rows.map((r) => r.type)).toEqual(['steps', 'text', 'meta'])
  })
})

describe('tool chỉ agy có', () => {
  it('tìm kiếm dùng cách vẽ của Grep / Glob / WebSearch', () => {
    expect(describeTool('grep_search', { Query: 'foo', SearchPath: 'C:\\proj\\src', Includes: ['*.ts'] }, { root })).toMatchObject({ label: 'Tìm trong code', summary: 'foo trong src', detail: { extra: '*.ts' } })
    expect(describeTool('find_by_name', { Pattern: '*.md', SearchDirectory: 'C:\\proj\\docs' }, { root })).toMatchObject({ label: 'Tìm file', summary: '*.md trong docs' })
    expect(describeTool('search_web', { query: 'electron 40', domain: 'electronjs.org' })).toMatchObject({ label: 'Tìm trên web', summary: 'electron 40' })
    expect(stepName('grep_search')).toBe('Grep')
  })
  it('update_steps là danh sách việc', () => {
    const v = describeTool('update_steps', { steps: [{ title: 'Đọc', status: 'done' }, { title: 'Sửa', status: 'in_progress' }, { title: 'Test', status: 'pending' }] })
    expect(v).toMatchObject({ label: 'Việc cần làm', summary: '1/3 · Sửa' })
  })
  it('agent con, ảnh, trình duyệt: có nhãn đọc được, không lộ tên thô', () => {
    expect(isAgentTool('invoke_subagent')).toBe(true)
    expect(describeTool('invoke_subagent', { Prompt: 'Vẽ logo', Role: 'Designer', TypeName: 'image-generator' })).toMatchObject({ label: 'Agent con', summary: 'Designer', detail: { prompt: 'Vẽ logo', subagent: 'image-generator' } })
    expect(describeTool('generate_image', { ImageName: 'logo', Prompt: 'A red logo', AspectRatio: '1:1' })).toMatchObject({ label: 'Tạo ảnh', summary: 'logo', detail: { kind: 'text', text: 'A red logo' } })
    expect(describeTool('list_dir', { DirectoryPath: 'C:\\proj\\src' }, { root })).toMatchObject({ label: 'Xem thư mục', summary: 'src' })
    expect(describeTool('browser_click_element', { toolSummary: 'Click Save', Index: 3 })).toMatchObject({ label: 'Dùng trình duyệt', summary: 'Click Save' })
    expect(askHeadline('Dev', 'browser_subagent')).toBe('Dev muốn dùng trình duyệt')
  })
  it('chip của khối bước dùng tên ngắn, gộp tool cùng loại', () => {
    const tool = (name: string, input: unknown): StepEntry => ({ type: 'tool', key: name, block: { type: 'tool', toolUseId: name, name, input, state: 'ok' } })
    expect(stepsSummary([tool('Write', edit), tool('browser_navigate', {}), tool('browser_scroll', {}), tool('mcp__stag__task_list', {})]).chips).toEqual(['Edit', 'Browser', 'task_list'])
  })
  it('tool lạ của Claude / Codex không bị đổi', () => {
    expect(describeTool('exec_command', { a: 'x' })).toMatchObject({ label: 'exec_command', summary: 'x' })
    expect(stepName('exec_command')).toBe('exec_command')
  })
})
