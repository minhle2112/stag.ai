import { describe, expect, it, vi } from 'vitest'
vi.mock('electron', () => ({ ipcMain: { handle: () => {} } }))
import type { UpdateState } from '@shared/update'
import { updateError, Updater, type UpdateSource } from './updater'

function setup(o: { next?: string | null; checkFails?: Error; downloadFails?: Error; agree?: boolean } = {}) {
  const on: Record<string, (x: never) => void> = {}
  const src = {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    logger: console,
    on: (e: string, cb: (x: never) => void) => (on[e] = cb),
    checkForUpdates: vi.fn(async () => {
      if (o.checkFails) throw o.checkFails
      return { isUpdateAvailable: !!o.next, updateInfo: { version: o.next ?? '0.2.2' } }
    }),
    downloadUpdate: vi.fn(async () => {
      if (o.downloadFails) throw o.downloadFails
      on['download-progress']({ percent: 40.7 } as never)
      on['download-progress']({ percent: 40.9 } as never)
      return []
    }),
    quitAndInstall: vi.fn()
  }
  const seen: UpdateState[] = []
  const u = new Updater({ source: () => src as unknown as UpdateSource, changed: (s) => seen.push(s), quit: async (install) => void (o.agree !== false && install()) })
  return { u, src, seen }
}

describe('cập nhật app', () => {
  it('đang ở bản mới nhất', async () => {
    const { u, src } = setup()
    await u.check()
    expect(u.get()).toEqual({ phase: 'latest' })
    expect([src.autoDownload, src.autoInstallOnAppQuit]).toEqual([false, false])
    await u.download()
    await u.install()
    expect(src.downloadUpdate).not.toHaveBeenCalled()
    expect(src.quitAndInstall).not.toHaveBeenCalled()
  })

  it('có bản mới: chờ bấm mới tải, chờ bấm mới cài', async () => {
    const { u, src, seen } = setup({ next: '0.3.0' })
    await u.check()
    expect(u.get()).toEqual({ phase: 'available', version: '0.3.0' })
    expect(src.downloadUpdate).not.toHaveBeenCalled()
    await u.download()
    expect(seen.slice(2)).toEqual([
      { phase: 'downloading', version: '0.3.0', percent: 0 },
      { phase: 'downloading', version: '0.3.0', percent: 40 },
      { phase: 'ready', version: '0.3.0' }
    ])
    expect(src.quitAndInstall).not.toHaveBeenCalled()
    await u.install()
    expect(src.quitAndInstall).toHaveBeenCalledWith(true, true)
  })

  it('không đồng ý thoát thì chưa cài, bấm lại được', async () => {
    const { u, src } = setup({ next: '0.3.0', agree: false })
    await u.check()
    await u.download()
    await u.install()
    expect(src.quitAndInstall).not.toHaveBeenCalled()
    expect(u.get().phase).toBe('ready')
  })

  it('tải hỏng thì tải lại được, hỏi hỏng thì hỏi lại được', async () => {
    const a = setup({ next: '0.3.0', downloadFails: new Error('sha512 checksum mismatch\n  at x') })
    await a.u.check()
    await a.u.download()
    expect(a.u.get()).toEqual({ phase: 'failed', error: updateError(new Error('sha512 checksum mismatch')), version: '0.3.0' })
    // Tải lại thì hỏi lại trước (file của bản phát hành có thể vừa được thay).
    await a.u.download()
    expect(a.src.checkForUpdates).toHaveBeenCalledTimes(2)
    expect(a.src.downloadUpdate).toHaveBeenCalledTimes(2)
    const b = setup({ checkFails: new Error('net::ERR_INTERNET_DISCONNECTED') })
    await b.u.check()
    expect(b.u.get()).toEqual({ phase: 'failed', error: updateError(new Error('net::ERR_FAILED')) })
    await b.u.check()
    expect(b.src.checkForUpdates).toHaveBeenCalledTimes(2)
  })

  it('bấm hai lần liền chỉ hỏi một lần', async () => {
    const { u, src } = setup()
    await Promise.all([u.check(), u.check()])
    expect(src.checkForUpdates).toHaveBeenCalledTimes(1)
  })

  it('lỗi chỉ lấy dòng đầu', () => {
    expect(updateError(new Error('404 \nHeaders: {}'))).toBe('404')
    expect(updateError('x')).toBe('x')
    expect(updateError(new Error('sha512 checksum mismatch, expected a, got b'))).not.toContain('sha512')
    expect(updateError(new Error('net::ERR_NAME_NOT_RESOLVED'))).not.toContain('net::')
  })
})
