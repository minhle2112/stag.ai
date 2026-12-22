import { useId } from 'react'
import { useT } from '../../i18n'

const PRESETS = ['150k', '200k', '300k', '500k', '1M']

/** Ô nhập số token dạng chữ ("200k", "1M"), kèm gợi ý. Đọc bằng parseTokens (@shared/settings); trống = theo mặc định. */
export function TokensInput({
  value,
  onChange,
  onCommit,
  label,
  bad,
  className
}: {
  value: string
  onChange: (text: string) => void
  /** Rời ô hoặc nhấn Enter. */
  onCommit?: () => void
  label?: string
  bad: boolean
  className: string
}): React.JSX.Element {
  const t = useT()
  const id = useId()
  return (
    <>
      <input
        list={id}
        aria-label={label}
        aria-invalid={bad || undefined}
        value={value}
        placeholder={t('compact.default')}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onCommit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onCommit?.()
        }}
        className={`${className} ${bad ? 'border-danger' : ''}`}
      />
      <datalist id={id}>
        {PRESETS.map((p) => (
          <option key={p} value={p} />
        ))}
      </datalist>
    </>
  )
}
