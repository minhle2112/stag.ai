import { ipcMain } from 'electron'
import type { AppUpdater } from 'electron-updater'
import { t } from '@shared/i18n'
import { IPC } from '@shared/ipc'
import { compareVersions, NO_UPDATE, releaseNotes, type ReleaseNotes, type UpdateState } from '@shared/update'

/** Phần của electron-updater mà app dùng (test đưa bản giả vào). */
export type UpdateSource = Pick<AppUpdater, 'checkForUpdates' | 'downloadUpdate' | 'quitAndInstall'> & {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  logger: AppUpdater['logger']
  on(event: 'download-progress', cb: (p: { percent: number }) => void): unknown
  on(event: 'error', cb: (e: Error) => void): unknown
}

export interface UpdaterDeps {
  /** Bản đang chạy. */
  current: () => string
  /** Danh sách bản phát hành của GitHub (JSON thô). */
  releases: () => Promise<unknown>
  /** Lấy khi cần: chỉ chạm tới electron-updater lúc người dùng bấm nút. */
  source: () => UpdateSource
  changed: (s: UpdateState) => void
  /** Hỏi lại nếu còn agent đang chạy, dọn dẹp, rồi mới gọi `install`. */
  quit: (install: () => void) => Promise<void>
}

/** Câu lỗi ngắn cho người dùng: electron-updater kèm cả header và ngăn xếp ở các dòng sau. */
export function updateError(e: unknown): string {
  const line = (e instanceof Error ? e.message : String(e)).split(/\r?\n/)[0].trim()
  if (/checksum mismatch/i.test(line)) return t('settings.about.update.badFile')
  if (/net::ERR_|ENOTFOUND|ECONN|ETIMEDOUT/.test(line)) return t('settings.about.update.offline')
  return line.slice(0, 200)
}

/** Hỏi / tải / cài bản mới. Không tự hỏi, không tự tải, không tự cài: mỗi bước là một lần bấm. */
export class Updater {
  private state: UpdateState = NO_UPDATE
  private src: UpdateSource | null = null

  constructor(private deps: UpdaterDeps) {}

  get(): UpdateState {
    return this.state
  }

  async check(): Promise<void> {
    if (this.busy()) return
    this.set({ phase: 'checking' })
    try {
      const r = await this.source().checkForUpdates()
      this.set(r?.isUpdateAvailable ? { phase: 'available', version: r.updateInfo.version } : { phase: 'latest' })
    } catch (e) {
      this.set({ phase: 'failed', error: updateError(e) })
    }
  }

  async download(): Promise<void> {
    if (this.state.phase !== 'available' && this.state.phase !== 'failed') return
    const again = this.state.phase === 'failed'
    let { version } = this.state
    if (!version) return
    this.set({ phase: 'downloading', version, percent: 0 })
    try {
      // Tải hỏng lần trước: bản phát hành có thể vừa được thay file, dùng lại thông tin cũ thì hỏng mãi.
      if (again) {
        const r = await this.source().checkForUpdates()
        if (!r?.isUpdateAvailable) return this.set({ phase: 'latest' })
        version = r.updateInfo.version
        this.set({ phase: 'downloading', version, percent: 0 })
      }
      await this.source().downloadUpdate()
      this.set({ phase: 'ready', version })
    } catch (e) {
      this.set({ phase: 'failed', error: updateError(e), version })
    }
  }

  /**
   * "Có gì mới": gộp mọi bản từ sau bản đang chạy tới bản tìm thấy (người dùng có thể bỏ qua vài bản);
   * chưa có bản mới thì lấy của bản đang chạy. null = không hỏi được GitHub (không ảnh hưởng việc tải / cài).
   */
  async notes(): Promise<ReleaseNotes[] | null> {
    const now = this.deps.current()
    const next = 'version' in this.state ? this.state.version : undefined
    try {
      return releaseNotes(await this.deps.releases(), (v) => (next ? compareVersions(v, now) > 0 && compareVersions(v, next) <= 0 : v === now))
    } catch (e) {
      console.error('[update]', updateError(e))
      return null
    }
  }

  async install(): Promise<void> {
    if (this.state.phase !== 'ready') return
    // Cài im lặng rồi mở lại app.
    await this.deps.quit(() => this.source().quitAndInstall(true, true))
  }

  private busy(): boolean {
    return this.state.phase === 'checking' || this.state.phase === 'downloading' || this.state.phase === 'ready'
  }

  private source(): UpdateSource {
    if (this.src) return this.src
    const s = this.deps.source()
    s.autoDownload = false
    s.autoInstallOnAppQuit = false
    s.logger = null
    s.on('download-progress', ({ percent }) => {
      if (this.state.phase !== 'downloading') return
      const p = Math.min(100, Math.floor(percent))
      if (p !== this.state.percent) this.set({ ...this.state, percent: p })
    })
    // Lỗi đã đi theo promise ở trên; không nghe 'error' thì EventEmitter ném nó thành lỗi chưa bắt.
    s.on('error', (e) => console.error('[update]', updateError(e)))
    return (this.src = s)
  }

  private set(s: UpdateState): void {
    this.state = s
    this.deps.changed(s)
  }
}

export function registerUpdaterIpc(u: Updater): void {
  ipcMain.handle(IPC.updateGet, () => u.get())
  ipcMain.handle(IPC.updateCheck, () => u.check())
  ipcMain.handle(IPC.updateDownload, () => u.download())
  ipcMain.handle(IPC.updateNotes, () => u.notes())
  ipcMain.handle(IPC.updateInstall, () => u.install())
}
