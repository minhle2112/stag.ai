import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChangedFile, Changes, DiffLine } from '@shared/files'
import { pluginErr } from '../../store/plugins'
import { highlightLines } from '../artifacts/code'

/** Tổng số dòng thêm / bớt (file nhị phân không tính). */
export function totals(files: readonly ChangedFile[]): { add: number; del: number } {
  let add = 0
  let del = 0
  for (const f of files) {
    add += f.add ?? 0
    del += f.del ?? 0
  }
  return { add, del }
}

/** Tách đường dẫn thành thư mục (kèm '/' cuối, tính từ `base`) và tên file. */
export function splitRel(rel: string, base: string): { dir: string; name: string } {
  const r = base && rel.startsWith(`${base}/`) ? rel.slice(base.length + 1) : rel
  const i = r.lastIndexOf('/') + 1
  return { dir: r.slice(0, i), name: r.slice(i) }
}

/** Phần chữ sau `@@ -1,3 +1,4 @@` của đầu đoạn (thường là tên hàm chứa đoạn đó). */
export const hunkLabel = (s: string): string => s.replace(/^@@.*?@@ ?/, '').trim()

/**
 * HTML (đã escape) của từng dòng diff. Bản cũ và bản mới tô riêng theo từng đoạn: chú thích nhiều dòng mở ở dòng bị bớt
 * không được lan sang dòng của bản mới, và không lan qua chỗ bỏ bớt dòng.
 */
export function diffHtml(lines: readonly DiffLine[], rel: string): string[] {
  const out: string[] = new Array<string>(lines.length).fill('')
  let from = 0
  const flush = (to: number): void => {
    for (const side of ['-', '+'] as const) {
      const idx: number[] = []
      for (let i = from; i < to; i++) if (lines[i].t === ' ' || lines[i].t === side) idx.push(i)
      const html = highlightLines(
        idx.map((i) => lines[i].s),
        rel
      )
      idx.forEach((i, k) => (out[i] = html[k]))
    }
  }
  lines.forEach((l, i) => {
    if (l.t !== '@') return
    flush(i)
    from = i + 1
  })
  flush(lines.length)
  return out
}

/** Kết quả gần nhất theo chỗ: mở lại tab là có ngay, không nháy trống. */
const cache = new Map<string, Changes>()
export const placeKey = (wsId: string, base: string): string => `${wsId}|${base}`

interface ChangesState {
  key: string
  data: Changes | null
  error: string | null
}

/**
 * Thay đổi git của `base`, đọc lại mỗi `every` ms khi cửa sổ đang hiện và mỗi lần cửa sổ được chọn lại. Dữ liệu không
 * đổi thì không vẽ lại. `also` chạy cùng mỗi lần đọc; hàm nó trả về được gọi cùng lúc với việc đổi dữ liệu.
 */
export function useChanges(wsId: string, base: string, every: number, also?: (next: Changes) => Promise<(() => void) | undefined>): { data: Changes | null; error: string | null; reload: () => Promise<void> } {
  const key = placeKey(wsId, base)
  const [state, setState] = useState<ChangesState>({ key, data: null, error: null })
  const alsoRef = useRef(also)
  alsoRef.current = also
  const loadRef = useRef<() => Promise<void>>(() => Promise.resolve())

  useEffect(() => {
    let dead = false
    let seq = 0
    let busy = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = async (): Promise<void> => {
      clearTimeout(timer)
      const my = ++seq
      const began = performance.now()
      busy = true
      try {
        const next = await window.stag.files.changes(wsId, base)
        const apply = dead || my !== seq ? undefined : await alsoRef.current?.(next)
        if (dead || my !== seq) return
        apply?.()
        cache.set(key, next)
        setState((s) => (s.key === key && !s.error && JSON.stringify(s.data) === JSON.stringify(next) ? s : { key, data: next, error: null }))
      } catch (e) {
        if (dead || my !== seq) return
        // Lỗi thoáng qua (vd. git đang bị khoá) thì giữ danh sách đang có.
        setState((s) => (s.key === key && s.data ? s : { key, data: cache.get(key) ?? null, error: pluginErr(e) }))
      }
      busy = false
      // Repo lớn thì git chạy lâu: giãn nhịp theo thời gian chạy để không chiếm máy.
      timer = setTimeout(tick, Math.max(every, (performance.now() - began) * 5))
    }
    const tick = (): void => {
      // Cửa sổ đang ẩn thì dừng, sự kiện hiện lại gọi tiếp.
      if (document.visibilityState === 'visible' && !busy) void load()
    }
    loadRef.current = load
    void load()
    window.addEventListener('focus', tick)
    document.addEventListener('visibilitychange', tick)
    return () => {
      dead = true
      clearTimeout(timer)
      window.removeEventListener('focus', tick)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [wsId, base, key, every])

  const reload = useCallback(() => loadRef.current(), [])
  const mine = state.key === key
  return { data: (mine ? state.data : null) ?? cache.get(key) ?? null, error: mine ? state.error : null, reload }
}
