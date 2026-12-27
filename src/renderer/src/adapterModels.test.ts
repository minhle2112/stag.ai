import { describe, expect, it } from 'vitest'
import { adapterEfforts, adapterModel } from './adapterModels'

// Danh sách thật của agy 1.6.4 (rút gọn).
const models = [
  { id: 'gemini-4-neon', label: 'Gemini Neon', efforts: ['low', 'high', 'xhigh'] },
  { id: 'gemini-4-carbon', label: 'Gemini Carbon', efforts: ['low', 'medium', 'high'] },
  { id: 'gemini-pro-orchestrator', label: 'Orchestrator (Carbon)', efforts: [], noEffort: true }
]

describe('model + mức suy nghĩ của adapter', () => {
  it('id đã lưu kèm đuôi mức vẫn ra model gốc; chưa chọn thì theo cấu hình của CLI', () => {
    expect(adapterModel(models, 'gemini-4-carbon')?.id).toBe('gemini-4-carbon')
    expect(adapterModel(models, 'gemini-4-carbon-low')?.id).toBe('gemini-4-carbon')
    expect(adapterModel(models, '', { configModel: 'Gemini 4 Carbon (Medium)', configModelId: 'gemini-4-carbon' })?.id).toBe('gemini-4-carbon')
    expect(adapterModel(models, '', { configModel: 'gemini-4-neon' })?.id).toBe('gemini-4-neon')
    expect(adapterModel(models, 'la', { configModel: 'gemini-4-neon' })).toBeUndefined()
    expect(adapterModel(models, '')).toBeUndefined()
  })
  it('chỉ đưa mức model đó nhận', () => {
    const of = (id: string): string[] => adapterEfforts(models, adapterModel(models, id), ['x'])
    expect(of('gemini-4-carbon-low')).toEqual(['low', 'medium', 'high'])
    expect(of('gemini-pro-orchestrator')).toEqual([])
    expect(of('la')).toEqual(['low', 'high', 'xhigh', 'medium'])
    expect(adapterEfforts([], undefined, ['x'])).toEqual(['x'])
  })
})
