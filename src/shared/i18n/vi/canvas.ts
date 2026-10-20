// Chuỗi giao diện tiếng Việt (nguồn), namespace `canvas` (lưới ô của tab Agents). Tham số dạng {tên}.
export default {
  // GridBoard
  'empty.noCells': 'Không có ô nào đang mở.',
  'empty.noAgents': 'Workspace này chưa có agent.',
  'empty.noCellsHint': 'Bấm agent ở thanh bên để mở lại ô của nó, hoặc bấm "+ Agent" (Ctrl+Shift+N) để tạo agent mới.',
  'empty.noAgentsHint': 'Bấm "+ Agent" trên thanh tiêu đề (hoặc Ctrl+Shift+N) để tạo agent.',
  'modeMain': 'Kiểu xếp: Ô chính ở trên',
  'modeEven': 'Kiểu xếp: Chia đều trên / dưới',
  'dropMain': 'Thả để thành ô chính',
  'dropSwap': 'Đổi chỗ với {name}',
  'maximized': 'Đang phóng to',
  'restore': 'Thu lại',
  'restoreTip': 'Esc / Ctrl+Shift+F',
  // Thanh tiêu đề
  'layoutMainTip': 'Ô chính ở trên — bấm để chia đều (Ctrl+Shift+G)',
  'layoutEvenTip': 'Chia đều — bấm để đưa một ô lên trên (Ctrl+Shift+G)',
  'addAgent': 'Agent',
  'addAgentTip': 'Agent mới (Ctrl+Shift+N)',
  'addMoreTip': 'Terminal mới, widget…',
  'broadcastTip': 'Phát lệnh cho nhiều agent',
  'newAgent': 'Agent mới',
  'newTerminal': 'Terminal mới',
  'widgetOpenTip': 'Đã mở — bấm để tới ô đó',
  'widgetPlaceTip': 'Mở ở cuối lưới',
  'widgetOpen': 'đang mở',
  'noWidgets': 'Chưa có widget nào — cài plugin ở Cài đặt → Plugin.'
} as const
