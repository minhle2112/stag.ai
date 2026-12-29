// Chuỗi giao diện tiếng Việt (nguồn), namespace `composer` (ô soạn tin: menu /, @ file, đính kèm, model / quyền). Tham số dạng {tên}.
export default {
  'menu.keys': '↑↓ chọn · Enter chèn · Esc đóng',

  // Bảng lệnh /
  'slash.title': 'Lệnh',
  'slash.filter': 'Gõ để lọc',
  'slash.skills': 'Skill',
  'slash.allSkills': 'Tất cả skill',
  'slash.allCommands': 'Tất cả lệnh',
  'slash.plugins': 'Plugin',
  'slash.compact': 'Nén phiên',
  'slash.newTip': 'Xoá chat này và mở phiên mới · /new <việc> thì giao luôn việc đó',
  'slash.btw': 'Side chat',
  'slash.btwTip': 'Hỏi thêm ở khung bên, không ngắt việc agent đang làm',
  'slash.btwHint': '[câu hỏi]',
  'slash.loading': 'Đang tải danh sách lệnh…',
  'slash.empty': 'Không có lệnh nào khớp. Enter vẫn gửi như tin thường.',

  // Bảng @
  'at.title': 'Nhắc tới',
  'at.files': 'File trong dự án',
  'at.loading': 'Đang đọc danh sách file…',
  'at.noFile': 'Không có file nào khớp',
  'at.empty': 'Không có file hay cửa sổ nào khớp',

  // Nút +
  'placeholder': 'Gõ / để dùng lệnh',
  'plus.tip': 'Thêm vào tin',
  'plus.attach': 'Thêm file hoặc ảnh',
  'plus.folder': 'Thêm thư mục',
  'plus.slash': 'Lệnh và skill',
  'folder.failed': 'Không thêm được thư mục: {error}',

  // Đính kèm
  'attach.readFailed': 'Không đọc được {name}',
  'attach.pdfTooBig': 'PDF trong một tin tối đa {size} MB',
  'attach.noPath': 'Không lấy được đường dẫn của file này',
  'attach.remove': 'Bỏ file',
  'drop': 'Thả vào đây để đính kèm',
  'quote.remove': 'Bỏ trích dẫn',

  // Model, effort, quyền, context
  'model.title': 'Model',
  'model.default': 'Mặc định',
  'model.more': 'Model khác',
  'perm.title': 'Chế độ quyền',
  'model.settings': 'Cài đặt model…',
  'effort.title': 'Mức suy nghĩ',
} as const
