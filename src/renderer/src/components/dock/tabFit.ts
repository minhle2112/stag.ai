/** Độ rộng (px) nhỏ nhất của một tab, như Claude Desktop: hẹp hơn thì tab vào menu, không bóp tiếp cho khó đọc. */
export const TAB_MIN = 112
/** Khung hẹp nhất: tab đang xem chỉ còn icon và nút đóng. */
const TAB_LEAST = 52
/** Nút "Tab khác" ở cuối hàng, gồm cả khoảng cách. */
export const MORE_W = 32

export interface FitOptions {
  /** Chỗ cho cả hàng tab (gồm nút "Tab khác" nếu cần). */
  room: number
  gap: number
  /** Vị trí tab đang xem (-1 = không có). */
  active: number
  /** Tab đầu tiên hiện ở lần trước: đổi tab đang hiện thì hàng đứng yên. */
  from: number
  /** Không cho tab rộng hơn mức này (vừa đóng tab, chuột còn ở trên hàng). */
  cap?: number
  /** Vừa đóng tab bằng chuột: các tab đang ẩn phía trước khoan vào lại, tab kế tiếp mới nằm đúng dưới chuột. */
  stay?: boolean
}

export interface Fit {
  /** Độ rộng từng tab; null = không đủ chỗ, nằm trong menu "Tab khác". */
  widths: Array<number | null>
  from: number
  /** Mức trần đang áp, để giữ nguyên khi đóng tab. */
  cap: number
}

/** Độ rộng một thẻ khi mức trần là `cap`. */
export const partWidth = (w: number, cap: number): number => Math.max(Math.min(w, TAB_MIN), Math.min(w, cap))

/**
 * Xếp tab vào một hàng, không cuộn: đủ chỗ thì đúng độ rộng tên; thiếu thì mọi tab dài co về cùng một mức; tới mức nhỏ nhất vẫn
 * thiếu thì các tab ngoài cùng vào menu. Tab đang xem luôn hiện. Tab chia đôi là hai thẻ dính nhau: mỗi thẻ co như một tab.
 */
export function fitTabs(natural: ReadonlyArray<number | readonly number[]>, o: FitOptions): Fit {
  const n = natural.length
  const parts = natural.map((w) => (typeof w === 'number' ? [w] : w))
  const at = (i: number, cap: number): number => parts[i].reduce((s, w) => s + partWidth(w, cap), 0)
  const sum = (a: number, b: number, cap: number): number => {
    let s = 0
    for (let i = a; i < b; i++) s += at(i, cap) + (i > a ? o.gap : 0)
    return s
  }
  let a = 0
  let b = n
  let room = o.room
  if (sum(0, n, 0) > room || (o.stay && o.from > 0)) {
    room -= MORE_W
    a = Math.max(0, Math.min(o.from, n - 1))
    if (o.active >= 0 && o.active < a) a = o.active
    b = a + 1
    while (b < n && sum(a, b + 1, 0) <= room) b++
    // Tab đang xem nằm sau: đẩy cửa sổ sang phải tới khi thấy nó.
    if (o.active >= b) {
      b = o.active + 1
      while (a < b - 1 && sum(a, b, 0) > room) a++
    }
    // Còn chỗ ở cuối dãy: kéo thêm tab phía trước vào.
    while (!o.stay && a > 0 && sum(a - 1, b, 0) <= room) a--
  }
  // Mức trần lớn nhất vẫn vừa.
  let cap = Math.min(o.cap ?? Infinity, Math.max(0, ...parts.slice(a, b).flat()))
  if (sum(a, b, cap) > room) {
    let lo = 0
    while (cap - lo > 1) {
      const mid = Math.floor((lo + cap) / 2)
      if (sum(a, b, mid) <= room) lo = mid
      else cap = mid
    }
    cap = lo
  }
  // Chỉ còn chỗ cho tab đang xem mà vẫn chật: nó co thêm.
  const last = b - a === 1 ? Math.max(TAB_LEAST, room) : Infinity
  return { widths: natural.map((_, i) => (i < a || i >= b ? null : Math.floor(Math.min(last, at(i, cap))))), from: a, cap }
}
