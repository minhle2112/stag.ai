import { describe, expect, it } from 'vitest'
import type { ChatModelInfo } from '@shared/chat'
import { agyOrder } from './composerLogic'
import { modelPanel, plusPanel, slashPanel, splitModels } from './composerMenus'
import { flyItems } from './flyLogic'

const claude: ChatModelInfo[] = [
  { value: 'default', label: 'Default', resolved: 'claude-opus-5-6', efforts: ['low', 'high'] },
  { value: 'opus', label: 'Opus 5.6', resolved: 'claude-opus-5-6', efforts: ['low', 'high'] },
  { value: 'haiku', label: 'Haiku 5.5', resolved: 'claude-haiku-5-5' },
  { value: 'claude-opus-5', label: 'Opus 5' }
]
const pick = { models: claude, label: 'x', effort: 'high', onModel: () => {}, onEffort: () => {} }
const noop = (): void => {}

describe('menu model', () => {
  it('bản mới ở trên, bản cũ trong "Model khác"; mục "default" gộp vào model nó trỏ tới', () => {
    expect(splitModels(claude).top.map((m) => m.value)).toEqual(['opus', 'haiku'])
    const items = flyItems(modelPanel({ ...pick, current: claude[0] }))
    expect(items[0]).toMatchObject({ id: 'opus', checked: true, num: 1 })
    expect(items[0].badge).toBeTruthy()
    expect(items[1]).toMatchObject({ id: 'haiku', checked: false })
    expect(items.map((i) => i.id).slice(2)).toEqual([':effort', ':more'])
  })
  it('Codex (không có "default", không có tên tắt): bốn model đầu ở trên', () => {
    const codex = ['a', 'b', 'c', 'd', 'e'].map((v) => ({ value: v, label: v }))
    expect(splitModels(codex)).toMatchObject({ top: codex.slice(0, 4), more: codex.slice(4) })
  })
  it('model không có mức suy nghĩ thì không có mục đó', () => {
    expect(flyItems(modelPanel({ ...pick, current: claude[2] })).some((i) => i.id === ':effort')).toBe(false)
  })
})

describe('menu / và +', () => {
  it('/: 3 skill đầu + tất cả, nhóm phiên, tất cả lệnh có sẵn', () => {
    const commands = [...['d', 'c', 'b', 'a'].map((name) => ({ name, description: '' })), { name: 'compact', description: '', builtin: true }]
    const p = slashPanel({ commands, onCommand: noop, onNew: noop, onPlugins: noop, onCompact: noop, model: { ...pick, current: claude[1] } })
    expect(p.sections.map((s) => s.items.map((i) => i.id))).toEqual([['/a', '/b', '/c', 'all-skills'], ['new', 'model', 'plugins', 'compact'], ['all-commands']])
  })
  it('/ của agy: skill tách khỏi lệnh, lệnh hay dùng trước', () => {
    const commands = agyOrder([...['goal', 'compact', 'usage'].map((name) => ({ name, description: '', builtin: true })), { name: 'my-skill', description: '' }])
    const p = slashPanel({ commands, onCommand: noop, onNew: noop, onPlugins: noop, onCompact: noop })
    expect(p.sections.map((s) => s.items.map((i) => i.id))).toEqual([['/my-skill'], ['new', 'plugins', 'compact'], ['all-commands']])
    expect(flyItems(p).at(-1)?.sub?.sections[0].items.map((i) => i.id)).toEqual(['/compact', '/usage', '/goal'])
  })
  it('+: không có mục plugin; phiên không thêm được thư mục thì ẩn', () => {
    expect(flyItems(plusPanel({ onAttach: noop, onSlash: noop })).map((i) => i.id)).toEqual(['attach', 'slash'])
    expect(flyItems(plusPanel({ onAttach: noop, onFolder: noop, onSlash: noop })).map((i) => i.id)).toEqual(['attach', 'folder', 'slash'])
  })
})
