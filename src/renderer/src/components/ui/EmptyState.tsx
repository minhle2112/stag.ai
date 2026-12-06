import type { ReactNode } from 'react'
import { Icon, type IconName } from '../Icon'

/** Màn hình trống: icon, tiêu đề, mô tả, nút hành động chính và gợi ý phím tắt. */
export function EmptyState({
  icon,
  title,
  children,
  actions,
  hint
}: {
  icon: IconName
  title: ReactNode
  children?: ReactNode
  actions?: ReactNode
  hint?: ReactNode
}): React.JSX.Element {
  return (
    <div className="flex flex-col items-center gap-2 px-6 text-center">
      <Icon name={icon} size={28} className="text-dim" />
      <div className="text-[15px] font-semibold text-fg">{title}</div>
      {children && <div className="max-w-[360px] text-[13px] text-muted">{children}</div>}
      {actions && <div className="mt-2 flex items-center gap-2">{actions}</div>}
      {hint && <div className="mt-1 text-[11px] text-dim">{hint}</div>}
    </div>
  )
}
