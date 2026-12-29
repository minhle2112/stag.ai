import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { sideParent, type ChatCommand, type ChatControl, type ChatDoc, type ChatImage, type ChatItem, type ChatState } from '@shared/chat'
import type { ComputerAttach, ComputerWindow } from '@shared/computer'
import { agentFolder, joinRoot } from '@shared/projects'
import { agentKind, type Agent, type Workspace } from '@shared/types'
import { permissionModes } from '../../permissionModes'
import { drafts, onDraftAdded, registerBox, restoreDraft, type Attached, type WinChip } from '../../store/drafts'
import { filterWindows, useOpenWindows } from '../computer/WindowPicker'
import type { IndexedFile } from '../dock/fileSearch'
import { registerComposer, useChat, type ComposerHandle } from '../../store/chat'
import { useAgents } from '../../store/agents'
import { NO_QUOTES, useChatUi } from '../../store/chatUi'
import { newSession, say } from '../../store/session'
import { openSide } from '../../store/dock'
import { hotkeyOf, useKeyLabel } from '../../store/hotkeys'
import { useSettings } from '../../store/settings'
import { useUi } from '../../store/ui'
import { beginVoice, endVoice, useVoice, useVoiceFor } from '../../store/voice'
import { Icon } from '../Icon'
import { useT } from '../../i18n'
import {
  appendText,
  atQuery,
  checkImage,
  CHOICE_TOOLS,
  dataUrlToImage,
  historyStep,
  isImeKey,
  shouldSubmit
} from './chatLogic'
import { useSessionFiles } from './composerFiles'
import {
  agyOrder,
  attachKind,
  commandNamed,
  completeCommand,
  composeBody,
  currentModel,
  dataUrlBody,
  docBytes,
  effortInModel,
  fileSize,
  filterCommands,
  insertAt,
  leadingCommand,
  MAX_DOC_BYTES,
  mentionFiles,
  mentionText,
  modelLabel,
  newSessionOf,
  relativeTo,
  shownEffort,
  sideQuestionOf,
  slashQuery,
  stepIndex,
  withAppCommands,
  type CommandMatch
} from './composerLogic'
import { effortPanel, modelPanel, plusPanel, slashPanel, type ModelPick, type PermPick } from './composerMenus'
import { FlyMenu } from './FlyMenu'
import { FileMenu } from './FileMenu'
import { QuoteChip } from './QuoteChip'
import { quoteImages, splitQuotes } from './quotes'
import { SlashMenu } from './SlashMenu'
import { TasksBar } from './TasksBar'
import { UltraLayer } from './UltraText'
import { ultracodeSpans } from './workflow'

type AskItem = Extract<ChatItem, { kind: 'ask' }>

export interface ComposerProps {
  ws: Workspace
  agent: Agent
  /** Model dự kiến khi phiên chưa báo model (cài đặt của agent). */
  modelHint?: string
  /** Mức suy nghĩ đang dùng ('' = không rõ). */
  effort?: string
  /** Mở Cài đặt → Adapter của agent (mục cuối menu model; phiên không cho chọn model tại chỗ thì bấm pill là mở luôn). */
  onModel?: () => void
  /** Phiên đang chạy: đổi được model, quyền… Chưa chạy vẫn gõ và gửi được, app tự mở phiên. */
  live: boolean
  /** Người dùng bắt đầu gõ: nối lại phiên trước. */
  onWake: () => void
  state: ChatState
  /** Thẻ xin quyền đầu tiên đang chờ (Enter = Cho phép, Esc = Từ chối khi ô trống). */
  pending?: AskItem
  /** Tin đã gửi lúc agent bận, chưa thấy được xử lý. */
  queued: string[]
  error?: string
  /** ChatCell nhận hàm đưa con trỏ vào ô soạn tin (bấm vào chỗ trống của hội thoại). */
  focusRef?: React.MutableRefObject<(() => void) | null>
}

/**
 * Ô soạn tin: một hộp bo tròn — trên là trích dẫn, chip tin xếp hàng + thứ đã đính kèm, giữa là ô nhập (Enter gửi,
 * Shift+Enter xuống dòng, ↑ tin cũ, Esc ngắt lượt; `/` đầu tin = lệnh, `@` = file / cửa sổ), hai bên là nút "+"
 * (đính kèm, lệnh, model, quyền, context), mic, nút Gửi / Dừng. Kéo file thả vào bất cứ đâu trong ô chat là đính kèm.
 */
