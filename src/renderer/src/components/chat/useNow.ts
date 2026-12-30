import { useEffect, useState, useSyncExternalStore } from 'react'

/** Giờ hiện tại, chạy từng giây chỉ khi `on` và cửa sổ đang hiện. */
export function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!on) return
    let timer: ReturnType<typeof setInterval> | null = null
    const sync = (): void => {
      if (timer) clearInterval(timer)
      timer = null
      if (document.hidden) return
      setNow(Date.now())
      timer = setInterval(() => setNow(Date.now()), 1000)
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    return () => {
      if (timer) clearInterval(timer)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [on])
  return now
}

// Một đồng hồ chung cho mọi dòng "5 phút trước" (hội thoại dài có hàng trăm dòng).
const waiting = new Set<() => void>()
let ticker: ReturnType<typeof setInterval> | null = null

function onMinute(fn: () => void): () => void {
  waiting.add(fn)
  ticker ??= setInterval(() => waiting.forEach((f) => f()), 60_000)
  return () => {
    waiting.delete(fn)
    if (waiting.size || !ticker) return
    clearInterval(ticker)
    ticker = null
  }
}

/** Vẽ lại mỗi phút. */
export function useMinute(): void {
  useSyncExternalStore(onMinute, () => Math.floor(Date.now() / 60_000))
}
