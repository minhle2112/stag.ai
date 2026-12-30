// Hợp đồng dữ liệu của ô chat (Claude Code chạy `-p --input-format stream-json --output-format stream-json`; Codex chạy
// `codex app-server`, sự kiện được dịch sang cùng các mục này, tên tool theo quy ước của Claude — xem main/chat/codexProtocol.ts).
// Main giữ danh sách `ChatItem` của từng agent làm nguồn sự thật và đẩy thay đổi sang renderer; renderer chỉ vẽ.
// Quyết định thiết kế: vault `50 Decisions/2026-10-10 Chat-style agent cell postponed to the design phase.md`.

import type { PermissionMode } from './types'

/** Một khối trong tin nhắn của assistant. */
export type ChatBlock =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | {
      type: 'tool'
      /** id tool_use của Claude (khoá để ghép kết quả và thẻ xin quyền). */
      toolUseId: string
      /** Tên tool: Bash, Read, Edit, Write, Grep, Glob, WebFetch, Task, mcp__stag__task_start… */
      name: string
      /** Tham số tool (đã parse; đang stream thì có thể chưa đủ → {}). */
      input: unknown
      state: 'running' | 'ok' | 'error' | 'denied'
      /** Kết quả (cắt tối đa 20 000 ký tự, xem `truncated`). */
      output?: string
      truncated?: boolean
      /** Ảnh trong kết quả tool (chụp màn hình, Read ảnh…), xem CHAT_IMAGES_KEPT. */
      images?: ChatImage[]
      /** Tool gọi agent con (Task / Agent): việc bên trong của nó theo thứ tự (chữ, suy nghĩ, tool; agent con lồng nhau nằm trong children của tool đó). */
      children?: ChatBlock[]
      /** Tác vụ (agent con / lệnh nền) do tool này mở: khoá trong ChatState.tasks. */
      taskId?: string
      /** Tool Workflow của Claude Code: tiến độ sống của workflow nó mở. */
      workflow?: ChatWorkflow
    }

export type ChatItem =
  | {
      kind: 'user'
      id: string
      at: string
      text: string
      /** Số ảnh đính kèm (chỉ để hiện "+N ảnh"; ảnh không lưu lại trong danh sách). */
      images?: number
      /** Ảnh thật để hiện (có thể vắng với mục cũ, khi đó chỉ còn số `images`). */
      imageData?: ChatImage[]
      /** Tên file tài liệu đính kèm (PDF…). */
      docs?: string[]
      /** 'user' = người dùng gõ; 'agent' = agent khác gửi (agent_send / bàn giao / việc đầu tiên); 'app' = lời mở của app. */
      origin: 'user' | 'agent' | 'app'
      /** origin = 'agent': tên agent gửi. */
      from?: string
    }
  | {
      kind: 'assistant'
      id: string
      at: string
      blocks: ChatBlock[]
      /** Đang stream (chưa có message hoàn chỉnh). */
      streaming?: boolean
      model?: string
    }
  | {
      /** Claude xin quyền chạy một tool (control_request can_use_tool) hoặc app hỏi (khoá phạm vi, connector). */
      kind: 'ask'
      id: string
      at: string
      requestId: string
      toolUseId?: string
      tool: string
      input: unknown
      /** Lý do / mô tả ngắn (đường dẫn file, lệnh…). */
      reason?: string
      /** Gợi ý của Claude kiểu "luôn cho phép trong phiên" (hiện nút Luôn cho phép khi có). */
      canRemember: boolean
      state: 'pending' | 'allowed' | 'denied' | 'cancelled'
    }
  | { kind: 'notice'; id: string; at: string; level: 'info' | 'warn' | 'error'; text: string }
  | {
      /** Kết quả một lệnh `/` chạy tại chỗ, không qua model (/context, /usage, /theme bị từ chối…). `text` là Markdown. */
      kind: 'command'
      id: string
      at: string
      /** Tên lệnh không có `/` (vắng = không rõ). */
      name?: string
      text: string
      /** Lệnh cần terminal nên không chạy được ở đây (local_command_outcome.kind = unavailable_headless). */
      unavailable?: boolean
    }
  | {
      /** Mốc nén context (system/compact_boundary). */
      kind: 'compact'
      id: string
      at: string
      trigger: 'manual' | 'auto'
      preTokens?: number
      postTokens?: number
    }
  | {
      /** Dòng tổng kết cuối mỗi lượt (kết quả `result`). */
      kind: 'turn'
      id: string
      at: string
      durationMs: number
      costUsd?: number
      /** 'success' | 'error_during_execution' | 'error_max_turns' | 'interrupted' … */
      outcome: string
    }

