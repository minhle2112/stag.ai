// Phím tắt trong app (Cài đặt → Phím tắt): danh sách, phím mặc định, đọc phím từ sự kiện, trùng phím. Dùng chung cho giao diện
// và main (trang web ở khung Browser giữ bàn phím nên main phải tự bắt phím ở đó). Phím nói và phím dừng computer use có cài
// đặt riêng.

/** Nhóm trong trang cài đặt, theo thứ tự hiện. */
export type HotkeyGroup = 'app' | 'workspace' | 'cells' | 'panel' | 'chat' | 'vault'

interface HotkeyDef {
  group: HotkeyGroup
  /** Phím mặc định, dạng "Ctrl+Shift+N" (xem chordOf). */
  key: string
  /** Phím thứ hai, chỉ có khi còn để mặc định. */
  also?: string
}

const DEFS = {
  palette: { group: 'app', key: 'Ctrl+K' },
  settings: { group: 'app', key: 'Ctrl+Comma' },
  sidebar: { group: 'app', key: 'Ctrl+B' },
  theme: { group: 'app', key: 'Ctrl+Shift+L' },
  back: { group: 'app', key: 'Alt+ArrowLeft' },
  forward: { group: 'app', key: 'Alt+ArrowRight' },
  zoomReset: { group: 'app', key: 'Ctrl+0' },
  viewAgents: { group: 'app', key: 'Ctrl+1' },
  // Ctrl+2 từng là Artifacts (đã bỏ): không dồn số để giữ thói quen phím.
  viewVault: { group: 'app', key: 'Ctrl+3' },
  viewLog: { group: 'app', key: 'Ctrl+4' },
  nextWorkspace: { group: 'workspace', key: 'Ctrl+Tab' },
  prevWorkspace: { group: 'workspace', key: 'Ctrl+Shift+Tab' },
  workspaceMenu: { group: 'workspace', key: 'Ctrl+Shift+O' },
  newProject: { group: 'workspace', key: 'Ctrl+Shift+P' },
  newAgent: { group: 'cells', key: 'Ctrl+Shift+N' },
  closeCell: { group: 'cells', key: 'Ctrl+W', also: 'Ctrl+Shift+W' },
  maxCell: { group: 'cells', key: 'Ctrl+Shift+M' },
  layout: { group: 'cells', key: 'Ctrl+Shift+G' },
  changes: { group: 'panel', key: 'Ctrl+Shift+D' },
  web: { group: 'panel', key: 'Ctrl+Shift+B' },
  files: { group: 'panel', key: 'Ctrl+Shift+F' },
  fileTree: { group: 'panel', key: 'Ctrl+Shift+Y' },
  expandPane: { group: 'panel', key: 'Ctrl+Shift+Backslash' },
  terminal: { group: 'panel', key: 'Ctrl+Backquote' },
  inspect: { group: 'panel', key: 'Ctrl+Shift+C' },
  ask: { group: 'panel', key: 'Ctrl+L' },
  find: { group: 'panel', key: 'Ctrl+F' },
  findReplace: { group: 'panel', key: 'Ctrl+H' },
  attach: { group: 'chat', key: 'Ctrl+U' },
  model: { group: 'chat', key: 'Ctrl+Shift+I' },
  effort: { group: 'chat', key: 'Ctrl+Shift+E' },
  viewMode: { group: 'chat', key: 'Ctrl+O' },
  vaultEdit: { group: 'vault', key: 'Ctrl+E' },
  vaultGraph: { group: 'vault', key: 'Ctrl+G' }
} satisfies Record<string, HotkeyDef>

export type HotkeyId = keyof typeof DEFS
export const HOTKEYS: Record<HotkeyId, HotkeyDef> = DEFS
export const HOTKEY_IDS = Object.keys(DEFS) as HotkeyId[]
export const HOTKEY_GROUPS: readonly HotkeyGroup[] = ['app', 'workspace', 'cells', 'panel', 'chat', 'vault']

