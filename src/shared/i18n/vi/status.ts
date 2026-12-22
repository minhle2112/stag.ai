// Chuỗi giao diện tiếng Việt (nguồn), namespace `status`: trạng thái agent, context, thời gian ngắn. Tham số dạng {tên}.
export default {
  'wait.turn': 'chờ bạn trả lời',
  'wait.permission': 'cần bạn duyệt quyền',
  'wait.question': 'đang hỏi bạn',
  'wait.idle': 'chờ bạn lâu rồi',
  'wait.interrupted': 'bạn đã ngắt',
  'terminal.opening': 'đang mở terminal',
  'terminal.closed': 'terminal đã đóng',
  'terminal.open': 'terminal',
  'session.opening': 'đang mở phiên',
  'session.stopped': 'phiên đã dừng',
  'session.running': 'đang chạy',
  'session.starting': 'đang khởi động',
  'session.runningTool': 'đang chạy {tool}',
  'session.working': 'đang làm',
  'ctx.compactAt': 'tự nén ở {tokens}',
  'ctx.unknownSize': 'Context: {used} token (chưa biết kích thước cửa sổ)',
  'ctx.known': 'Context: {used} / {size} token ({percent}%)',
  'ago.minutes': '{count} phút',
  'ago.hours': '{count} giờ',
  'ago.days': '{count} ngày'
} as const
