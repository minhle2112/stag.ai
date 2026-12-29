import { describe, expect, it } from 'vitest'
import type { ChatCommand, ChatModelInfo } from '@shared/chat'
import { indexFiles } from '../dock/fileSearch'
import {
  agyOrder,
  attachKind,
  commandNamed,
  completeCommand,
  composeBody,
  currentModel,
  dataUrlBody,
  digitIndex,
  effortInModel,
  effortsOf,
  fileSize,
  filterCommands,
  insertAt,
  leadingCommand,
  sideQuestionOf,
  mentionFiles,
  mentionText,
  modelLabel,
  newSessionOf,
  relativeTo,
  shownEffort,
  slashQuery,
  stepIndex,
  withAppCommands
} from './composerLogic'

const cmd = (name: string, description = '', more: Partial<ChatCommand> = {}): ChatCommand => ({ name, description, ...more })
const COMMANDS: ChatCommand[] = [
  cmd('context', 'Show current context usage'),
  cmd('recompact', 'x'),
  cmd('compact', 'Free up context', { argumentHint: '<instructions>' }),
  cmd('clear', 'Start over', { aliases: ['reset', 'new'] }),
  cmd('shopify-plugin:compare', 'y'),
  cmd('viet', 'Soạn bài đăng tiếng Việt')
]
const names = (q: string): string[] => filterCommands(COMMANDS, q).map((m) => m.cmd.name)

describe('slash commands', () => {
  it('only reads the command name at the very start, with the caret at its end', () => {
    expect(slashQuery('/', 1)).toBe('')
    expect(slashQuery('/com', 4)).toBe('com')
    expect(slashQuery('/com', 2)).toBeNull()
    expect(slashQuery('/ hello', 1)).toBe('')
    expect(slashQuery('/compact abc', 12)).toBeNull()
    expect(slashQuery(' /com', 5)).toBeNull()
    expect(slashQuery('hi /com', 7)).toBeNull()
    // Đường dẫn kiểu Unix không phải lệnh.
    expect(slashQuery('/usr/bin', 8)).toBeNull()
    expect(slashQuery('/a:b-c', 6)).toBe('a:b-c')
  })
  it('ranks name prefix, then alias, then name parts, then description', () => {
    expect(names('')).toHaveLength(COMMANDS.length)
    expect(names('com')).toEqual(['compact', 'shopify-plugin:compare', 'recompact'])
    expect(names('compact')).toEqual(['compact', 'recompact'])
    expect(filterCommands(COMMANDS, 're')[1]).toEqual({ cmd: COMMANDS[3], alias: 'reset' })
    expect(names('usage')).toEqual(['context'])
    expect(names('khong co')).toEqual([])
  })
  it('ignores case and Vietnamese accents', () => {
    expect(names('TIENG')).toEqual(['viet'])
    expect(names('soạn')).toEqual(['viet'])
  })
  it('finds a command by exact name or alias', () => {
    expect(commandNamed(COMMANDS, 'reset')?.name).toBe('clear')
    expect(commandNamed(COMMANDS, 'comp')).toBeUndefined()
    expect(commandNamed(COMMANDS, '')).toBeUndefined()
    expect(leadingCommand(COMMANDS, '/compact giữ API')?.name).toBe('compact')
    expect(leadingCommand(COMMANDS, '/compact\nabc')?.name).toBe('compact')
    expect(leadingCommand(COMMANDS, '/lạ abc')).toBeUndefined()
    expect(leadingCommand(COMMANDS, 'xem /compact')).toBeUndefined()
    expect(leadingCommand(undefined, '/compact')).toBeUndefined()
  })
  it('completes the name and keeps the text after it', () => {
    expect(completeCommand('/com', 'compact')).toEqual({ text: '/compact ', caret: 9 })
    expect(completeCommand('/ sửa lỗi', 'review')).toEqual({ text: '/review sửa lỗi', caret: 8 })
  })
})

describe('file mentions', () => {
  it('quotes paths Claude would cut', () => {
    expect(mentionText('src/a-b_c.ts')).toBe('@src/a-b_c.ts')
    expect(mentionText('docs/a b.md')).toBe('@"docs/a b.md"')
    expect(mentionText('ghi-chú.md')).toBe('@"ghi-chú.md"')
    expect(mentionText('C:\\x\\y.txt')).toBe('@C:/x/y.txt')
  })
  it('makes dropped paths relative to the session folder', () => {
    expect(relativeTo('C:\\Work\\app', 'c:\\work\\app\\src\\a.ts')).toBe('src/a.ts')
    expect(relativeTo('C:\\Work\\app', 'C:\\Work\\app2\\a.ts')).toBe('C:/Work/app2/a.ts')
    expect(relativeTo('C:\\Work\\app', 'C:\\Work\\app')).toBe('C:/Work/app')
  })
  it('inserts with single spaces around', () => {
    expect(insertAt('xem @ab nhé', 4, 7, '@abc.ts')).toEqual({ text: 'xem @abc.ts nhé', caret: 12 })
    expect(insertAt('xem', 3, 3, '@a')).toEqual({ text: 'xem @a ', caret: 7 })
    expect(insertAt('', 0, 0, '@a')).toEqual({ text: '@a ', caret: 3 })
  })
  it('suggests shallow files before typing, ranked files after', () => {
    const files = indexFiles(['.gitignore', 'README.md', 'src/app.ts', 'src/deep/readme.ts'])
    expect(mentionFiles(files, '').map((f) => f.rel)).toEqual(['README.md'])
    expect(mentionFiles(files, 'app').map((f) => f.rel)).toEqual(['src/app.ts'])
    expect(mentionFiles(indexFiles(['a/x.ts', 'a/y.ts']), '')).toHaveLength(2)
  })
})

