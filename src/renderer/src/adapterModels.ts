import type { AdapterModel, AdapterStatus } from '@shared/types'

/** agy có hai cách gọi một model: `gemini-4-neon` (mức suy nghĩ để riêng) và `gemini-4-neon-high` (gộp luôn). */
export const EFFORT_TAIL = /-(minimal|low|medium|high|xhigh|max)$/
export const bareEffort = (id: string): string => id.replace(EFFORT_TAIL, '')

/**
 * Model trong danh sách của adapter ứng với id đã lưu (có thể kèm đuôi mức). Chưa chọn model nào thì là model trong cấu hình
 * CLI của người dùng. undefined = không rõ.
 */
export function adapterModel(models: readonly AdapterModel[], id: string, status?: Pick<AdapterStatus, 'configModel' | 'configModelId'> | null): AdapterModel | undefined {
  const want = id || status?.configModelId || status?.configModel || ''
  return want ? (models.find((m) => m.id === want) ?? models.find((m) => m.id === bareEffort(want))) : undefined
}

/** Mức suy nghĩ cho chọn: của model đó; không rõ model nào thì gộp của mọi model, chưa có danh sách thì `fallback`. */
export function adapterEfforts(models: readonly AdapterModel[], model: AdapterModel | undefined, fallback: string[]): string[] {
  if (model?.noEffort) return []
  if (model?.efforts.length) return model.efforts
  return models.length ? [...new Set(models.flatMap((m) => m.efforts))] : fallback
}
