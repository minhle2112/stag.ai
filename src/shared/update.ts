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

export const NO_UPDATE: UpdateState = { phase: 'idle' }
