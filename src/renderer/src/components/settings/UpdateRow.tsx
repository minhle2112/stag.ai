import { useEffect, useState } from 'react'
import type { AppMeta } from '@shared/types'
import { NO_UPDATE, releaseUrl, RELEASES_URL, type ReleaseNotes, type UpdateState } from '@shared/update'
import { useT } from '../../i18n'
import { Markdown } from '../chat/Markdown'
import { Row, RowBlock, SmallButton } from './controls'

/** Cài đặt → Giới thiệu: hỏi bản mới → tải về → khởi động lại để cài, mỗi bước một nút ở cùng một chỗ. */
export function UpdateRow({ meta }: { meta: AppMeta | null }): React.JSX.Element {
  const t = useT()
  const [s, setS] = useState<UpdateState>(NO_UPDATE)
  useEffect(() => {
    let alive = true
    void window.stag.update.get().then((x) => alive && setS(x))
    const off = window.stag.update.onChanged(setS)
    return () => {
      alive = false
      off()
    }
  }, [])

  const dev = !!meta && !meta.packaged
  const version = 'version' in s ? s.version : undefined
  const sub = ((): string => {
    if (dev) return t('settings.about.update.dev')
    switch (s.phase) {
      case 'available':
        return t('settings.about.update.available', { version: s.version })
      case 'downloading':
        return t('settings.about.update.downloading', { version: s.version, percent: s.percent })
      case 'ready':
        return t('settings.about.update.ready', { version: s.version })
      case 'failed':
        return s.version ? t('settings.about.update.downloadFailed', { version: s.version, error: s.error }) : t('settings.about.update.checkFailed', { error: s.error })
      default:
        return t(`settings.about.update.${s.phase}`)
    }
  })()

  const row = (
    <Row
      label={t('settings.about.update.check')}
      sub={
        <span role="status" className={s.phase === 'failed' ? 'break-words text-danger-text' : undefined}>
          {sub}
        </span>
      }
    >
      {s.phase === 'failed' && (
        <SmallButton variant="ghost" onClick={() => window.open(RELEASES_URL)}>
          {t('settings.about.update.openPage')}
        </SmallButton>
      )}
      {s.phase === 'ready' ? (
        <SmallButton variant="primary" onClick={() => void window.stag.update.install()}>
          {t('settings.about.update.installBtn')}
        </SmallButton>
      ) : version ? (
        <SmallButton variant="primary" disabled={s.phase === 'downloading'} onClick={() => void window.stag.update.download()}>
          {t('settings.about.update.downloadBtn')}
        </SmallButton>
      ) : (
        <SmallButton disabled={!meta || dev || s.phase === 'checking'} onClick={() => void window.stag.update.check()}>
          {t('settings.about.update.checkBtn')}
        </SmallButton>
      )}
    </Row>
  )
  return (
    <>
      {row}
      {/* Đổi bản thì dựng lại: hỏi lại ghi chú của đúng bản đó. */}
      {meta && <WhatsNew key={version ?? 'current'} current={meta.version} next={version} />}
    </>
  )
}

/** "Có gì mới": có bản mới (`next`) thì hiện sẵn, không thì là ghi chú của bản đang chạy, bấm mới tải. */
function WhatsNew({ current, next }: { current: string; next?: string }): React.JSX.Element {
  const t = useT()
  const [open, setOpen] = useState(!!next)
  /** undefined = đang tải, null = không tải được. */
  const [notes, setNotes] = useState<ReleaseNotes[] | null | undefined>(undefined)
  useEffect(() => {
    if (!open) return
    let alive = true
    setNotes(undefined)
    void window.stag.update.notes().then((n) => alive && setNotes(n))
    return () => {
      alive = false
    }
  }, [open])

  const many = !!notes && notes.length > 1
  const label = many ? t('settings.about.update.whatsNewMany', { version: current }) : t('settings.about.update.whatsNew', { version: next ?? current })
  const toggle = (
    <SmallButton variant="ghost" onClick={() => setOpen(!open)}>
      {t(open ? 'settings.about.update.hideNotes' : 'settings.about.update.showNotes')}
    </SmallButton>
  )
  if (!open) return <Row label={label}>{toggle}</Row>
  return (
    <RowBlock label={label} action={toggle}>
      {notes === undefined ? (
        <p className="text-[12px] text-dim">{t('settings.about.update.notesLoading')}</p>
      ) : notes?.length ? (
        <div className="flex flex-col gap-4 select-text">
          {notes.map((n) => (
            <div key={n.version}>
              {many && <h6 className="mb-1 font-mono text-[12px] text-muted">{n.version}</h6>}
              <Markdown text={n.text} />
            </div>
          ))}
        </div>
      ) : (
        <div className="flex items-center gap-2 text-[12px] text-dim">
          {t(notes ? 'settings.about.update.notesNone' : 'settings.about.update.notesFailed')}
          <SmallButton variant="ghost" onClick={() => window.open(releaseUrl(next ?? current))}>
            {t('settings.about.update.notesOpen')}
          </SmallButton>
        </div>
      )}
    </RowBlock>
  )
}