/** Phím người dùng đã đổi; '' = tắt phím tắt đó. Vắng = mặc định. */
export type HotkeySettings = Partial<Record<HotkeyId, string>>

// ---------- đọc phím ----------

export interface KeyLike {
  key: string
  code: string
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
  metaKey: boolean
  getModifierState?(key: 'AltGraph'): boolean
}

const MODIFIERS = new Set(['Control', 'Alt', 'Shift', 'Meta', 'AltGraph'])
const NAMED = /^(F([1-9]|1[0-9]|2[0-4])|Tab|Space|Enter|Escape|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Arrow(Left|Right|Up|Down))$/
const SIGNS = /^(Comma|Period|Slash|Semicolon|Quote|BracketLeft|BracketRight|Backslash|Minus|Equal|Backquote|IntlBackslash|NumpadAdd|NumpadSubtract|NumpadMultiply|NumpadDivide|NumpadDecimal)$/

/**
 * Tên phím chính: chữ theo ký tự (bàn phím QWERTZ, AZERTY: đúng chữ in trên phím), số và dấu theo vị trí phím (Shift không làm
 * đổi). Bộ gõ đang giữ phím, hay bàn phím không phải chữ Latin, thì chữ cũng theo vị trí.
 */
function mainKey(e: Pick<KeyLike, 'key' | 'code'>): string | null {
  if (MODIFIERS.has(e.key)) return null
  if (/^[a-z]$/i.test(e.key)) return e.key.toUpperCase()
  // AZERTY: phím in dấu phẩy nằm ở chỗ phím M.
  if (e.key === ',') return 'Comma'
  const digit = /^(?:Digit|Numpad)([0-9])$/.exec(e.code)
  if (digit) return digit[1]
  const letter = /^Key([A-Z])$/.exec(e.code)
  if (letter) return letter[1]
  if (e.code === 'NumpadEnter') return 'Enter'
  return NAMED.test(e.code) || SIGNS.test(e.code) ? e.code : null
}

/** Các phím bổ trợ đang giữ, để hiện lúc đang chọn phím ("Ctrl+Shift+"). */
export const heldOf = (e: Pick<KeyLike, 'ctrlKey' | 'altKey' | 'shiftKey'>): string => `${e.ctrlKey ? 'Ctrl+' : ''}${e.altKey ? 'Alt+' : ''}${e.shiftKey ? 'Shift+' : ''}`

/** Tổ hợp vừa bấm, dạng "Ctrl+Alt+Shift+X"; null = mới giữ phím bổ trợ, phím lạ, có phím Windows, hoặc là AltGr để gõ ký tự (@, €…). */
export function chordOf(e: KeyLike): string | null {
  if (e.metaKey || e.getModifierState?.('AltGraph')) return null
  const key = mainKey(e)
  return key && heldOf(e) + key
}

/** Đúng dạng chordOf trả về (file cài đặt có thể bị sửa tay). */
export function isChord(v: unknown): v is string {
  if (typeof v !== 'string') return false
  const m = /^(?:Ctrl\+)?(?:Alt\+)?(?:Shift\+)?(\w+)$/.exec(v)
  return !!m && (/^[A-Z0-9]$/.test(m[1]) || NAMED.test(m[1]) || SIGNS.test(m[1]))
}

/** Vì sao không dùng được tổ hợp này; null = dùng được. */
export function chordProblem(chord: string): 'modifier' | 'reserved' | null {
  const key = chord.slice(chord.lastIndexOf('+') + 1)
  const ctrl = chord.startsWith('Ctrl+')
  const alt = /(^|\+)Alt\+/.test(chord)
  // Phím chức năng đứng một mình được; phím khác phải có Ctrl hoặc Alt, không thì gõ chữ cũng thành phím tắt.
  if (!ctrl && !alt && !/^F\d+$/.test(key)) return 'modifier'
  // Phím sửa chữ, gửi tin và phím của Windows.
  if (/^Ctrl\+([CVXAZYS]|Shift\+[VZ])$/.test(chord)) return 'reserved'
  if (/(^|\+)(Enter|Escape|Backspace|Delete|Insert|Home|End)$/.test(chord)) return 'reserved'
  if (ctrl && /^Arrow/.test(key)) return 'reserved'
  if (alt && /^(F4|Tab|Space)$/.test(key)) return 'reserved'
  return null
}

