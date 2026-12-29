// Cảnh đang hiện của một video → ảnh JPEG cho agent. Phần số học tách riêng để test được trong Node.
import type { ChatImage } from '@shared/chat'

/** Khung người dùng khoanh trên cảnh, 0–1 theo bề rộng / cao của video. */
export interface Box {
  x: number
  y: number
  w: number
  h: number
}

/** Cạnh dài của ảnh gửi đi: đủ đọc chữ nhỏ, không phình tin nhắn. */
const MAX_EDGE = 1920
/** Kéo ngắn hơn chừng này (theo cạnh) là bấm nhầm, không phải khoanh. */
const MIN_BOX = 0.01

/** "0:12.4", "1:02:03.0": mốc của một cảnh, tới phần mười giây. */
export function sceneTime(sec: number): string {
  // Làm tròn trước khi tách, kẻo 59.96 thành "0:60.0".
  const all = Math.max(0, Math.round(sec * 10))
  const s = Math.floor(all / 10)
  const [h, m] = [Math.floor(s / 3600), Math.floor(s / 60) % 60]
  const ss = String(s % 60).padStart(2, '0')
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${ss}.${all % 10}`
}

/** Hai góc kéo (0–1, có thể ra ngoài khung) → khung nằm trọn trong cảnh; null = kéo quá ngắn. */
export function boxFrom(a: { x: number; y: number }, b: { x: number; y: number }): Box | null {
  const c = (n: number): number => Math.max(0, Math.min(1, n))
  const [x1, x2] = [c(a.x), c(b.x)].sort((p, q) => p - q)
  const [y1, y2] = [c(a.y), c(b.y)].sort((p, q) => p - q)
  return x2 - x1 < MIN_BOX || y2 - y1 < MIN_BOX ? null : { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }
}

export function fitEdge(w: number, h: number, max = MAX_EDGE): { w: number; h: number } {
  const k = Math.min(1, max / Math.max(w, h, 1))
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) }
}

/** Cảnh video đang hiện, vẽ vào một canvas riêng (video chạy tiếp cũng không đổi). null = chưa có hình. */
export function grabFrame(v: HTMLVideoElement): HTMLCanvasElement | null {
  if (!v.videoWidth || v.readyState < 2) return null
  const c = document.createElement('canvas')
  const { w, h } = fitEdge(v.videoWidth, v.videoHeight)
  c.width = w
  c.height = h
  c.getContext('2d')!.drawImage(v, 0, 0, w, h)
  return c
}

/** Ảnh gửi đi: cảnh + khung đỏ nếu có khoanh. */
export function shotImage(frame: HTMLCanvasElement, box: Box | null): { url: string; image: ChatImage } {
  const c = document.createElement('canvas')
  c.width = frame.width
  c.height = frame.height
  const g = c.getContext('2d')!
  g.drawImage(frame, 0, 0)
  if (box) {
    const line = Math.max(3, Math.round(c.width / 320))
    const r: [number, number, number, number] = [box.x * c.width, box.y * c.height, box.w * c.width, box.h * c.height]
    // Viền trắng ngoài: khung đỏ vẫn thấy rõ trên cảnh đỏ hoặc tối.
    g.lineWidth = line * 2
    g.strokeStyle = 'rgba(255,255,255,.85)'
    g.strokeRect(...r)
    g.lineWidth = line
    g.strokeStyle = '#ff2d2d'
    g.strokeRect(...r)
  }
  const url = c.toDataURL('image/jpeg', 0.9)
  return { url, image: { mediaType: 'image/jpeg', data: url.slice(url.indexOf(',') + 1) } }
}