describe('attachments', () => {
  it('routes a file by type, adapter and path', () => {
    const claude = { pdf: true, hasPath: true }
    expect(attachKind({ type: 'image/png', name: 'a.png' }, claude)).toBe('image')
    expect(attachKind({ type: 'application/pdf', name: 'a.pdf' }, claude)).toBe('pdf')
    expect(attachKind({ type: 'application/pdf', name: 'a.pdf' }, { pdf: false, hasPath: true })).toBe('mention')
    expect(attachKind({ type: 'image/svg+xml', name: 'a.svg' }, claude)).toBe('mention')
    expect(attachKind({ type: '', name: 'folder' }, claude)).toBe('mention')
    expect(attachKind({ type: 'text/plain', name: 'a.txt' }, { pdf: true, hasPath: false })).toBe('none')
  })
  it('reads data URLs and formats sizes', () => {
    expect(dataUrlBody('data:application/pdf;base64,QUJD')).toBe('QUJD')
    expect(dataUrlBody('data:application/pdf,abc')).toBe('')
    expect(fileSize(10)).toBe('1 KB')
    expect(fileSize(3.5 * 1024 * 1024)).toBe('3.5 MB')
  })
})

describe('composeBody', () => {
  it('puts quotes first so the chat can draw them, then context, then the text', () => {
    expect(composeBody({ typed: ' sửa đi ', quotes: ['a\nb'], context: 'CTX', command: false })).toBe('> a\n> b\n\nCTX\n\nsửa đi')
    expect(composeBody({ typed: '', quotes: ['a'], context: '', command: false })).toBe('> a')
    expect(composeBody({ typed: 'x', quotes: [], context: '', command: false })).toBe('x')
  })
  it('keeps a slash command at the start', () => {
    expect(composeBody({ typed: '/review nhanh', quotes: ['a'], context: 'CTX', command: true })).toBe('/review nhanh\n\n> a\n\nCTX')
    expect(composeBody({ typed: '/compact', quotes: [], context: '', command: true })).toBe('/compact')
  })
})

describe('model menu', () => {
  const models: ChatModelInfo[] = [
    { value: 'default', resolved: 'claude-opus-5-6', label: 'Default (recommended)', efforts: ['low', 'high'] },
    { value: 'opus', resolved: 'claude-opus-5-6', label: 'Opus 5.6', efforts: ['low', 'high'] },
    { value: 'haiku', resolved: 'claude-haiku-5-5', label: 'Haiku 5.5' }
  ]
  it('finds the current entry, telling "default" and "opus" apart by the agent setting', () => {
    expect(currentModel(models, 'claude-opus-5-6')?.value).toBe('default')
    expect(currentModel(models, 'claude-opus-5-6', 'opus')?.value).toBe('opus')
    // Cài đặt cũ (haiku) không thắng model phiên đang báo.
    expect(currentModel(models, 'claude-opus-5-6', 'haiku')?.value).toBe('default')
    expect(currentModel(models, 'claude-opus-5-6[1m]', 'opus')?.value).toBe('opus')
    expect(currentModel(models, undefined, 'haiku')?.value).toBe('haiku')
    expect(currentModel(models, 'something-else')).toBeUndefined()
  })
  it('labels the pill with the real model', () => {
    expect(modelLabel(models, 'claude-opus-5-6')).toBe('Opus 5.6')
    expect(modelLabel(undefined, 'claude-opus-5-6')).toBe('Opus 5.6')
    expect(modelLabel(models, undefined, 'sonnet')).toBe('Sonnet')
  })
  it('lists the efforts of the current model', () => {
    expect(effortsOf(models, models[1])).toEqual(['low', 'high'])
    expect(effortsOf(models, models[2])).toEqual([])
    expect(effortsOf(models, undefined)).toEqual(['low', 'high'])
  })
  it('hides an effort the current model does not have', () => {
    expect(shownEffort(models[1], 'high')).toBe('high')
    expect(shownEffort(models[1], 'max')).toBe('')
    expect(shownEffort(models[2], 'high')).toBe('')
    expect(shownEffort(undefined, 'high')).toBe('high')
    expect(shownEffort(undefined, undefined)).toBe('')
  })
  it('picks with number keys and wraps the arrows', () => {
    const key = (k: string, ctrlKey = false) => ({ key: k, ctrlKey, altKey: false, metaKey: false })
    expect(digitIndex(key('1'), 3)).toBe(0)
    expect(digitIndex(key('4'), 3)).toBeNull()
    expect(digitIndex(key('1', true), 3)).toBeNull()
    expect(digitIndex(key('0'), 3)).toBeNull()
    expect(stepIndex(2, 1, 3)).toBe(0)
    expect(stepIndex(0, -1, 3)).toBe(2)
  })
})

