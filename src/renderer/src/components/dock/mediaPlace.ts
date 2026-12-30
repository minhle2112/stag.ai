// Video và âm thanh ở tab Files: trình phát bị tháo khi chuyển tab / workspace, nên nhớ chỗ đang phát, âm lượng và tốc độ
// theo file, tới khi tắt app. Quay lại thì đứng yên ở chỗ cũ, người dùng tự bấm phát.

type Player = Pick<HTMLMediaElement, 'currentTime' | 'duration' | 'volume' | 'muted' | 'playbackRate' | 'defaultPlaybackRate' | 'readyState'>

interface Place {
  t: number
  volume: number
  muted: boolean
  rate: number
}
const places = new Map<string, Place>()

/** Trình phát vừa mở (hoặc file vừa được dựng lại): đưa về như lúc rời đi. */
export function restoreMedia(id: string, v: Player): void {
  const p = places.get(id)
  if (!p) return
  v.volume = p.volume
  v.muted = p.muted
  // `default…`: file được dựng lại thì trình duyệt nạp lại và lấy tốc độ này.
  v.defaultPlaybackRate = p.rate
  v.playbackRate = p.rate
  // Đã nghe / xem hết thì về đầu.
  if (p.t > 0 && p.t < v.duration - 0.2) v.currentTime = p.t
}

export function saveMedia(id: string, v: Player): void {
  // Đang nạp lại file: trình duyệt tự kéo về 0 và tốc độ mặc định, không phải người dùng.
  if (v.readyState === 0) return
  places.set(id, { t: v.currentTime, volume: v.volume, muted: v.muted, rate: v.playbackRate })
}

type Handler = (e: React.SyntheticEvent<HTMLMediaElement>) => void

/** Các sự kiện của `<video>` / `<audio>` cần ghi lại. */
export function mediaSavers(id: string): Record<'onTimeUpdate' | 'onPause' | 'onVolumeChange' | 'onRateChange', Handler> {
  const save: Handler = (e) => saveMedia(id, e.currentTarget)
  return { onTimeUpdate: save, onPause: save, onVolumeChange: save, onRateChange: save }
}
