// Bản mới của app (Cài đặt → Giới thiệu): app hỏi GitHub Releases khi người dùng bấm, tải về rồi cài.

export const RELEASES_URL = 'https://github.com/minhle2112/stag.ai/releases'
/** Trang "Có gì mới" của một bản. */
export const releaseUrl = (version: string): string => `${RELEASES_URL}/tag/v${version}`

export type UpdateState =
  | { phase: 'idle' }
  | { phase: 'checking' }
  /** Đang dùng bản mới nhất. */
  | { phase: 'latest' }
  | { phase: 'available'; version: string }
  | { phase: 'downloading'; version: string; percent: number }
  /** Tải và kiểm tra xong, chờ người dùng cho khởi động lại. */
  | { phase: 'ready'; version: string }
  /** `version` có = hỏng lúc tải bản đó, không có = hỏng lúc hỏi. */
  | { phase: 'failed'; error: string; version?: string }

/** Danh sách bản phát hành (có phần "có gì mới" dạng markdown) của GitHub. */
export const RELEASES_API = 'https://api.github.com/repos/minhle2112/stag.ai/releases?per_page=30'

/** Những gì đổi trong một bản. */
export interface ReleaseNotes {
  version: string
  /** Markdown, đã bỏ phần cách cài và mã kiểm tra (app tự lo hai việc đó). */
  text: string
}

const VERSION = /^v?(\d+)\.(\d+)\.(\d+)$/

/** So hai số bản "1.2.3": âm = `a` cũ hơn. */
export function compareVersions(a: string, b: string): number {
  const x = VERSION.exec(a)
  const y = VERSION.exec(b)
  if (!x || !y) return 0
  for (let i = 1; i <= 3; i++) if (x[i] !== y[i]) return Number(x[i]) - Number(y[i])
  return 0
}

/** Phần người dùng app cần đọc trong bài phát hành: bỏ mục "Install" / "Checksum" và dòng tiêu đề "What's new" (giao diện đã ghi). */
export function notesText(body: string): string {
  const out: string[] = []
  let skip = false
  for (const line of body.split(/\r?\n/)) {
    const h = /^##\s+(.+?)\s*$/.exec(line)
    if (h) {
      skip = /^(install|checksum)/i.test(h[1])
      if (/^what.s new$/i.test(h[1])) continue
    }
    if (!skip) out.push(line)
  }
  return out.join('\n').trim()
}

/** Các bản `hits` chấp nhận trong câu trả lời của GitHub, mới nhất trước. Bản nháp, bản thử và bản không ghi gì thì bỏ. */
export function releaseNotes(list: unknown, hits: (version: string) => boolean): ReleaseNotes[] {
  if (!Array.isArray(list)) return []
  return (list as { tag_name?: unknown; body?: unknown; draft?: unknown; prerelease?: unknown }[])
    .filter((r) => !!r && !r.draft && !r.prerelease && typeof r.tag_name === 'string' && VERSION.test(r.tag_name))
    .map((r) => ({ version: String(r.tag_name).replace(/^v/, ''), text: typeof r.body === 'string' ? notesText(r.body) : '' }))
    .filter((r) => r.text && hits(r.version))
    .sort((a, b) => compareVersions(b.version, a.version))
}

export const NO_UPDATE: UpdateState = { phase: 'idle' }
