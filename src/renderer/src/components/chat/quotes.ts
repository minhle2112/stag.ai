import type { ChatImage } from '@shared/chat'

/** Một đoạn trích gửi kèm tin: từ hội thoại (chỉ có chữ), hoặc từ file / diff / note (có `ref`, và lời nhắn riêng cho đoạn đó). */
export interface Quoted {
  text: string
  /** Chỗ của đoạn: `src/a.ts:12-18`. */
  ref?: string
  note?: string
  /** Ảnh gửi kèm đoạn này (cảnh video): đi cùng ảnh của tin, đánh số theo thứ tự. */
  picture?: { url: string; image: ChatImage }
}

/** Ảnh của các đoạn trích, đúng thứ tự đánh số trong withQuotes; đặt TRƯỚC ảnh khác của tin. */
export const quoteImages = (quotes: ReadonlyArray<string | Quoted>): ChatImage[] => quotes.flatMap((q) => (typeof q !== 'string' && q.picture ? [q.picture.image] : []))

const lines = (s: string): string[] => s.split(/\r?\n/)
const toQuoted = (q: string | Quoted): Quoted => (typeof q === 'string' ? { text: q } : q)

/** `AGENTS.md:12-18` (một dòng thì không có khoảng). */
export const quoteRef = (rel: string, from?: number, to?: number): string => (from ? `${rel}:${from}${to && to > from ? `-${to}` : ''}` : rel)

/** Ghép trích dẫn + chữ gõ thành tin gửi đi: mỗi đoạn là một khối Markdown `> …` (dòng đầu là chỗ của đoạn), cách nhau một dòng trống. */
export function withQuotes(quotes: ReadonlyArray<string | Quoted>, text: string): string {
  let n = 0
  const blocks = quotes.map(toQuoted).flatMap((q) => [
    [...(q.ref ? [`\`${q.ref}\``] : []), ...lines(q.picture ? `${q.text.trim()} [image ${++n}]` : q.text.trim())].map((l) => (l ? `> ${l}` : '>')).join('\n'),
    q.note?.trim() ?? ''
  ])
  return [...blocks, text.trim()].filter(Boolean).join('\n\n')
}

const isQuote = (l: string): boolean => /^>( |$)/.test(l)
const REF = /^> `([^`]+)`$/

/** Tách các khối trích dẫn ở ĐẦU tin (để vẽ riêng) khỏi phần còn lại. */
export function splitQuotes(text: string): { quotes: string[]; rest: string } {
  const all = lines(text)
  const quotes: string[] = []
  let i = 0
  while (i < all.length && isQuote(all[i])) {
    const block: string[] = []
    while (i < all.length && isQuote(all[i])) block.push(all[i++].replace(/^> ?/, ''))
    quotes.push(block.join('\n'))
    while (i < all.length && !all[i].trim()) i++
  }
  return { quotes, rest: all.slice(i).join('\n') }
}

export type MessagePart = { quote: string; ref?: string } | { text: string }

/**
 * Tin đã gửi → các phần để vẽ, đúng thứ tự. Khối `>` ở đầu tin luôn là trích dẫn; ở giữa tin thì chỉ khi có dòng chỗ
 * (`> \`file:dòng\``), để log hay đoạn chữ người dùng dán có `> ` không bị vẽ thành trích dẫn.
 */
export function messageParts(text: string): MessagePart[] {
  const all = lines(text)
  const out: MessagePart[] = []
  let said: string[] = []
  const flush = (): void => {
    const s = said.join('\n').replace(/^\n+|\s+$/g, '')
    if (s) out.push({ text: s })
    said = []
  }
  for (let i = 0; i < all.length; ) {
    const lead = !out.some((p) => 'text' in p) && !said.some((l) => l.trim())
    if (!isQuote(all[i]) || !(lead || REF.test(all[i]))) {
      said.push(all[i++])
      continue
    }
    flush()
    const ref = REF.exec(all[i])?.[1]
    if (ref) i++
    const block: string[] = []
    while (i < all.length && isQuote(all[i])) block.push(all[i++].replace(/^> ?/, ''))
    out.push({ quote: block.join('\n'), ...(ref ? { ref } : {}) })
  }
  flush()
  return out
}
