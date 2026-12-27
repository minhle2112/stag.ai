import { useEffect, useState } from 'react'
import { indexFiles, type IndexedFile } from '../dock/fileSearch'

// Danh sách file của thư mục làm việc cho bảng `@`. Đọc cả cây file là việc nặng nên giữ lại một lúc: gõ `@` lần sau thì
// hiện ngay bản cũ, đồng thời đọc lại nếu đã quá FRESH_MS.
const FRESH_MS = 15_000
const KEEP = 4

interface Listing {
  at: number
  files: IndexedFile[]
}
const cache = new Map<string, Listing>()
const inflight = new Map<string, Promise<IndexedFile[]>>()

function load(key: string, wsId: string, base: string): Promise<IndexedFile[]> {
  const going = inflight.get(key)
  if (going) return going
  const p = window.stag.files
    .all(wsId, base)
    .then((r) => {
      const files = indexFiles(r.files, base)
      cache.delete(key)
      cache.set(key, { at: Date.now(), files })
      // Map giữ thứ tự thêm: bỏ danh sách lâu không dùng nhất.
      if (cache.size > KEEP) cache.delete(cache.keys().next().value!)
      return files
    })
    .finally(() => inflight.delete(key))
  inflight.set(key, p)
  return p
}

/** File trong `base` của workspace (đọc khi `open`). null = đang đọc lần đầu. */
export function useSessionFiles(wsId: string, base: string, open: boolean): IndexedFile[] | null {
  const key = `${wsId}|${base}`
  const [got, setGot] = useState<{ key: string; files: IndexedFile[] } | null>(null)
  useEffect(() => {
    if (!open) return
    const kept = cache.get(key)
    if (kept) setGot({ key, files: kept.files })
    if (kept && Date.now() - kept.at < FRESH_MS) return
    let alive = true
    load(key, wsId, base)
      .then((files) => alive && setGot({ key, files }))
      // Lỗi đọc mà chưa có bản nào: coi như không có file, phần cửa sổ vẫn dùng được.
      .catch(() => alive && !kept && setGot({ key, files: [] }))
    return () => {
      alive = false
    }
  }, [key, wsId, base, open])
  return got?.key === key ? got.files : null
}
