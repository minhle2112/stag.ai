/** Chữ S của stag.ai (dải ruy băng gấp), không có nền. Bản có nền cho taskbar / bộ cài: build/icon.svg. */
export function AppMark({ size }: { size: number }): React.JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" role="img" aria-label="Stag AI">
      <defs>
        <linearGradient id="mark-t" gradientUnits="userSpaceOnUse" x1="74" y1="24" x2="30" y2="48">
          <stop stopColor="#2be0bb" />
          <stop offset="1" stopColor="#0a7763" />
        </linearGradient>
        <linearGradient id="mark-b" gradientUnits="userSpaceOnUse" x1="70" y1="52" x2="26" y2="76">
          <stop stopColor="#0a7763" />
          <stop offset="1" stopColor="#2be0bb" />
        </linearGradient>
        <linearGradient id="mark-m" gradientUnits="userSpaceOnUse" x1="27" y1="40" x2="73" y2="60">
          <stop stopColor="#0a6654" />
          <stop offset=".5" stopColor="#14b394" />
          <stop offset="1" stopColor="#0a6654" />
        </linearGradient>
      </defs>
      <g transform="translate(-25 -25) scale(1.5)" fill="none" strokeWidth="17.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M71 27H46C33 27 26 37 34 44.5" stroke="url(#mark-t)" />
        <path d="M66 55.5C74 63 67 73 54 73H29" stroke="url(#mark-b)" />
        <path d="M34 44.5C41 51 59 49 66 55.5" stroke="url(#mark-m)" />
      </g>
    </svg>
  )
}
