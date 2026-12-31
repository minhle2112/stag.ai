import type { ChatCommand, ChatModelInfo } from '@shared/chat'
import { t, type PlainKey } from '@shared/i18n'
import type { PermissionMode } from '@shared/types'
import { effortsOf } from './composerLogic'
import type { FlyItem, FlyPanel } from './flyLogic'

// Nội dung các menu của ô soạn tin (nút "+", `/`), sắp như Claude Desktop. Chỉ dựng dữ liệu; FlyMenu vẽ.

const EFFORT_LABEL: Record<string, PlainKey> = {
  minimal: 'agents.effort.minimal',
  low: 'agents.effort.low',
  medium: 'agents.effort.medium',
  high: 'agents.effort.high',
  xhigh: 'agents.effort.xhigh',
  max: 'agents.effort.max',
  ultra: 'agents.effort.ultra'
}
/** Tên hiện của mức suy nghĩ; mức lạ thì nguyên chữ CLI báo. */
export const effortLabel = (e: string): string => (EFFORT_LABEL[e] ? t(EFFORT_LABEL[e]) : e)

/** Số skill hiện sẵn ở menu `/`; còn lại trong "Tất cả skill". */
const TOP_SKILLS = 3
/** Số model hiện sẵn khi danh mục không phân biệt model mới / cũ. */
const TOP_MODELS = 4

export interface ModelPick {
  models: readonly ChatModelInfo[]
  current?: ChatModelInfo
  /** Tên model đang chạy. */
  label: string
  effort: string
  onModel: (value: string) => void
  onEffort: (effort: string) => void
  onSettings?: () => void
}

/** Model hay dùng / còn lại. Claude: tên gọi tắt (opus, sonnet…) luôn là bản mới nhất, id đầy đủ (claude-…) là bản cũ. */
export function splitModels(models: readonly ChatModelInfo[]): { top: ChatModelInfo[]; more: ChatModelInfo[] } {
  const all = models.filter((m) => m.value !== 'default')
  const alias = all.filter((m) => !m.value.startsWith('claude-') && models.some((x) => x.value === 'default'))
  const top = alias.length ? alias : all.slice(0, TOP_MODELS)
  return { top, more: all.filter((m) => !top.includes(m)) }
}

export function effortPanel(o: ModelPick): FlyPanel | null {
  const efforts = effortsOf(o.models, o.current)
  if (!efforts.length) return null
  return {
    id: 'effort',
    width: 180,
    sections: [{ id: 'effort', items: efforts.map((e) => ({ id: e, label: effortLabel(e), checked: e === o.effort, onPick: () => e !== o.effort && o.onEffort(e) })) }]
  }
}

export function modelPanel(o: ModelPick): FlyPanel {
  const def = o.models.find((m) => m.value === 'default')
  const using = (m: ChatModelInfo): boolean => m === o.current || (o.current?.value === 'default' && !!m.resolved && m.resolved === o.current.resolved)
  const { top, more } = splitModels(o.models)
  const row = (m: ChatModelInfo, num?: number): FlyItem => ({
    id: m.value,
    label: m.label,
    tip: m.description,
    checked: using(m),
    ...(num ? { num } : {}),
    ...(def?.resolved && m.resolved === def.resolved ? { badge: t('composer.model.default') } : {}),
    onPick: () => !using(m) && o.onModel(m.value)
  })
  const effort = effortPanel(o)
  const rest: FlyItem[] = more.map((m) => row(m))
  const settings: FlyItem[] = o.onSettings ? [{ id: ':settings', label: t('composer.model.settings'), onPick: o.onSettings }] : []
  return {
    id: 'model',
    width: 220,
    sections: [
      { id: 'top', items: top.map((m, i) => row(m, i < 9 ? i + 1 : undefined)) },
      ...(effort ? [{ id: 'effort', items: [{ id: ':effort', label: t('composer.effort.title'), value: o.effort ? effortLabel(o.effort) : '', sub: effort }] }] : []),
      ...(rest.length
        ? [{ id: 'more', items: [{ id: ':more', label: t('composer.model.more'), sub: { id: 'more', width: 220, sections: [{ id: 'rest', items: rest }, ...(settings.length ? [{ id: 'set', items: settings }] : [])] } }] }]
        : settings.length
          ? [{ id: 'more', items: settings }]
          : [])
    ]
  }
}

