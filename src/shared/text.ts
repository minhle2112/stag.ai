// Hàm chữ / dãy thuần dùng chung (main, preload, renderer).

/** Nhãn chữ tắt của agent (2 ký tự): "Dev Thực Chiến" → "DT", "Tester" → "TE". */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[1][0]).toUpperCase()
}

/** Cặp chỉ số (i trong a, j trong b) của dãy con chung dài nhất theo `eq`. Dãy quá dài → chỉ ghép chữ giống hệt duy nhất. */
export function lcsPairs<T, U>(a: readonly T[], b: readonly U[], eq: (x: T, y: U) => boolean, limit = 4_000_000): Array<[number, number]> {
  const n = a.length
  const m = b.length
  if (!n || !m) return []
  if (n * m > limit) {
    const pairs: Array<[number, number]> = []
    let j0 = 0
    for (let i = 0; i < n; i++)
      for (let j = j0; j < m; j++)
        if (eq(a[i], b[j])) {
          pairs.push([i, j])
          j0 = j + 1
          break
        }
    return pairs
  }
  const w = m + 1
  const L = new Uint32Array((n + 1) * w)
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) L[i * w + j] = eq(a[i], b[j]) ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1])
  const pairs: Array<[number, number]> = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (eq(a[i], b[j])) {
      pairs.push([i, j])
      i++
      j++
    } else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) i++
    else j++
  }
  return pairs
}
