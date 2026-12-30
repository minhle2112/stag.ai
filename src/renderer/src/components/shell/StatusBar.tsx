import { PluginStatusItems } from '../PluginStatusBar'
import { ClaudeUsageItem, CliUsageItem } from './ClaudeUsage'

/** Vạch ngăn trước mỗi mục, trừ mục đầu. Đặt ở khung cha vì mục nào đang ẩn thì không vẽ gì, vạch của nó cũng mất theo. */
const DIVIDED =
  "[&>*+*]:relative [&>*+*]:ml-[17px] [&>*+*]:before:absolute [&>*+*]:before:top-1 [&>*+*]:before:bottom-1 [&>*+*]:before:-left-[9px] [&>*+*]:before:w-px [&>*+*]:before:bg-dim/60 [&>*+*]:before:content-['']"

/** Thanh trạng thái dưới cùng (cao 24px): usage Claude / Codex / Antigravity, rồi mục của plugin (nếu có). */
export function StatusBar(): React.JSX.Element {
  return (
    <footer className={`relative flex h-6 shrink-0 items-center overflow-hidden border-t border-line bg-bg0 px-1.5 text-[12px] whitespace-nowrap text-muted ${DIVIDED}`}>
      <ClaudeUsageItem />
      <CliUsageItem id="codex" />
      <CliUsageItem id="antigravity" />
      <PluginStatusItems />
    </footer>
  )
}
