// Vị trí nút nổi "Trích dẫn" cạnh đoạn chữ đang bôi đen. Thuần số → test được trong Node.

export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

const GAP = 6
const EDGE = 4

/**
 * Đổi khung `r` (px màn hình) sang toạ độ trong `host`. Ô chat được phóng bằng CSS `zoom` (và có thể nằm dưới
 * `transform`), nên tỉ lệ đo thẳng từ chính host: cạnh trên màn hình / cạnh trong bố cục.
 */
export function toLocal(r: Box, host: Box, layoutWidth: number): Box {
  const k = layoutWidth > 0 && host.right > host.left ? (host.right - host.left) / layoutWidth : 1
  return { left: (r.left - host.left) / k, top: (r.top - host.top) / k, right: (r.right - host.left) / k, bottom: (r.bottom - host.top) / k }
}

/**
 * Chỗ đặt thanh nút `w`×`h` cho vùng chọn `sel`, trong khung `W`×`H` (cùng hệ toạ độ): trên vùng chọn, không đủ chỗ thì
 * xuống dưới, vẫn không đủ (chọn dài hơn cả khung) thì nằm sát mép trên. Luôn nằm trọn trong khung: vùng chọn đã cuộn
 * khuất thì bám mép gần nó nhất.
 */
export function placeBar(sel: Box, w: number, h: number, W: number, H: number): { left: number; top: number } {
  let top = sel.top - GAP - h
  if (top < EDGE) top = sel.bottom + GAP
  if (sel.top >= H) top = H - EDGE - h
  else if (top + h > H - EDGE) top = EDGE
  const mid = (Math.max(sel.left, 0) + Math.min(sel.right, W)) / 2
  const left = Math.max(EDGE, Math.min(mid - w / 2, W - w - EDGE))
  return { left, top: Math.max(EDGE, top) }
}

/** Chữ bôi đen để trích: bỏ dòng trống thừa mà trình duyệt chèn giữa các khối. */
export function quoteText(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