export interface PermPick {
  modes: Array<{ id: PermissionMode; label: string; hint: string }>
  current: PermissionMode
  onPick: (m: PermissionMode) => void
}

export function permItem(p: PermPick, icon?: FlyItem['icon']): FlyItem {
  return {
    id: 'perm',
    label: t('composer.perm.title'),
    ...(icon ? { icon } : {}),
    value: p.modes.find((m) => m.id === p.current)?.label ?? p.current,
    sub: {
      id: 'perm',
      width: 310,
      sections: [{ id: 'perm', items: p.modes.map((m) => ({ id: m.id, label: m.label, hint: m.hint, checked: m.id === p.current, onPick: () => m.id !== p.current && p.onPick(m.id) })) }]
    }
  }
}

export function plusPanel(o: { attachKey?: string; onAttach: () => void; onFolder?: () => void; onSlash?: () => void; perm?: PermPick }): FlyPanel {
  return {
    id: 'plus',
    width: 270,
    sections: [
      {
        id: 'plus',
        items: [
          { id: 'attach', icon: 'attach', label: t('composer.plus.attach'), keys: o.attachKey, onPick: o.onAttach },
          ...(o.onFolder ? [{ id: 'folder', icon: 'folder' as const, label: t('composer.plus.folder'), onPick: o.onFolder }] : []),
          ...(o.onSlash ? [{ id: 'slash', icon: 'slash' as const, label: t('composer.plus.slash'), onPick: o.onSlash }] : []),
          ...(o.perm ? [permItem(o.perm, 'shield')] : [])
        ]
      }
    ]
  }
}

export function slashPanel(o: {
  commands: readonly ChatCommand[]
  onCommand: (c: ChatCommand) => void
  model?: ModelPick
  perm?: PermPick
  onNew: () => void
  onPlugins: () => void
  onCompact: () => void
}): FlyPanel {
  const row = (c: ChatCommand): FlyItem => ({ id: `/${c.name}`, label: c.name, tip: c.description || undefined, onPick: () => o.onCommand(c) })
  const skills = o.commands.filter((c) => !c.builtin).sort((a, b) => a.name.localeCompare(b.name))
  const builtin = o.commands.filter((c) => c.builtin)
  const list = (id: string, from: readonly ChatCommand[]): FlyPanel => ({ id, width: 260, sections: [{ id, items: from.map(row) }] })
  const session: FlyItem[] = [
    { id: 'new', label: t('agents.menu.newSession'), tip: t('composer.slash.newTip'), onPick: o.onNew },
    ...(o.model ? [{ id: 'model', label: t('composer.model.title'), value: o.model.label, sub: modelPanel(o.model) }] : []),
    ...(o.perm ? [permItem(o.perm)] : []),
    ...(o.commands.some((c) => c.name === 'btw') ? [{ id: 'btw', label: t('composer.slash.btw'), tip: t('composer.slash.btwTip'), onPick: () => o.onCommand({ name: 'btw', description: '' }) }] : []),
    { id: 'plugins', label: t('composer.slash.plugins'), onPick: o.onPlugins },
    ...(builtin.some((c) => c.name === 'compact') ? [{ id: 'compact', label: t('composer.slash.compact'), onPick: o.onCompact }] : [])
  ]
  return {
    id: 'slash',
    width: 260,
    sections: [
      ...(skills.length
        ? [
            {
              id: 'skills',
              title: t('composer.slash.skills'),
              items: [...skills.slice(0, TOP_SKILLS).map(row), ...(skills.length > TOP_SKILLS ? [{ id: 'all-skills', label: t('composer.slash.allSkills'), muted: true, sub: list('skills', skills) }] : [])]
            }
          ]
        : []),
      { id: 'session', items: session },
      ...(builtin.length ? [{ id: 'all', items: [{ id: 'all-commands', label: t('composer.slash.allCommands'), muted: true, sub: list('commands', builtin) }] }] : [])
    ]
  }
}
