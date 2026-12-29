import { describe, expect, it } from 'vitest'
import { chatKind } from './kinds'
import { permissionModes } from './permissionModes'

describe('permissionModes', () => {
  it('mỗi loại agent đủ năm mức, theo cùng thứ tự', () => {
    for (const k of ['claude', 'codex', 'antigravity'] as const) expect(permissionModes(k).map((m) => m.id)).toEqual(['default', 'acceptEdits', 'auto', 'plan', 'fullAccess'])
  })
})

describe('chatKind', () => {
  it('ba CLI có sẵn dùng được ô chat; terminal và adapter ngoài thì không', () => {
    expect((['claude', 'codex', 'antigravity', 'terminal', 'external'] as const).map(chatKind)).toEqual(['claude', 'codex', 'antigravity', null, null])
  })
})
