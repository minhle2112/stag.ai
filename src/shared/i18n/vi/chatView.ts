// Chuỗi giao diện tiếng Việt (nguồn), namespace `chatView` (hội thoại: lệnh, nén, agent con, ảnh, kiểu xem, trích dẫn). Tham số dạng {tên}.
export default {
  // Kết quả lệnh /
  'cmd.unavailable': '/{name} cần terminal nên không chạy được ở đây',
  'cmd.unavailableAny': 'Lệnh này cần terminal nên không chạy được ở đây',
  'cmd.result': 'Kết quả lệnh',
  'cmd.done': 'Đã chạy xong',

  // Mốc nén context
  'compact.manual': 'Đã nén context',
  'compact.auto': 'Tự nén context',
  'compact.change': '{from} → {to} token',
  'compact.from': 'từ {from} token',
  'compact.running': 'Đang nén context…',

  // Kiểu xem
  'mode.title': 'Kiểu xem',
  'mode.tip': 'Kiểu xem: {mode}',
  'mode.normal': 'Thường',
  'mode.normalHint': 'Gom các bước lại, ẩn suy nghĩ',
  'mode.thinking': 'Suy nghĩ',
  'mode.thinkingHint': 'Hiện suy nghĩ, các bước vẫn gom',
  'mode.verbose': 'Chi tiết',
  'mode.verboseHint': 'Mở hết: tham số và kết quả từng bước',

  // Trích dẫn, chép
  'quote': 'Trích dẫn',
  'copyMessage': 'Chép tin này',
  'copyResult': 'Chép kết quả',

  // Ảnh
  'image.open': 'Xem ảnh lớn',
  'image.viewer': 'Xem ảnh',
  'image.prev': 'Ảnh trước',
  'image.next': 'Ảnh sau',

  // Agent con / tác vụ nền
  'agent.inside': 'Việc bên trong',
  'agent.earlier': 'Hiện {count} mục trước đó',
  'agent.report': 'Kết quả',
  'agent.raw': 'Bản gốc',
  'agent.working': 'Đang làm…',
  'agent.background': 'Đang chạy nền',
  'agent.failed': 'Bị lỗi',
  'agent.stopped': 'Đã dừng',
  'agent.tools': '{count} lần gọi tool',
  'agent.tokens': '{n} token',

  // Tool chỉ Antigravity có
  'tool.listDir': 'Xem thư mục',
  'tool.image': 'Tạo ảnh',
  'tool.message': 'Nhắn agent con',
  'tool.task': 'Xem tác vụ nền',
  'tool.subagents': 'Quản lý agent con',
  'tool.workflow': 'Chạy workflow',
  'tool.schedule': 'Hẹn giờ',
  'tool.browser': 'Dùng trình duyệt',

  // Khác
  'unknown': 'Nội dung lạ: {name}',
  'inPath': 'trong {path}',

  // Thẻ dynamic workflow (WorkflowCard.tsx)
  'workflow.title': 'Dynamic workflow',
  'workflow.starting': 'Đang mở workflow',
  'workflow.ran': 'Đã chạy workflow',
  'workflow.ranFailed': 'Workflow lỗi',
  'workflow.ranStopped': 'Đã dừng workflow',
  'workflow.dots': '{done}/{total} agent xong, {running} đang chạy, {failed} lỗi',
  'workflow.count.running': '{count} đang chạy',
  'workflow.count.failed': '{count} lỗi',
  'workflow.count.queued': '{count} đang chờ',
  'workflow.count.done': '{count} xong',
  'workflow.count.stopped': '{count} đã dừng',
  'workflow.col.agent': 'Agent',
  'workflow.col.tokens': 'Token',
  'workflow.col.time': 'Thời gian',
  'workflow.state.queued': 'đang chờ',
  'workflow.state.running': 'đang chạy',
  'workflow.state.done': 'xong',
  'workflow.state.failed': 'lỗi',
  'workflow.state.stopped': 'đã dừng',
  'workflow.agents': '{count} agent',
  'workflow.moreAgents': '{count} agent nữa',
  'workflow.noPhase': 'Agent khác',
  'workflow.stop': 'Dừng workflow',
  'workflow.script': 'Script'
} as const
