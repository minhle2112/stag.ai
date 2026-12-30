import { useEffect, useState } from 'react'
import type { AppMeta } from '@shared/types'
import { NO_UPDATE, releaseUrl, RELEASES_URL, type UpdateState } from '@shared/update'
import { useT } from '../../i18n'
import { Row, SmallButton } from './controls'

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

  return (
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
      {version && s.phase !== 'failed' && (
        <SmallButton variant="ghost" onClick={() => window.open(releaseUrl(version))}>
          {t('settings.about.update.whatsNew')}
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
}
