import { describe, expect, it } from 'vitest'
import { chatKind } from './kinds'
import { permissionModes } from './permissionModes'

describe('permissionModes', () => {
  it('Antigravity: "theo cài đặt" giải thích khác nhau ở ô CLI và ô chat, các mức khác như nhau', () => {
    const cli = permissionModes('antigravity')
    const chat = permissionModes('antigravity', 'chat')
    expect(cli.map((m) => m.id)).toEqual(['default', 'acceptEdits', 'auto', 'plan', 'fullAccess'])
    expect(chat[0].hint).not.toBe(cli[0].hint)
    expect(chat.slice(1)).toEqual(cli.slice(1))
  })
  it('Claude / Codex không đổi theo kiểu ô', () => {
    for (const k of ['claude', 'codex'] as const) expect(permissionModes(k, 'chat')).toEqual(permissionModes(k))
  })
})

describe('chatKind', () => {
  it('ba CLI có sẵn dùng được ô chat; terminal và adapter ngoài thì không', () => {
    expect((['claude', 'codex', 'antigravity', 'terminal', 'external'] as const).map(chatKind)).toEqual(['claude', 'codex', 'antigravity', null, null])
  })
})
