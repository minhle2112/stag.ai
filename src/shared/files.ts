// Khung bên (Files, Changes): kiểu dữ liệu đi qua IPC. Mọi `rel` / `base` / `dir` là đường dẫn '/' tính từ GỐC WORKSPACE
// ('' = gốc), nên dùng thẳng được với window.stag.artifacts.* (đọc chữ, byte, mở, hiện trong Explorer).

/** Một mục trong thư mục (cây file mở tới đâu đọc tới đó). */
export interface DirEntry {
  name: string
  dir: boolean
  /** Bị .gitignore bỏ qua (hiện mờ). */
  ignored?: boolean
}

/** Bản để sửa bằng tay (chữ không BOM, xuống dòng \n). locked = không phải chữ UTF-8 hoặc thuộc .git. */
export type FileEdit = { status: 'ok'; text: string } | { status: 'locked' | 'tooBig' | 'missing' }

/** Mọi file dưới `base` (bỏ file bị .gitignore, .git, node_modules), để lọc theo tên. */
export interface FileList {
  files: string[]
  /** Đã cắt bớt vì quá nhiều. */
  more: boolean
}

/** Một dòng khớp khi tìm trong nội dung file. */
export interface TextHit {
  rel: string
  /** Số dòng, từ 1. */
  line: number
  /** Chữ của dòng (đã cắt quanh chỗ khớp nếu quá dài). */
  text: string
  /** Vị trí khớp trong `text`. */
  at: number
  len: number
}

export interface TextHits {
  hits: TextHit[]
  more: boolean
}

export type ChangeStatus = 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked' | 'conflict'

export interface ChangedFile {
  rel: string
  /** Tên cũ (đổi tên). */
  from?: string
  status: ChangeStatus
  /** Số dòng thêm / bớt so với HEAD; null = file nhị phân hoặc quá lớn để đếm. */
  add: number | null
  del: number | null
}

/** Thay đổi chưa commit của repo git chứa `base` (chỉ phần nằm dưới `base`). */
export type Changes = { status: 'ok'; branch: string | null; files: ChangedFile[]; more: boolean } | { status: 'noRepo' } | { status: 'noGit' }

/** Một dòng diff: ' ' giữ nguyên, '+' thêm, '-' bớt, '@' đầu đoạn (chỗ bỏ qua các dòng không đổi). */
export interface DiffLine {
  t: ' ' | '+' | '-' | '@'
  /** Số dòng ở bản cũ / bản mới. */
  a?: number
  b?: number
  s: string
}

export type FileDiff = { status: 'ok'; lines: DiffLine[]; truncated: boolean } | { status: 'binary' } | { status: 'missing' }