// ---------- phím đang có hiệu lực ----------

export interface Bindings {
  /** Phím của từng lệnh; '' = không có. */
  keys: Record<HotkeyId, string>
  /** Tổ hợp → lệnh (gồm cả phím thứ hai). */
  ids: Map<string, HotkeyId>
}

/** Ghép phím người dùng đổi với mặc định. Mỗi tổ hợp một lệnh: phím người dùng chọn thắng, lệnh kia coi như chưa có phím. */
export function bindings(custom: HotkeySettings): Bindings {
  const keys = {} as Record<HotkeyId, string>
  const ids = new Map<string, HotkeyId>()
  const take = (id: HotkeyId, chord: string): void => {
    keys[id] = chord && !ids.has(chord) ? chord : ''
    if (keys[id]) ids.set(chord, id)
  }
  for (const id of HOTKEY_IDS) if (custom[id] !== undefined) take(id, custom[id])
  for (const id of HOTKEY_IDS) if (custom[id] === undefined) take(id, HOTKEYS[id].key)
  for (const id of HOTKEY_IDS) {
    const { also } = HOTKEYS[id]
    if (also && custom[id] === undefined && keys[id] && !ids.has(also)) ids.set(also, id)
  }
  return { keys, ids }
}

/** Chuẩn hoá phần đã lưu: bỏ lệnh lạ, tổ hợp hỏng, và những gì trùng với mặc định. */
export function normalizeHotkeys(raw: unknown): HotkeySettings {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const out: HotkeySettings = {}
  for (const id of HOTKEY_IDS) {
    const v = r[id]
    if (v === '' || (isChord(v) && v !== HOTKEYS[id].key && !chordProblem(v))) out[id] = v
  }
  return out
}

/**
 * Gán `chord` cho `id` ('' = tắt): những gì cần lưu. Tổ hợp đang thuộc lệnh khác thì lệnh đó mất phím. null trong kết quả = về
 * mặc định.
 */
export function assignHotkey(custom: HotkeySettings, id: HotkeyId, chord: string): Partial<Record<HotkeyId, string | null>> {
  const now = bindings(custom)
  const other = chord ? now.ids.get(chord) : undefined
  const back = chord === HOTKEYS[id].key
  // Phím thứ hai mặc định của lệnh khác: lệnh đó vẫn giữ phím chính.
  const robbed = other && other !== id && now.keys[other] === chord ? other : undefined
  return { ...(robbed ? { [robbed]: '' } : {}), [id]: back ? null : chord }
}

// ---------- nhãn ----------

const SHOWN: Record<string, string> = {
  Comma: ',',
  Period: '.',
  Slash: '/',
  Semicolon: ';',
  Quote: "'",
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Minus: '-',
  Equal: '=',
  Backquote: '`',
  IntlBackslash: '<',
  NumpadAdd: 'Num +',
  NumpadSubtract: 'Num -',
  NumpadMultiply: 'Num *',
  NumpadDivide: 'Num /',
  NumpadDecimal: 'Num .',
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  PageUp: 'PgUp',
  PageDown: 'PgDn'
}

/** "Ctrl+Backquote" → "Ctrl+`" (bàn phím Đức: "Ctrl+^", chữ in trên phím lấy ở `layout`). */
export function chordLabel(chord: string, layout?: ReadonlyMap<string, string>): string {
  const at = chord.lastIndexOf('+') + 1
  const key = chord.slice(at)
  // Dấu phẩy bắt theo ký tự nên luôn là dấu phẩy.
  const printed = SIGNS.test(key) && !key.startsWith('Numpad') && key !== 'Comma' ? layout?.get(key) : undefined
  return chord.slice(0, at) + (printed ?? SHOWN[key] ?? key)
}