export function Composer({
  ws,
  agent,
  modelHint,
  effort,
  onModel,
  live,
  onWake,
  state,
  pending,
  queued,
  error,
  focusRef
}: ComposerProps): React.JSX.Element {
  const t = useT()
  const agentId = agent.id
  const wsId = ws.id
  const kind = agentKind(agent)
  /** Thư mục phiên chạy, tương đối so với gốc workspace: đường dẫn `@` tính từ đây. */
  const base = agentFolder(ws, agent)
  const catalog = useChat((s) => s.byAgent[agentId]?.catalog)
  const quotes = useChatUi((s) => s.quotes[agentId] ?? NO_QUOTES)
  const [text, setTextState] = useState(() => drafts.get(agentId)?.text ?? '')
  const [images, setImagesState] = useState<Attached[]>(() => drafts.get(agentId)?.images ?? [])
  const [wins, setWinsState] = useState<WinChip[]>(() => drafts.get(agentId)?.wins ?? [])
  const winsRef = useRef<WinChip[]>(wins)
  const [docs, setDocsState] = useState<ChatDoc[]>(() => drafts.get(agentId)?.docs ?? [])
  const docsRef = useRef<ChatDoc[]>(docs)
  /** Bảng @ (file + cửa sổ) đang mở: vị trí `@` và chữ lọc. */
  const [at, setAt] = useState<{ start: number; end: number; query: string } | null>(null)
  /** Dòng đang chọn theo khoá (không theo số thứ tự): file đọc xong sau cửa sổ thì dòng đang chọn không nhảy. */
  const [atKey, setAtKey] = useState<string | null>(null)
  /** Esc đóng bảng ở `@` này: không mở lại tới khi gõ một `@` khác. */
  const atDismissed = useRef<number | null>(null)
  const { list: winList } = useOpenWindows(!!at)
  const atText = at?.query ?? null
  const atWins = useMemo(() => filterWindows(winList ?? [], atText ?? ''), [winList, atText])
  const fileList = useSessionFiles(wsId, base, !!at)
  const atFiles = useMemo(() => (atText !== null && fileList ? mentionFiles(fileList, atText) : []), [fileList, atText])
  const atKeys = useMemo(() => [...atFiles.map((f) => `f:${f.rel}`), ...atWins.map((w) => `w:${w.id}`)], [atFiles, atWins])
  const atSel = Math.max(0, atKey ? atKeys.indexOf(atKey) : 0)
  /** Đường dẫn vừa chèn: đưa con trỏ về cuối nó không mở lại bảng. */
  const mentioned = useRef(new Set<string>())
  /** Chữ đang gõ sau `/` ở đầu tin (null = bảng lệnh đóng). */
  const [slash, setSlash] = useState<string | null>(null)
  const [slashSel, setSlashSel] = useState(0)
  const slashDismissed = useRef(false)
  const listed = catalog?.commands
  // Lệnh do app làm: /new (phiên mới) và /btw (side chat ở khung bên). Có ngay cả khi phiên chưa chạy.
  const commands = useMemo(() => {
    const own: ChatCommand[] = [
      { name: 'new', aliases: ['clear', 'reset'], description: t('composer.slash.newTip'), builtin: true },
      { name: 'btw', description: t('composer.slash.btwTip'), argumentHint: t('composer.slash.btwHint'), builtin: true }
    ]
    return withAppCommands(own, kind === 'antigravity' ? agyOrder(listed ?? []) : (listed ?? []))
  }, [kind, listed, t])
  // Chưa có danh mục (phiên đang mở; agy gửi danh sách lệnh sau model / quyền): hiện "đang tải" khi chữ đang gõ chưa khớp gì.
  const slashLoading = kind === 'antigravity' ? !listed : !catalog
  const slashOpen = slash !== null
  const slashItems = useMemo(() => (slash !== null ? filterCommands(commands, slash) : []), [commands, slash])
  /** Menu mở từ nút trên hàng dưới. */
  const [menu, setMenu] = useState<'plus' | 'model' | 'effort' | null>(null)
  const [switching, setSwitching] = useState<'model' | 'perm' | null>(null)
  const [dropping, setDropping] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const taRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const outerRef = useRef<HTMLDivElement>(null)
  /** Phím của menu `/` (con trỏ vẫn ở ô nhập). */
  const slashKey = useRef<((e: React.KeyboardEvent) => boolean) | null>(null)
  const [slashRow, setSlashRow] = useState<string | undefined>(undefined)
  // Bản sao mới nhất để handler đăng ký một lần (giọng nói) luôn đọc đúng.
  const textRef = useRef(text)
  const imagesRef = useRef<Attached[]>(images)
  const hist = useRef<{ index: number | null; draft: string }>({ index: null, draft: '' })
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** Id của bảng `/` và `@` để trình đọc màn hình biết ô nhập đang điều khiển danh sách nào. */
  const listId = useId()

  const keepDraft = (): void => {
    if (textRef.current || imagesRef.current.length || winsRef.current.length || docsRef.current.length)
      drafts.set(agentId, { text: textRef.current, images: imagesRef.current, wins: winsRef.current, docs: docsRef.current })
    else drafts.delete(agentId)
  }
  const setText = (v: string): void => {
    textRef.current = v
    setTextState(v)
    keepDraft()
  }
  const setImages = (v: Attached[]): void => {
    imagesRef.current = v
    setImagesState(v)
    keepDraft()
  }
  const setWins = (v: WinChip[]): void => {
    winsRef.current = v
    setWinsState(v)
    keepDraft()
  }
  const setDocs = (v: ChatDoc[]): void => {
    docsRef.current = v
    setDocsState(v)
    keepDraft()
  }
  const flash = (msg: string): void => {
    setNote(msg)
    if (noteTimer.current) clearTimeout(noteTimer.current)
    noteTimer.current = setTimeout(() => setNote(null), 4000)
  }
  useEffect(
    () => () => {
      if (noteTimer.current) clearTimeout(noteTimer.current)
    },
    []
  )

  const phase = state.phase
  const busy = phase === 'busy' || phase === 'waiting'

  const doSend = (override?: string): boolean => {
    const typed = (override ?? textRef.current).trim()
    const imgs = imagesRef.current
    // Cửa sổ chọn bằng @: dòng ngữ cảnh đứng trước tin, ảnh cửa sổ đi cùng ảnh dán. Còn đang chụp thì chờ.
    if (winsRef.current.some((w) => !w.attach)) return false
    const picked = winsRef.current.filter((w) => w.attach?.ok)
    const said = useChatUi.getState().quotes[agentId] ?? NO_QUOTES
    const side = sideQuestionOf(typed)
    const fresh = newSessionOf(typed)
    const body = composeBody({
      typed: side ?? fresh ?? typed,
      quotes: said,
      context: picked.map((w) => w.attach!.context).filter(Boolean).join('\n'),
      command: side === null && !!leadingCommand(commands, fresh ?? typed)
    })
    const winImgs: ChatImage[] = picked.filter((w) => w.attach!.image).map((w) => ({ mediaType: 'image/jpeg', data: w.attach!.image! }))
    const pics = [...quoteImages(said), ...imgs.map((i) => i.image), ...winImgs]
    const docs = docsRef.current
    const blank = !body && !pics.length && !docs.length
    /** Tin không đi được (phiên không mở được…): trả lại những gì đã gõ. */
    const back = (): void => {
      restoreDraft(agentId, { text: typed, images: imgs, docs })
      if (!(useChatUi.getState().quotes[agentId] ?? NO_QUOTES).length) for (const q of said) useChatUi.getState().addQuote(agentId, q)
    }
    if (side !== null) openSide(wsId, agentId, blank ? undefined : { text: body, images: pics, docs })
    else if (fresh !== null) void newSession(wsId, agentId, blank ? undefined : { text: body, images: pics, docs, failed: back })
    else if (blank) return false
    else void say(wsId, agentId, body, pics, docs).then((ok) => ok || back())
    setText('')
    setImages([])
    setWins([])
    setDocs([])
    useChatUi.getState().clearQuotes(agentId)
    setAt(null)
    setSlash(null)
    hist.current = { index: null, draft: '' }
    return true
  }
  const sendRef = useRef(doSend)
  sendRef.current = doSend

  /** Đặt con trỏ sau khi React đã vẽ chữ mới. `look` = xem lại `/` và `@` ở chỗ đó (mở bảng từ nút "+"). */
  const placeCaret = (pos: number, look = false): void => {
    requestAnimationFrame(() => {
      const ta = taRef.current
      if (!ta) return
      ta.focus()
      ta.setSelectionRange(pos, pos)
      if (look) detectRef.current(ta)
    })
  }
  const caretToEnd = (): void => placeCaret(textRef.current.length)

  // Đăng ký để giọng nói (pasteIntoTerminal) đưa chữ vào ô này.
  useEffect(() => {
    const handle: ComposerHandle = {
      insert(add, submit) {
        const next = appendText(textRef.current, add)
        if (submit) sendRef.current(next)
        else {
          setText(next)
          hist.current = { index: null, draft: '' }
          caretToEnd()
        }
        return true
      }
    }
    return registerComposer(agentId, handle)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ phụ thuộc agentId; mọi thứ khác đọc qua ref
  }, [agentId])

  useEffect(() => {
    if (!focusRef) return
    focusRef.current = () => taRef.current?.focus()
    return () => {
      focusRef.current = null
    }
  }, [focusRef])

  useEffect(() => registerBox(agentId, () => taRef.current?.focus()), [agentId])

  // Tin gửi không đi được: ô này lấy lại những gì vừa trả về bản nháp.
  useEffect(
    () =>
      onDraftAdded(agentId, () => {
        const d = drafts.get(agentId)
        setText(d?.text ?? '')
        setImages(d?.images ?? [])
        setDocs(d?.docs ?? [])
        caretToEnd()
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ phụ thuộc agentId; mọi thứ khác đọc qua ref
    [agentId]
  )

  // Ô đang được chọn mà chưa gì giữ con trỏ: gõ được ngay (lúc hiện ra, và khi phiên vừa lên).
  useEffect(() => {
    if (useAgents.getState().byWs[wsId]?.focused !== agentId) return
    if (document.activeElement === document.body || !document.activeElement) taRef.current?.focus()
  }, [live, wsId, agentId])

  // Vừa trích dẫn một đoạn ở hội thoại: vào ô nhập để gõ tiếp ngay.
  const quoteCount = useRef(quotes.length)
  useEffect(() => {
    if (quotes.length > quoteCount.current) taRef.current?.focus()
    quoteCount.current = quotes.length
  }, [quotes.length])

  function pathOf(f: File): string {
    try {
      return window.stag.chat.pathOf(f)
    } catch {
      return ''
    }
  }

  function readFile(f: File, done: (url: string) => void): void {
    const reader = new FileReader()
    reader.onload = () => done(String(reader.result))
    reader.onerror = () => flash(t('composer.attach.readFailed', { name: f.name }))
    reader.readAsDataURL(f)
  }

  /** Ảnh / PDF thành đính kèm; file khác có đường dẫn thật thì chèn `@đường-dẫn` ở con trỏ. */
  function addFiles(files: File[]): void {
    let count = imagesRef.current.length
    let docSize = docsRef.current.reduce((n, d) => n + docBytes(d), 0)
    const mentions: string[] = []
    for (const f of files) {
      const path = pathOf(f)
      const how = attachKind(f, { pdf: kind !== 'codex', hasPath: !!path })
      if (how === 'image') {
        const ck = checkImage(f, count)
        if (!ck.ok) {
          flash(ck.reason)
          continue
        }
        count++
        readFile(f, (url) => {
          const image = dataUrlToImage(url)
          if (image) setImages([...imagesRef.current, { id: crypto.randomUUID(), url, image }])
        })
      } else if (how === 'pdf') {
        if (docSize + f.size > MAX_DOC_BYTES) {
          flash(t('composer.attach.pdfTooBig', { size: MAX_DOC_BYTES / 1024 / 1024 }))
          continue
        }
        docSize += f.size
        readFile(f, (url) => {
          const data = dataUrlBody(url)
          if (data) setDocs([...docsRef.current, { name: f.name, mediaType: 'application/pdf', data }])
        })
      } else if (how === 'mention') mentions.push(mentionText(relativeTo(joinRoot(ws.path, base), path)))
      else flash(t('composer.attach.noPath'))
    }
    if (mentions.length) insertMention(mentions.join(' '))
  }

  /** Chèn `@…` thay cho đoạn [from, to) (mặc định: chỗ con trỏ). */
  function insertMention(add: string, from?: number, to?: number): void {
    const ta = taRef.current
    const r = insertAt(textRef.current, from ?? ta?.selectionStart ?? textRef.current.length, to ?? ta?.selectionEnd ?? textRef.current.length, add)
    for (const m of add.split(' ')) mentioned.current.add(m.slice(1))
    hist.current = { index: null, draft: '' }
    setText(r.text)
    setAt(null)
    placeCaret(r.caret)
  }

  function onPaste(e: React.ClipboardEvent<HTMLTextAreaElement>): void {
    const files: File[] = []
    for (const it of Array.from(e.clipboardData.items)) {
      if (it.kind !== 'file') continue
      const f = it.getAsFile()
      if (f) files.push(f)
    }
    if (!files.length) return
    // Chỉ chặn dán mặc định khi clipboard không có chữ (chụp màn hình): chữ kèm ảnh vẫn dán bình thường.
    if (!e.clipboardData.getData('text/plain').trim()) e.preventDefault()
    addFiles(files)
  }

  function recall(dir: 'up' | 'down'): void {
    const history = useChat.getState().history[agentId] ?? []
    if (hist.current.index === null && dir === 'up') hist.current.draft = textRef.current
    const r = historyStep(history, hist.current.index, dir, hist.current.draft)
    hist.current.index = r.index
    if (r.text !== null) {
      setText(r.text)
      caretToEnd()
    }
  }

  function closeLists(): void {
    setAt(null)
    setSlash(null)
  }

  /** Xem lại `/` đầu tin và `@` trước con trỏ sau mỗi lần gõ / di con trỏ: mở, lọc hoặc đóng bảng. */
  function detect(ta: HTMLTextAreaElement): void {
    // Đang duyệt tin cũ bằng ↑: mũi tên phải tiếp tục duyệt, không mở bảng.
    if (ta.selectionStart !== ta.selectionEnd || hist.current.index !== null) return closeLists()
    const cmd = slashQuery(ta.value, ta.selectionStart)
    if (cmd === null) slashDismissed.current = false
    else {
      setAt(null)
      if (slashDismissed.current) return setSlash(null)
      if (cmd !== slash) setSlashSel(0)
      return setSlash(cmd)
    }
    setSlash(null)
    const q = atQuery(ta.value, ta.selectionStart)
    if (!q) {
      atDismissed.current = null
      return setAt(null)
    }
    if (atDismissed.current === q.start || mentioned.current.has(q.query)) return setAt(null)
    if (!at || at.start !== q.start || at.query !== q.query) setAtKey(null)
    setAt({ start: q.start, end: ta.selectionStart, query: q.query })
  }
  const detectRef = useRef(detect)
  detectRef.current = detect

  function pickCommand(m: CommandMatch): void {
    const r = completeCommand(textRef.current, m.cmd.name)
    setText(r.text)
    setSlash(null)
    placeCaret(r.caret)
  }

  /** Chọn một mục không phải lệnh trong menu `/`: bỏ dấu `/` đang gõ, giữ phần chữ phía sau. */
  function dropSlash(): void {
    setSlash(null)
    setText(textRef.current.replace(/^\/[^\s/]*\s?/, ''))
  }

  async function addFolder(): Promise<void> {
    try {
      await window.stag.chat.addFolder(agentId)
    } catch (e) {
      flash(t('composer.folder.failed', { error: String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '') }))
    }
    taRef.current?.focus()
  }

  function pickFile(f: IndexedFile): void {
    if (at) insertMention(mentionText(base ? f.rel.slice(base.length + 1) : f.rel), at.start, at.end)
  }

  /** Mở bảng `/` hoặc `@` từ menu "+": gõ hộ ký tự đó rồi để bảng tự mở. */
  function openList(ch: '/' | '@'): void {
    hist.current = { index: null, draft: '' }
    slashDismissed.current = false
    atDismissed.current = null
    const cur = textRef.current
    if (ch === '/') {
      const named = /^\/[^\s/]*(?=\s|$)/.exec(cur)?.[0]
      if (named === undefined) setText(cur ? `/ ${cur}` : '/')
      return placeCaret(named?.length ?? 1, true)
    }
    const pos = taRef.current?.selectionStart ?? cur.length
    const add = pos > 0 && !/\s/.test(cur[pos - 1]) ? ' @' : '@'
    setText(cur.slice(0, pos) + add + cur.slice(pos))
    placeCaret(pos + add.length, true)
  }

  /** Chọn một cửa sổ: bỏ `@chữ` khỏi ô, thêm chip; main cấp app cho phiên và chụp cửa sổ. */
  function pickWindow(w: ComputerWindow): void {
    if (!at) return
    const cur = textRef.current
    setText(cur.slice(0, at.start) + cur.slice(at.end).replace(/^ /, ''))
    setAt(null)
    placeCaret(at.start)
    const id = crypto.randomUUID()
    setWins([...winsRef.current.filter((c) => c.win.id !== w.id), { id, win: w }])
    void window.stag.computer
      .attachWindow(agentId, w.id)
      .catch((e: Error) => ({ ok: false, error: e.message }) as ComputerAttach)
      .then((r) => {
        if (!r.ok) {
          flash(t('computer.picker.failed', { error: r.error ?? '' }))
          return setWins(winsRef.current.filter((c) => c.id !== id))
        }
        setWins(winsRef.current.map((c) => (c.id === id ? { ...c, attach: r } : c)))
      })
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>): void {
    const k = { key: e.key, shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing, keyCode: e.keyCode }
    // Đang gõ IME (Telex): Enter / Esc / mũi tên thuộc về bộ gõ.
    if (isImeKey(k)) return
    // Bảng lệnh đang mở: ↑↓ chọn, Enter / Tab chèn, Esc đóng. Không có lệnh nào khớp thì Enter vẫn gửi như thường.
    if (slashRoot && slashKey.current?.(e)) return
    if (slashOpen) {
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && slashItems.length) {
        e.preventDefault()
        setSlashSel(stepIndex(Math.min(slashSel, slashItems.length - 1), e.key === 'ArrowDown' ? 1 : -1, slashItems.length))
        return
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey && slashItems.length) {
        const m = slashItems[Math.min(slashSel, slashItems.length - 1)]
        // Đã gõ đủ tên một lệnh không cần tham số: Enter là gửi.
        if (e.key === 'Tab' || m.cmd !== commandNamed(commands, slash ?? '') || m.cmd.argumentHint) {
          e.preventDefault()
          pickCommand(m)
          return
        }
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        slashDismissed.current = true
        setSlash(null)
        return
      }
    }
    // Bảng @ đang mở: ↑↓ chọn, Enter / Tab chèn, Esc đóng.
    if (at) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        setAtKey(atKeys[Math.max(0, Math.min(atKeys.length - 1, atSel + (e.key === 'ArrowDown' ? 1 : -1)))] ?? null)
        return
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey && atKeys.length) {
        e.preventDefault()
        const w = atWins[atSel - atFiles.length]
        if (atSel < atFiles.length) pickFile(atFiles[atSel])
        else if (w.tier !== 'blocked') pickWindow(w)
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        atDismissed.current = at.start
        setAt(null)
        return
      }
    }
    const empty = !textRef.current.trim() && !imagesRef.current.length && !winsRef.current.length && !docsRef.current.length && !quotes.length
    if (shouldSubmit(k)) {
      e.preventDefault()
      if (!empty) doSend()
      // Ô trống + có thẻ xin quyền thường: Enter = Cho phép (câu hỏi / kế hoạch phải bấm có chủ ý).
      else if (pending && !CHOICE_TOOLS.has(pending.tool)) useChat.getState().answer(agentId, pending.requestId, 'allow')
      return
    }
    if (e.key === 'Escape') {
      if (phase === 'busy') {
        e.preventDefault()
        useChat.getState().interrupt(agentId)
      } else if (pending && empty) {
        e.preventDefault()
        useChat.getState().answer(agentId, pending.requestId, 'deny')
      }
      return
    }
    // ↑ / ↓ duyệt tin đã gửi: khi ô trống, hoặc đang duyệt và con trỏ ở dòng đầu / dòng cuối (nhiều dòng thì để mũi tên di chuyển).
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
      const ta = e.currentTarget
      const browsing = hist.current.index !== null
      if (e.key === 'ArrowUp') {
        const firstLine = !ta.value.slice(0, ta.selectionStart).includes('\n')
        if (!textRef.current || (browsing && firstLine)) {
          e.preventDefault()
          recall('up')
        }
      } else if (browsing) {
        const lastLine = !ta.value.slice(ta.selectionEnd).includes('\n')
        if (lastLine) {
          e.preventDefault()
          recall('down')
        }
      }
    }
  }

  // ---------- model · effort · quyền ----------

  const keyLabel = useKeyLabel()
  const models = catalog?.models
  const current = useMemo(() => (models ? currentModel(models, state.model, modelHint) : undefined), [models, state.model, modelHint])
  const nowEffort = state.effort || effortInModel(current, state.model ?? modelHint) || (state.effort === undefined ? effort : '')
  const canModel = live && !!models?.length
  const perms = catalog?.permissionModes
  const perm = state.permissionMode ?? agent.permissionMode

  const change = (what: 'model' | 'perm', c: ChatControl): void => {
    setSwitching(what)
    void useChat
      .getState()
      .control(agentId, c)
      .finally(() => setSwitching(null))
  }
  const closeMenu = (refocus: boolean): void => {
    setMenu(null)
    if (refocus) taRef.current?.focus()
  }
  // Phiên dừng giữa lúc menu mở: đóng, để phiên sau không tự bật menu cũ.
  useEffect(() => {
    if (!live) setMenu(null)
  }, [live])

  // Phím tắt và kéo thả nhận trên cả ô chat (hội thoại nằm ngoài component này) nên gắn thẳng vào phần tử bao.
  const cellKey = (e: KeyboardEvent): void => {
    const id = hotkeyOf(e)
    if (id !== 'attach' && ((id !== 'model' && id !== 'effort') || !canModel || e.isComposing)) return
    e.preventDefault()
    e.stopPropagation()
    if (e.repeat) return
    if (id === 'attach') fileRef.current?.click()
    else setMenu(id)
  }
  const cellRef = useRef({ key: cellKey, drop: addFiles })
  cellRef.current = { key: cellKey, drop: addFiles }
  useEffect(() => {
    const root = outerRef.current?.parentElement
    if (!root) return
    const onKey = (e: KeyboardEvent): void => cellRef.current.key(e)
    // Chỉ nhận file; kéo chữ hoặc kéo agent ở thanh bên thì để nguyên.
    const hasFiles = (e: DragEvent): boolean => !!e.dataTransfer?.types.includes('Files')
    const onOver = (e: DragEvent): void => {
      if (!hasFiles(e)) return
      // Không chặn thì cửa sổ app mở luôn file vừa thả.
      e.preventDefault()
      e.dataTransfer!.dropEffect = 'copy'
      setDropping(true)
    }
    const onLeave = (e: DragEvent): void => {
      if (!root.contains(e.relatedTarget as Node | null)) setDropping(false)
    }
    const onDrop = (e: DragEvent): void => {
      setDropping(false)
      if (!hasFiles(e)) return
      e.preventDefault()
      cellRef.current.drop(Array.from(e.dataTransfer!.files))
    }
    root.addEventListener('keydown', onKey)
    root.addEventListener('dragover', onOver)
    root.addEventListener('dragleave', onLeave)
    root.addEventListener('drop', onDrop)
    return () => {
      root.removeEventListener('keydown', onKey)
      root.removeEventListener('dragover', onOver)
      root.removeEventListener('dragleave', onLeave)
      root.removeEventListener('drop', onDrop)
    }
  }, [])

  const command = useMemo(() => leadingCommand(commands, text), [commands, text])
  // Mới có dấu `/` thì chưa phải tin.
  /** Tin đang gõ có từ khoá "ultracode" mà phiên này nhận (Claude; side chat chỉ đọc nên không). */
  const ultra = !!catalog?.canUltracode && !sideParent(agentId) && ultracodeSpans(text).length > 0
  const canSend = text.trim() !== '/' && (!!text.trim() || images.length > 0 || wins.length > 0 || docs.length > 0 || quotes.length > 0) && !wins.some((w) => !w.attach)
  const waiting = phase === 'waiting'
  const waitingHint = waiting ? (pending?.tool === 'AskUserQuestion' ? t('chat.composer.waitAnswer') : t('chat.composer.waitApprove')) : null
  // Phiên vừa tiếp tục: CLI chưa báo model, nhưng menu đã chọn được nên nút vẫn phải có.
  const model = modelLabel(models, state.model, modelHint) || (canModel ? current?.label || t('composer.model.title') : '')
  const pickModel: ModelPick | undefined = canModel
    ? {
        models: models!,
        current,
        label: model,
        effort: shownEffort(current, nowEffort),
        onModel: (m) => change('model', { type: 'model', model: m }),
        onEffort: (v) => change('model', { type: 'effort', effort: v }),
        onSettings: onModel
      }
    : undefined
  const pickPerm: PermPick | undefined =
    live && perms?.length ? { modes: permissionModes(kind).filter((m) => perms.includes(m.id) || m.id === perm), current: perm, onPick: (m) => change('perm', { type: 'permission', mode: m }) } : undefined
  // Mới gõ `/`: menu nhiều tầng (skill, model, quyền…). Gõ thêm chữ thì thành danh sách lọc.
  const slashRoot =
    slashOpen && slash === ''
      ? slashPanel({
          commands,
          onCommand: (cmd) => pickCommand({ cmd }),
          model: pickModel,
          perm: pickPerm,
          onNew: () => void newSession(wsId, agentId),
          onPlugins: () => useUi.getState().openSettings('plugins'),
          onCompact: () => void say(wsId, agentId, '/compact')
        })
      : null
  const ownMenu =
    menu === 'plus'
      ? plusPanel({ attachKey: keyLabel('attach'), onAttach: () => fileRef.current?.click(), onFolder: live && catalog?.canAddFolder ? () => void addFolder() : undefined, onSlash: () => openList('/'), perm: pickPerm })
      : menu && pickModel
        ? ((menu === 'effort' && effortPanel(pickModel)) || modelPanel(pickModel))
        : null
  // Bảng `/` hoặc `@` đang mở: focus vẫn ở ô nhập, báo cho trình đọc màn hình danh sách và dòng đang chọn.
  const list =
    slashRoot
      ? null
      : slashOpen && slashItems.length
      ? { ids: listId, at: Math.min(slashSel, slashItems.length - 1) }
      : at && atKeys.length
        ? { ids: [atFiles.length && `${listId}-f`, atWins.length && `${listId}-w`].filter(Boolean).join(' '), at: atSel }
        : null
  const placeholder = waitingHint ?? t('composer.placeholder')

  return (
    <div ref={outerRef} className="shrink-0 px-3 pt-1 pb-3 @max-[420px]/chat:px-2 @max-[420px]/chat:pb-2">
      {/* Phủ cả ô chat (khung bao gần nhất có vị trí), không chặn chuột để sự kiện kéo vẫn tới ô. */}
      {dropping && (
        <div className="pointer-events-none absolute inset-0 z-40 p-2">
          <div className="absolute inset-2 rounded-[14px] bg-panel opacity-85" />
          <div className="relative grid h-full place-content-center justify-items-center gap-1.5 rounded-[14px] border-2 border-dashed border-accent text-center text-[13px] text-fg">
            <Icon name="import" size={22} className="text-accent" />
            {t('composer.drop')}
          </div>
        </div>
      )}
      <div className="mx-auto w-full max-w-[860px]">
        <TasksBar agentId={agentId} />
        {error && (
          <div className="mb-1.5 flex items-start gap-2 rounded-md border border-danger/40 bg-danger/10 px-2.5 py-1.5 text-[12px] text-danger-text">
            <span className="min-w-0 flex-1 break-words">{error}</span>
            <button type="button" onClick={() => useChat.getState().clearError(agentId)} aria-label={t('common.close')} className="shrink-0 text-danger/80 hover:text-danger">
              <Icon name="x" size="s" />
            </button>
          </div>
        )}
        {note && (
          <div role="status" className="mb-1.5 px-1 text-[12px] break-words text-wait">
            {note}
          </div>
        )}

        <div className="relative">
          {slashRoot && (
            <FlyMenu
              root={slashRoot}
              label={t('composer.slash.title')}
              id={`${listId}-m`}
              keyRef={slashKey}
              onActive={setSlashRow}
              onClose={() => {
                // Chọn lệnh thì pickCommand viết lại chữ ngay sau đây; mục khác thì dấu `/` không còn nghĩa gì.
                dropSlash()
                taRef.current?.focus()
              }}
            />
          )}
          {slashOpen && !slashRoot && <SlashMenu id={listId} matches={slashItems} loading={slashLoading} sel={Math.min(slashSel, slashItems.length - 1)} onHover={setSlashSel} onPick={pickCommand} />}
          {at && (
            <FileMenu
              id={listId}
              wsId={wsId}
              agentId={agentId}
              files={atFiles}
              filesLoading={fileList === null}
              windows={atWins}
              windowsLoading={winList === null}
              sel={atSel}
              onHover={(i) => setAtKey(atKeys[i] ?? null)}
              onPickFile={pickFile}
              onPickWindow={pickWindow}
            />
          )}
          {menu && ownMenu && <FlyMenu key={menu} root={ownMenu} label={menu === 'plus' ? t('composer.plus.tip') : t('composer.model.title')} id={`${listId}-p`} openAt={menu !== 'plus'} onClose={closeMenu} />}
          <div
            className={`rounded-[14px] border bg-panel-2 transition-[border-color,opacity] ${
              waiting && !text ? 'border-line-2 opacity-70 focus-within:opacity-100' : 'border-line-2 focus-within:border-line-3'
            }`}
            onMouseDown={(e) => {
              // Bấm vùng trống của khung (không phải nút / ô nhập) → vào ô nhập.
              if (e.target === e.currentTarget) {
                e.preventDefault()
                taRef.current?.focus()
              }
            }}
          >
            {quotes.length > 0 && (
              <div className="flex max-h-[132px] flex-col gap-1 overflow-y-auto px-2.5 pt-2">
                {quotes.map((q) => (
                  <QuoteChip key={q.id} quote={q} onRemove={() => useChatUi.getState().removeQuote(agentId, q.id)} />
                ))}
              </div>
            )}
            {(queued.length > 0 || images.length > 0 || wins.length > 0 || docs.length > 0 || (command && !slashOpen)) && (
              <div className="flex flex-wrap items-center gap-1.5 px-2.5 pt-2">
                {/* Tin đã gửi lúc agent bận: đã nằm trong hàng đợi của CLI nên không rút lại được (không có ×). */}
                {queued.map((q, i) => (
                  <span
                    key={`${i}:${q}`}
                    data-tip={q.length > 40 ? q : undefined}
                    className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-full border border-dashed border-line-3 px-2 py-px text-[11px] text-muted"
                  >
                    <Icon name="hist" size={11} className="shrink-0 text-dim" />
                    <span className="shrink-0 text-dim">{t('chat.composer.queued')}</span>
                    <span className="min-w-0 truncate">{splitQuotes(q).rest || q}</span>
                  </span>
                ))}
                {/* Tin bắt đầu bằng một lệnh CLI nhận: báo là sẽ chạy lệnh, kèm tham số nó chờ. */}
                {command && !slashOpen && (
                  <span
                    data-tip={command.description || undefined}
                    className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-full border border-accent/40 bg-accent/10 px-2 py-px text-[11.5px] text-fg"
                  >
                    <Icon name="prompt" size={11} className="shrink-0 text-accent" />
                    <b className="min-w-0 truncate">/{command.name}</b>
                    {/* Gõ tham số rồi thì thôi nhắc. */}
                    {command.argumentHint && /^\/\S+\s*$/.test(text) && <span className="min-w-0 truncate font-mono text-[11px] text-muted">{command.argumentHint}</span>}
                  </span>
                )}
                {docs.map((d, i) => (
                  <span
                    key={`${i}:${d.name}`}
                    data-tip={d.name}
                    className="inline-flex max-w-[240px] min-w-0 items-center gap-1 rounded-full border border-line-2 bg-panel-3 py-px pr-1 pl-2 text-[11.5px] text-fg"
                  >
                    <Icon name="file" size={11} className="shrink-0 text-muted" />
                    <span className="min-w-0 truncate">{d.name}</span>
                    <span className="shrink-0 text-[11px] text-dim">{fileSize(docBytes(d))}</span>
                    <button
                      type="button"
                      onClick={() => setDocs(docsRef.current.filter((x) => x !== d))}
                      data-tip={t('composer.attach.remove')}
                      aria-label={t('composer.attach.remove')}
                      className="grid h-4 w-4 shrink-0 place-items-center rounded-full text-muted hover:text-fg"
                    >
                      <Icon name="x" size={10} />
                    </button>
                  </span>
                ))}
                {wins.map((w) => (
                  <span
                    key={w.id}
                    data-tip={w.attach ? w.win.title : t('computer.picker.attaching')}
                    className={`inline-flex max-w-[260px] min-w-0 items-center gap-1 rounded-full border border-accent/40 bg-accent/10 py-px pr-1 pl-1.5 text-[11.5px] text-fg ${w.attach ? '' : 'animate-pulse'}`}
                  >
                    {w.win.icon ? <img src={w.win.icon} alt="" className="h-3.5 w-3.5 shrink-0" /> : <Icon name="monitor" size={11} className="shrink-0" />}
                    <b className="shrink-0">@{w.win.displayName}</b>
                    <span className="min-w-0 truncate text-muted">— {w.win.title}</span>
                    <button
                      type="button"
                      onClick={() => setWins(winsRef.current.filter((x) => x.id !== w.id))}
                      data-tip={t('computer.chip.remove')}
                      aria-label={t('computer.chip.remove')}
                      className="grid h-4 w-4 shrink-0 place-items-center rounded-full text-muted hover:text-fg"
                    >
                      <Icon name="x" size={10} />
                    </button>
                  </span>
                ))}
                {images.map((im) => (
                  <span key={im.id} className="group/img relative h-9 w-9 shrink-0 overflow-hidden rounded-md border border-line-2 bg-bg0">
                    <img src={im.url} alt="" className="h-full w-full object-cover" />
                    <button
                      type="button"
                      onClick={() => setImages(imagesRef.current.filter((x) => x.id !== im.id))}
                      data-tip={t('chat.composer.removeImage')}
                      aria-label={t('chat.composer.removeImage')}
                      className="absolute top-0 right-0 grid h-4 w-4 place-items-center rounded-bl-md bg-bg0/85 text-muted hover:text-fg"
                    >
                      <Icon name="x" size={10} />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div className="flex items-end gap-1 p-1.5">
              <input
                ref={fileRef}
                type="file"
                multiple
                hidden
                onChange={(e) => {
                  addFiles(Array.from(e.target.files ?? []))
                  e.target.value = ''
                }}
              />
              <button
                type="button"
                // Menu đang giữ focus: bấm lại nút là đóng, không để blur đóng trước rồi bấm lại mở ra.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setMenu(menu ? null : 'plus')}
                data-tip={t('composer.plus.tip')}
                aria-label={t('composer.plus.tip')}
                aria-haspopup="menu"
                aria-expanded={menu === 'plus'}
                className={`grid h-8 w-8 shrink-0 place-items-center rounded-[10px] text-fg hover:bg-panel-3 disabled:opacity-40 ${switching ? 'animate-pulse' : ''}`}
              >
                <Icon name="plus" size={16} />
              </button>
              <div className="relative min-w-0 flex-1">
              {/* Mới có dấu `/`: nhắc gõ tiếp để lọc. */}
              {text === '/' && slashOpen && (
                <span aria-hidden className="pointer-events-none absolute top-[6px] left-1 text-[13px] leading-[1.5] text-dim">
                  <span className="invisible">/</span>
                  {t('composer.slash.filter')}
                </span>
              )}
              <textarea
                ref={taRef}
                value={text}
                rows={1}
                spellCheck={false}
                autoComplete="off"
                placeholder={placeholder}
                data-tip={!waitingHint ? t('chat.composer.keysTip') : undefined}
                aria-autocomplete="list"
                aria-expanded={!!list || !!slashRoot}
                aria-controls={list?.ids}
                aria-activedescendant={list ? `${listId}-${list.at}` : slashRoot ? slashRow : undefined}
                onChange={(e) => {
                  onWake()
                  setText(e.target.value)
                  // Gõ tiếp thì thôi duyệt lịch sử (bản đang hiện thành bản nháp).
                  if (hist.current.index !== null) hist.current = { index: null, draft: e.target.value }
                  detect(e.target)
                }}
                onSelect={(e) => detect(e.currentTarget)}
                onBlur={closeLists}
                onKeyDown={onKeyDown}
                onPaste={onPaste}
                className={`block max-h-[168px] min-h-8 w-full resize-none bg-transparent px-1 py-[6px] text-[13px] leading-[1.5] text-fg outline-none field-sizing-content placeholder:text-dim ${ultra ? 'text-transparent! caret-fg selection:text-transparent' : ''}`}
              />
              {ultra && <UltraLayer text={text} area={taRef} />}
              </div>
              <ComposerMic wsId={wsId} agentId={agentId} />
              {busy && (
                <button
                  type="button"
                  onClick={() => useChat.getState().interrupt(agentId)}
                  data-tip={t('chat.composer.stopTip')}
                  aria-label={t('chat.composer.stop')}
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-[10px] bg-fg text-bg0 hover:brightness-90"
                >
                  <Icon name="stop" size="s" />
                </button>
              )}
              {/* Trống thì xám, có gì để gửi thì sáng màu. */}
              {(!busy || canSend) && (
                <button
                  type="button"
                  disabled={!canSend}
                  onClick={() => doSend()}
                  data-tip={busy ? t('chat.composer.sendQueuedTip') : t('chat.composer.sendTip')}
                  aria-label={t('common.send')}
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-[10px] bg-accent text-accent-on transition-colors hover:brightness-110 disabled:bg-panel-3 disabled:text-dim disabled:hover:brightness-100"
                >
                  <Icon name="send" size={16} />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

/** Mic trên hàng nút của ô soạn tin: bấm để nói (chữ vào ô này), bấm lần nữa để dừng. Ẩn khi tắt giọng nói trong Cài đặt. */
function ComposerMic({ wsId, agentId }: { wsId: string; agentId: string }): React.JSX.Element | null {
  const t = useT()
  const on = useSettings((s) => s.value.app.voice.enabled)
  const mine = useVoiceFor(agentId)
  const phase = useVoice((s) => s.phase)
  if (!on) return null
  const live = mine && (phase === 'opening' || phase === 'listening')
  return (
    <button
      type="button"
      onClick={() => (live ? void endVoice() : void beginVoice({ wsId, agentId }))}
      data-tip={live ? t('chat.composer.micStop') : t('chat.composer.micStart')}
      aria-label={live ? t('chat.composer.micStop') : t('chat.composer.micStart')}
      className={`grid h-8 w-8 shrink-0 place-items-center rounded-[10px] ${live ? 'animate-pulse bg-danger/20 text-danger' : 'text-fg hover:bg-panel-3'}`}
    >
      <Icon name="mic" size={16} />
    </button>
  )
}
