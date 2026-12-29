import { useEffect, useState } from 'react'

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
