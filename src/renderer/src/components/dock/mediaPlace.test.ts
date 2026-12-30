import { describe, expect, it } from 'vitest'
import { restoreMedia, saveMedia } from './mediaPlace'

const player = (over = {}): Parameters<typeof saveMedia>[1] => ({ currentTime: 0, duration: 60, volume: 1, muted: false, playbackRate: 1, defaultPlaybackRate: 1, readyState: 1, ...over })

describe('chỗ đang phát', () => {
  it('trình phát mới về đúng chỗ, âm lượng, tắt tiếng, tốc độ; file khác không bị ảnh hưởng', () => {
    saveMedia('w|a.mp3', player({ currentTime: 20, volume: 0.4, muted: true, playbackRate: 1.5 }))
    const v = player()
    restoreMedia('w|a.mp3', v)
    expect(v).toMatchObject({ currentTime: 20, volume: 0.4, muted: true, playbackRate: 1.5, defaultPlaybackRate: 1.5 })
    const other = player()
    restoreMedia('w|b.mp3', other)
    expect(other).toEqual(player())
  })

  it('đang nạp lại file (chưa có dữ liệu) → không ghi đè bằng 0', () => {
    saveMedia('w|c.mp4', player({ currentTime: 30, playbackRate: 2 }))
    saveMedia('w|c.mp4', player({ readyState: 0 }))
    const v = player()
    restoreMedia('w|c.mp4', v)
    expect(v).toMatchObject({ currentTime: 30, playbackRate: 2 })
  })

  it('đã phát hết, hoặc bản mới ngắn hơn → về đầu, vẫn giữ âm lượng', () => {
    saveMedia('w|d.mp3', player({ currentTime: 60, volume: 0.3 }))
    const v = player()
    restoreMedia('w|d.mp3', v)
    expect(v).toMatchObject({ currentTime: 0, volume: 0.3 })
  })
})
