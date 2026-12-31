// Tab file chia đôi: thứ mỗi nửa chỉ giữ trong bộ nhớ (xem hay sửa, thanh tìm), và ghép / tách tab mang theo những thứ đó.
import { carryMap } from '../../store/carry'
import { halfOf, moveToHalf, openPane, separateFiles, sideOf, slotOf, splitFiles, useDock, type Side } from '../../store/dock'
import { moveFind, type FindAsk } from '../find/FindBar'
import { movePlace } from './FileView'

export type Mode = 'view' | 'edit'

/** Người dùng chọn xem / sửa, theo ngăn của tab (khung bên tháo tab ra khi chuyển tab). `of` = file + lần nhảy dòng. */
export const modes = new Map<string, { of: string; mode: Mode }>()
/** Thanh tìm đang mở, theo ngăn của tab. */
export const finds = new Map<string, FindAsk>()
carryMap('modes', modes)

/** Mã của một ngăn trong tab (`tab` = mã tab, có hoặc không kèm workspace). */
export const slotId = (tab: string, slot: Side): string => (slot ? `${tab}|2` : tab)

function moveSlot(wsId: string, from: string, to: string, rel: string | null | undefined): void {
  const [a, b] = [`${wsId}|${from}`, `${wsId}|${to}`]
  const move = <T,>(map: Map<string, T>): void => {
    const v = map.get(a)
    map.delete(a)
    if (v) map.set(b, v)
    else map.delete(b)
  }
  move(modes)
  move(finds)
  moveFind(a, b)
  if (rel) movePlace(wsId, from, to, rel)
}

const tabOf = (wsId: string, key: string) => useDock.getState().byWs[wsId]?.files[key]

/** Tab vừa được bấm "Split view": danh sách ở nửa trống lấy con trỏ. */
let asked = { id: '', at: 0 }
export const wantsPick = (wsId: string, key: string): boolean => asked.id === `${wsId}|${key}` && Date.now() - asked.at < 1000

/** "Split view" trên thẻ `key`: chia đôi tab đó, nửa kia trống để chọn file (HalfPicker). */
export function splitTab(wsId: string, key: string): void {
  asked = { id: `${wsId}|${key}`, at: Date.now() }
  openPane(wsId, key)
  splitFiles(wsId, key)
}

/** Dời tab `other` vào nửa trống của tab `key` (không còn nửa trống thì nửa đang chọn), mang theo cách xem và chỗ đang đọc. */
export function fillHalf(wsId: string, key: string, other: string): void {
  const [t, from] = [tabOf(wsId, key), tabOf(wsId, other)]
  if (!t?.split || !from) return
  const side = ([sideOf(t), 0, 1] as const).find((i) => !halfOf(t, i)?.rel) ?? sideOf(t)
  moveSlot(wsId, slotId(other, slotOf(from, 0)), slotId(key, slotOf(t, side)), from.rel)
  moveToHalf(wsId, key, side, other)
}

/** Tách hai nửa thành hai tab riêng. */
export function separate(wsId: string, key: string): void {
  const was = tabOf(wsId, key)
  const fresh = separateFiles(wsId, key)
  if (!fresh || !was) return
  // Nửa ở lại giữ ngăn của nó; nửa kia sang ngăn 0 của tab mới.
  moveSlot(wsId, slotId(key, slotOf(tabOf(wsId, key), 0) ? 0 : 1), fresh, tabOf(wsId, fresh)?.rel)
}