export type ChatPhase =
  /** Chưa có tiến trình (chưa mở hoặc đã dừng). */
  | 'off'
  /** Tiến trình đang khởi động, chưa nhận lượt đầu. */
  | 'starting'
  /** Chờ người dùng gõ. */
  | 'idle'
  /** Đang chạy một lượt. */
  | 'busy'
  /** Đang chờ người dùng duyệt một thẻ `ask`. */
  | 'waiting'

export interface ChatQuotaWindow {
  /** 0..1 */
  utilization: number
  /** epoch giây */
  resetsAt: number
}

export interface ChatState {
  phase: ChatPhase
  /** Lượt đang chạy bắt đầu lúc nào (epoch ms, giờ máy); vắng = không có lượt. */
  turnStartedAt?: number
  sessionId?: string
  model?: string
  /** Token context hiện tại / kích thước cửa sổ (từ usage của assistant + modelUsage.contextWindow). */
  contextUsed?: number
  contextSize?: number
  /** Tổng chi phí quy đổi của phiên (USD, chỉ để tham khảo; gói Pro / Max không tính tiền theo token). */
  costUsd?: number
  quota?: { fiveHour?: ChatQuotaWindow; sevenDay?: ChatQuotaWindow }
  /** Mức suy nghĩ của phiên ('' / vắng = mặc định của CLI). */
  effort?: string
  /** Quyền thật của phiên lúc này (CLI báo; đổi được giữa phiên). */
  permissionMode?: PermissionMode
  /** Đang nén context. */
  compacting?: boolean
  /** Tác vụ của phiên: agent con + lệnh nền (đang chạy, và vài tác vụ vừa xong), cũ → mới. */
  tasks?: ChatTask[]
}

/** Một dynamic workflow (tool Workflow của Claude Code): các giai đoạn và agent của nó. */
export interface ChatWorkflow {
  name: string
  description?: string
  status: ChatTask['status']
  /** epoch ms. */
  startedAt: number
  endedAt?: number
  tokens?: number
  phases: string[]
  agents: ChatWorkflowAgent[]
  /** Agent không giữ lại vì quá nhiều. */
  more?: number
}

export interface ChatWorkflowAgent {
  /** Số thứ tự trong workflow (từ 1). */
  id: number
  label: string
  /** Giai đoạn (vị trí trong `phases`, -1 = không thuộc giai đoạn nào). */
  phase: number
  state: 'queued' | 'running' | 'done' | 'failed' | 'stopped'
  model?: string
  tokens?: number
  tools?: number
  startedAt?: number
  ms?: number
  /** Đầu câu trả lời của agent, hoặc lý do lỗi. */
  result?: string
}

/** Một agent con / lệnh chạy nền của phiên. */
export interface ChatTask {
  id: string
  toolUseId?: string
  kind: 'agent' | 'shell' | 'workflow' | 'other'
  description: string
  /** Kiểu agent con (general-purpose…). */
  agentType?: string
  background: boolean
  status: 'running' | 'completed' | 'failed' | 'stopped'
  /** epoch ms (giờ máy). */
  startedAt: number
  endedAt?: number
  tokens?: number
  toolUses?: number
  /** Việc đang làm ("Reading note.txt"). */
  activity?: string
  summary?: string
}

/** Một lệnh `/` (lệnh có sẵn, skill, plugin). */
export interface ChatCommand {
  name: string
  description: string
  argumentHint?: string
  aliases?: string[]
  builtin?: boolean
}

export interface ChatModelInfo {
  /** Giá trị gửi lại khi đổi model ('default', 'opus', id đầy đủ…). */
  value: string
  /** Id thật (để biết model đang dùng là mục nào). */
  resolved?: string
  label: string
  description?: string
  /** Mức effort nhận được; vắng / rỗng = model không có effort. */
  efforts?: string[]
  auto?: boolean
}

/**
 * Những gì phiên cho chọn. Tách khỏi ChatState vì to (hàng trăm lệnh) mà hiếm đổi. Trường vắng = CLI này không hỗ trợ
 * → giao diện ẩn phần đó.
 */
