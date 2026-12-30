// Tìm và thay chữ trong một chuỗi: dùng chung cho bản hiển thị, mã nguồn và trình soạn nên kết quả ở đâu cũng như nhau.

export interface FindOpts {
  matchCase: boolean
  word: boolean
  regex: boolean
}
export interface Match {
  from: number
  to: number
}

/** Tô và đếm tối đa chừng này kết quả; "thay tất cả" thì không giới hạn. */
export const MAX_MATCHES = 5000

const escape = (s: string): string => s.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&')

/** Biểu thức cho chữ đang tìm; null = regex người dùng gõ chưa đúng. */
export function findRegex(query: string, o: FindOpts): RegExp | null {
  // Chữ có dấu có hai cách viết trong máy (dựng sẵn / tổ hợp): tìm cả hai.
  const plain = (): string => [...new Set([query.normalize('NFC'), query.normalize('NFD')])].map(escape).join('|')
  const body = o.regex ? query : plain()
  // `\b` của JavaScript không biết chữ có dấu.
  const source = o.word ? `(?<![\\p{L}\\p{N}\\p{M}_])(?:${body})(?![\\p{L}\\p{N}\\p{M}_])` : body
  const flags = `gm${o.matchCase ? '' : 'i'}`
  try {
    return new RegExp(source, `${flags}u`)
  } catch {
    if (!o.regex) return null
  }
  try {
    // Chế độ `u` khắt khe với dấu \ thừa (vd. `\-`).
    return new RegExp(o.word ? `\\b(?:${body})\\b` : body, flags)
  } catch {
    return null
  }
}

function* scan(text: string, re: RegExp): Generator<RegExpExecArray> {
  re.lastIndex = 0
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m[0]) yield m
    // Khớp rỗng (vd. `a*`): bỏ, bước tiếp.
    else re.lastIndex++
  }
}

export function findAll(text: string, re: RegExp, max = MAX_MATCHES): Match[] {
  const out: Match[] = []
  for (const m of scan(text, re)) {
    out.push({ from: m.index, to: m.index + m[0].length })
    if (out.length >= max) break
  }
  return out
}

/** Kết quả đầu tiên từ vị trí `at` trở đi, hết thì vòng về đầu; -1 = không có. */
export function nextIndex(matches: readonly Match[], at: number): number {
  if (!matches.length) return -1
  const i = matches.findIndex((m) => m.from >= at)
  return i < 0 ? 0 : i
}

/** Chữ thay vào. Regex: hiểu `$1`, `$&`, `$<tên>`, `$$`, `\n`, `\t`; tìm thường thì chèn nguyên văn. */
function expand(template: string, m: RegExpExecArray, regex: boolean): string {
  if (!regex) return template
  return template.replace(/\\([nt\\])|\$(?:(\$)|(&)|(\d{1,2})|<([^>]+)>)/g, (all, esc?: string, dollar?: string, whole?: string, n?: string, name?: string) => {
    if (esc) return esc === 'n' ? '\n' : esc === 't' ? '\t' : '\\'
    if (dollar) return '$'
    if (whole) return m[0]
    if (n) return Number(n) > 0 && Number(n) < m.length ? (m[Number(n)] ?? '') : all
    return m.groups && name! in m.groups ? (m.groups[name!] ?? '') : all
  })
}

/** Các chỗ cần đổi; `only` = chỉ kết quả bắt đầu ở đó. */
export function replacements(text: string, re: RegExp, template: string, regex: boolean, only?: number): Array<Match & { insert: string }> {
  const out: Array<Match & { insert: string }> = []
  for (const m of scan(text, re)) {
    if (only !== undefined && m.index !== only) continue
    out.push({ from: m.index, to: m.index + m[0].length, insert: expand(template, m, regex) })
    if (only !== undefined) break
  }
  return out
}
