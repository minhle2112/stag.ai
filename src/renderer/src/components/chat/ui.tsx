import { useState } from 'react'
import { Icon } from '../Icon'
import { useT } from '../../i18n'

/** Dòng gập mở: chevron xoay + nhãn mờ. */
export function Fold({ open, onClick, children }: { open: boolean; onClick: () => void; children: React.ReactNode }): React.JSX.Element {
  return (
    <button type="button" onClick={onClick} aria-expanded={open} className="inline-flex items-center gap-1 text-[12px] text-dim hover:text-muted">
      <Icon name="cr" size={12} className={`transition-transform ${open ? 'rotate-90' : ''}`} />
      {children}
    </button>
  )
}

/** Nút chép nhỏ: bấm xong hiện dấu ✓ một lát. */
export function CopyButton({ text, label, className = '' }: { text: string; label: string; className?: string }): React.JSX.Element {
  const t = useT()
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        void navigator.clipboard.writeText(text)
        setCopied(true)
        setTimeout(() => setCopied(false), 1200)
      }}
      data-tip={copied ? t('common.copied') : label}
      aria-label={label}
      className={`inline-flex h-5 shrink-0 items-center gap-1 rounded px-1 text-dim hover:bg-panel-3 hover:text-fg ${className}`}
    >
      <Icon name={copied ? 'check' : 'copy'} size={12} />
    </button>
  )
}
