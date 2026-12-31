import { describe, expect, it } from 'vitest'
import { mcpRows, mergeSeen, readLive, type SeenServer } from './agentMcp'

const user = (name: string): SeenServer => ({ name, source: 'user' })

describe('danh sách MCP của agent', () => {
  it('đọc trả lời mcp_status, bỏ máy chủ của app và dữ liệu lạ', () => {
    expect(readLive({ mcpServers: [{ name: 'stag', status: 'connected' }, { name: 'computer', status: 'connected' }, { name: 'a', status: 'failed', scope: 'project' }, { name: 'plugin:x:y', status: 'lạ' }, null, { status: 'connected' }] })).toEqual([
      { name: 'a', source: 'project', status: 'failed' },
      { name: 'plugin:x:y', source: 'plugin', status: 'pending' }
    ])
    expect(readLive(null)).toEqual([])
  })

  it('giữ máy chủ bị tắt từ lúc mở phiên; máy chủ biến mất thì chỉ bỏ khi phiên đã nạp đủ', () => {
    const prev = [user('tat'), user('cham'), user('b')]
    expect(mergeSeen(prev, [user('b')], ['tat'], false).map((x) => x.name)).toEqual(['b', 'tat', 'cham'])
    expect(mergeSeen(prev, [user('b')], ['tat'], true).map((x) => x.name)).toEqual(['b', 'tat'])
  })

  it('dòng đang tắt vẫn hiện để bật lại; connector của stag.ai không lặp', () => {
    expect(mcpRows('claude', [user('b'), user('own')], ['plugin:d:d'], [{ ...user('b'), status: 'connected' }], ['own'])).toEqual([
      { key: 'claude:b', name: 'b', source: 'user', status: 'connected' },
      { key: 'claude:plugin:d:d', name: 'plugin:d:d', source: 'plugin' }
    ])
  })
})
