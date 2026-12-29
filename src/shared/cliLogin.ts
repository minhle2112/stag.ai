/**
 * Đăng nhập / đăng xuất Claude Code, Codex, Antigravity từ bảng usage ở thanh trạng thái: app chạy ngầm lệnh của chính
 * CLI (main/cliLogin.ts), người dùng chỉ xác nhận trong trình duyệt. CLI tự lưu đăng nhập, app không đọc token.
 */
import type { CliAdapterId } from './types'

export const CLI_LOGIN_IDS: readonly CliAdapterId[] = ['claude', 'codex', 'antigravity']

export interface CliLoginState {
  phase:
    | 'idle'
    /** Đang mở CLI, chưa có trang đăng nhập. */
    | 'starting'
    /** Chờ người dùng xác nhận trong trình duyệt. */
    | 'waiting'
    /** CLI báo xong, đang hỏi lại tài khoản. */
    | 'finishing'
    | 'signingOut'
  /** Có trang đăng nhập để mở lại. */
  hasPage: boolean
  /** CLI nhận mã dán tay (trang đăng nhập hiện mã thay vì tự quay về). */
  takesCode: boolean
  /** Lần đăng nhập / đăng xuất vừa rồi hỏng. */
  error?: string
}

export const IDLE_LOGIN: CliLoginState = { phase: 'idle', hasPage: false, takesCode: false }
