/**
 * Đồ của một tab mà mỗi cửa sổ chỉ giữ trong bộ nhớ (chỗ đang đọc, đang xem hay sửa, chữ gõ dở…): tab sang cửa sổ khác thì
 * mang theo. Gửi qua localStorage vì lúc đó cửa sổ mới còn chưa mở.
 */
interface Carrier {
  take: (wsId: string, key: string) => unknown
  put: (v: unknown) => void
}

export const CARRY_KEY = 'stag.carry'
const carriers = new Map<string, Carrier>()

export const carry = (name: string, c: Carrier): void => void carriers.set(name, c)

/** Mục của tab trong bảng có khoá `<ws>|<tab>` hoặc `<ws>|<tab>|…`. */
export function carryMap<T>(name: string, map: Map<string, T>): void {
  carry(name, {
    take: (wsId, key) => {
      const id = `${wsId}|${key}`
      const mine = [...map].filter(([k]) => k === id || k.startsWith(`${id}|`))
      return mine.length ? mine : undefined
    },
    put: (v) => {
      for (const [k, x] of v as Array<[string, T]>) map.set(k, x)
    }
  })
}

export function pack(wsId: string, keys: readonly string[]): void {
  const out: Record<string, unknown[]> = {}
  for (const [name, c] of carriers)
    for (const key of keys) {
      const v = c.take(wsId, key)
      if (v !== undefined) (out[name] ??= []).push(v)
    }
  try {
    localStorage.setItem(CARRY_KEY, JSON.stringify({ at: Date.now(), out }))
  } catch {
    // Không ghi được thì tab mở ra như mới.
  }
}

/** Nhận đồ của tab vừa chuyển tới. Cũ hơn vài giây là của lần trước. */
export function unpack(raw: string | null): void {
  try {
    const v = JSON.parse(raw ?? 'null') as { at: number; out: Record<string, unknown[]> } | null
    if (!v || Date.now() - v.at > 10_000) return
    for (const [name, list] of Object.entries(v.out)) for (const x of list) carriers.get(name)?.put(x)
  } catch {
    // Bản ghi hỏng: bỏ.
  }
}

export const unpackSaved = (): void => unpack(localStorage.getItem(CARRY_KEY))
