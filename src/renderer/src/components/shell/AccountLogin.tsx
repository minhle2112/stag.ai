import { useEffect, useState } from 'react'
import { IDLE_LOGIN, type CliLoginState } from '@shared/cliLogin'
import type { CliAdapterId } from '@shared/types'
import { useT } from '../../i18n'
import { BTN, BTN_GHOST, BTN_PRI } from '../preview/ui'

/** Trạng thái đăng nhập nằm ở main: đóng bảng rồi mở lại vẫn thấy lần đang chờ. */
export function useCliLogin(id: CliAdapterId): CliLoginState {
  const [state, setState] = useState<CliLoginState>(IDLE_LOGIN)
  useEffect(() => {
    let alive = true
    void window.stag.cliLogin.get(id).then((s) => alive && setState(s))
    const off = window.stag.cliLogin.onChanged((from, s) => from === id && setState(s))
    return () => {
      alive = false
      off()
    }
  }, [id])
  return state
}

const BOX = 'mx-1.5 my-1 rounded-md border border-line-2 bg-panel px-2.5 py-2.5 leading-[1.45]'

/** Nút Đăng nhập, rồi bước chờ trình duyệt (huỷ, mở lại trang, dán mã), và lỗi của lần vừa rồi. */
export function LoginBox({ id, login, canSignIn, hint }: { id: CliAdapterId; login: CliLoginState; canSignIn: boolean; hint?: string }): React.JSX.Element {
  const t = useT()
  const [code, setCode] = useState('')
  const api = window.stag.cliLogin
  const { phase } = login

  if (phase === 'idle')
    return (
      <div className={BOX}>
        {login.error && <div className="mb-2 break-words text-danger-text">{login.error}</div>}
        {canSignIn && (
          <>
            <button type="button" data-signin className={`${BTN_PRI} w-full justify-center`} onClick={() => void api.signIn(id)}>
              {t('usage.login.signIn')}
            </button>
            <div className="mt-2 text-[11px] text-dim">{hint ?? t('usage.login.hint')}</div>
          </>
        )}
      </div>
    )

  return (
    <div className={BOX} role="status">
      <div className="flex items-center gap-2 text-fg">
        <span className="sdot wa" />
        <span className="flex-1">{t(`usage.login.${phase}`)}</span>
      </div>
      {phase === 'waiting' && login.takesCode && (
        <form
          className="mt-2 flex gap-1.5"
          onSubmit={(e) => {
            e.preventDefault()
            void api.submitCode(id, code)
            setCode('')
          }}
        >
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder={t('usage.login.codePlaceholder')}
            aria-label={t('usage.login.codePlaceholder')}
            spellCheck={false}
            autoComplete="off"
            className="h-7 min-w-0 flex-1 rounded-[7px] border border-line-2 bg-bg0 px-2 text-[12px] text-fg outline-none placeholder:text-dim focus:border-accent"
          />
          <button type="submit" className={BTN} disabled={!code.trim()}>
            {t('usage.login.codeSend')}
          </button>
        </form>
      )}
      {(phase === 'starting' || phase === 'waiting') && (
        <div className="mt-2 flex gap-1.5">
          {login.hasPage && (
            <button type="button" className={BTN} onClick={() => void api.openPage(id)}>
              {t('usage.login.openAgain')}
            </button>
          )}
          <button type="button" data-login-cancel className={BTN_GHOST} onClick={() => void api.cancel(id)}>
            {t('usage.login.cancel')}
          </button>
        </div>
      )}
    </div>
  )
}

/** Hỏi lại trước khi đăng xuất: lệnh của CLI có tác dụng trên cả máy, không riêng stag.ai. */
export function SignOutConfirm({ id, name, close }: { id: CliAdapterId; name: string; close: () => void }): React.JSX.Element {
  const t = useT()
  const [running, setRunning] = useState(0)
  useEffect(() => {
    let alive = true
    void window.stag.cliLogin.running(id).then((n) => alive && setRunning(n))
    return () => {
      alive = false
    }
  }, [id])
  return (
    <div className={BOX}>
      <div className="text-fg">{t('usage.login.confirm', { name })}</div>
      {running > 0 && <div className="mt-1 text-wait-text">{t('usage.login.confirmRunning', { count: running, name })}</div>}
      <div className="mt-2 flex gap-1.5">
        <button
          type="button"
          data-signout-confirm
          className={`${BTN} text-danger-text!`}
          onClick={() => {
            void window.stag.cliLogin.signOut(id)
            close()
          }}
        >
          {t('usage.login.signOut')}
        </button>
        <button type="button" autoFocus className={BTN_GHOST} onClick={close}>
          {t('usage.login.cancel')}
        </button>
      </div>
    </div>
  )
}