describe('filterCommands: lệnh có sẵn trước', () => {
  const list = [
    { name: 'copywriting', description: '' },
    { name: 'compact', description: '', builtin: true }
  ]
  it('cùng mức khớp thì lệnh có sẵn đứng trước skill', () => {
    expect(filterCommands(list, 'co').map((m) => m.cmd.name)).toEqual(['compact', 'copywriting'])
    expect(filterCommands(list, '').map((m) => m.cmd.name)).toEqual(['compact', 'copywriting'])
    expect(filterCommands(list, 'copy').map((m) => m.cmd.name)).toEqual(['copywriting'])
  })
})

describe('Antigravity', () => {
  // Danh mục thật của agy 1.6.4 (rút gọn).
  const efforts = ['low', 'medium', 'high', 'xhigh']
  const models: ChatModelInfo[] = [
    { value: 'gemini-4-neon', label: 'Gemini Neon', efforts },
    { value: 'gemini-4-carbon', label: 'Gemini Carbon', efforts: ['low', 'medium', 'high'] },
    { value: 'gemini-pro-orchestrator-neon', label: 'Orchestrator (Neon)' }
  ]
  it('nhận model cả khi id kèm mức suy nghĩ', () => {
    for (const id of ['gemini-4-neon', 'gemini-4-neon-high', 'gemini-4-neon-xhigh']) {
      expect(currentModel(models, id)?.value).toBe('gemini-4-neon')
      expect(modelLabel(models, id)).toBe('Gemini Neon')
    }
    expect(currentModel(models, undefined, 'gemini-4-carbon-low')?.value).toBe('gemini-4-carbon')
    expect(currentModel(models, 'gemini-pro-orchestrator-neon')?.value).toBe('gemini-pro-orchestrator-neon')
  })
  it('đọc mức suy nghĩ từ id model', () => {
    expect(effortInModel(models[0], 'gemini-4-neon-xhigh')).toBe('xhigh')
    expect(effortInModel(models[0], 'gemini-4-neon')).toBe('')
    expect(effortInModel(undefined, 'gemini-4-neon-high')).toBe('')
  })
  it('lệnh hay dùng đứng trước, còn lại giữ thứ tự agy gửi', () => {
    const sent = ['goal', 'compact', 'schedule', 'browser', 'plan', 'grill-me', 'agy-customizations', 'usage'].map((n) => cmd(n))
    expect(agyOrder(sent).map((c) => c.name)).toEqual(['compact', 'usage', 'plan', 'goal', 'schedule', 'browser', 'grill-me', 'agy-customizations'])
    expect(sent[0].name).toBe('goal')
  })
})

describe('/btw', () => {
  it('tách câu hỏi; tin thường và lệnh khác thì không', () => {
    expect(sideQuestionOf('/btw')).toBe('')
    expect(sideQuestionOf(' /BTW  vì sao\nlại thế? ')).toBe('vì sao\nlại thế?')
    for (const x of ['/btwx hỏi', 'btw hỏi', 'hỏi /btw này', '/compact']) expect(sideQuestionOf(x)).toBeNull()
  })
})

describe('lệnh do app làm', () => {
  it('/new, /clear, /reset: phần sau là việc cho phiên mới', () => {
    expect(newSessionOf('/new')).toBe('')
    expect(newSessionOf(' /clear  ')).toBe('')
    expect(newSessionOf('/new sửa lỗi\nđăng nhập')).toBe('sửa lỗi\nđăng nhập')
    for (const x of ['/newer', '/new-skill a', 'nói /new', '/news']) expect(newSessionOf(x)).toBeNull()
  })
  it('đứng đầu và thay lệnh trùng tên hoặc tên phụ của CLI', () => {
    const all = withAppCommands([cmd('new', '', { aliases: ['clear', 'reset'] })], COMMANDS)
    expect(all[0].name).toBe('new')
    expect(all.filter((c) => c.name === 'clear')).toEqual([])
    expect(all).toHaveLength(COMMANDS.length)
  })
})