export interface ChatCatalog {
  commands?: ChatCommand[]
  models?: ChatModelInfo[]
  /** Quyền đổi được giữa phiên. */
  permissionModes?: PermissionMode[]
  /** Dừng được từng tác vụ. */
  canStopTask?: boolean
  /** Hỏi được bảng chi tiết context. */
  canContext?: boolean
  /** Gõ "ultracode" trong tin thì lượt đó được chạy dynamic workflow (Claude Code, model có hỗ trợ). */
  canUltracode?: boolean
  /** Thêm được thư mục làm việc giữa phiên. */
  canAddFolder?: boolean
}

/** Bảng chi tiết context (get_context_usage). */
export interface ChatContextUsage {
  model?: string
  totalTokens: number
  maxTokens: number
  percentage: number
  autoCompactAt?: number
  categories: Array<{ name: string; tokens: number; kind?: string; deferred?: boolean }>
  /** Phần lớn nhất trong từng nhóm (file bộ nhớ, tool MCP, skill, agent), nhiều → ít. */
  details: Array<{ group: 'memory' | 'mcp' | 'skills' | 'agents'; name: string; tokens: number }>
}

/** Điều khiển phiên đang chạy (không phải tin nhắn). Main lưu model / effort / quyền vào agent để phiên sau giữ nguyên. */
export type ChatControl =
  | { type: 'model'; model: string }
  | { type: 'effort'; effort: string }
  | { type: 'permission'; mode: PermissionMode }
  | { type: 'stopTask'; taskId: string }

/** main → renderer. */
export type ChatEvent =
  /** Thay toàn bộ danh sách (mở ô, tiếp tục phiên, nạp lịch sử). */
  | { type: 'reset'; agentId: string; items: ChatItem[]; state: ChatState; /** Giữa phiên (/clear): tin đang xếp hàng vẫn còn. */ live?: boolean }
  /** Thêm một mục mới hoặc thay mục cùng `id` (stream: cùng id assistant được gửi lại nhiều lần). */
  | { type: 'upsert'; agentId: string; item: ChatItem }
  | { type: 'state'; agentId: string; state: ChatState }
  | { type: 'catalog'; agentId: string; catalog: ChatCatalog }

export interface ChatImage {
  /** image/png, image/jpeg, image/gif, image/webp */
  mediaType: string
  /** base64, không có tiền tố data: */
  data: string
}

/** Tài liệu PDF gửi kèm tin. */
export interface ChatDoc {
  name: string
  mediaType: 'application/pdf'
  /** base64, không có tiền tố data: */
  data: string
}

const SIDE = 'side:'
/** Side chat (/btw) của một agent dùng chung đường đi của ô chat (sự kiện, gửi, ngắt, xin quyền) dưới id riêng này. */
export const sideId = (agentId: string): string => `${SIDE}${agentId}`
/** Agent chính của một id side chat; id thường → null. */
export const sideParent = (id: string): string | null => (id.startsWith(SIDE) ? id.slice(SIDE.length) : null)

export interface ChatSendRequest {
  agentId: string
  text: string
  images?: ChatImage[]
  docs?: ChatDoc[]
}

export interface ChatPermissionAnswer {
  agentId: string
  requestId: string
  behavior: 'allow' | 'deny'
  /** allow + true: áp dụng gợi ý "luôn cho phép" của Claude (permission_suggestions) cho phần còn lại của phiên. */
  remember?: boolean
  /**
   * allow: thay tham số tool bằng bản này. Dùng cho tool AskUserQuestion (trả `{ ...input, answers: { "<câu hỏi>": "<nhãn đã chọn>" } }`)
   * — bỏ trống = giữ nguyên tham số Claude đã gửi.
   */
  updatedInput?: unknown
}

export interface ChatSnapshot {
  items: ChatItem[]
  state: ChatState
  catalog?: ChatCatalog
}

/** Chỉ giữ dữ liệu của chừng này ảnh mới nhất trong hội thoại (base64 nặng); ảnh cũ hơn còn lại số lượng / nhãn. */
export const CHAT_IMAGES_KEPT = 40

/** Số ký tự tối đa của output một tool giữ trong danh sách. */
export const CHAT_OUTPUT_MAX = 20_000
