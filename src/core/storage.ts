import { meta } from './workspace'
import { seedKnockout } from '../domain/knockout'
import type { KnockoutState, State } from './types'

const key = meta.slug + ':workspace:v1'

function isKnockout(value: unknown): value is KnockoutState {
  if (!value || typeof value !== 'object') return false
  const data = value as Record<string, unknown>
  return (
    Array.isArray(data.semifinals)
    && Array.isArray(data.sheets)
    && Array.isArray(data.pendingIds)
    && typeof data.rulings === 'object'
    && data.rulings !== null
    && typeof data.warmup === 'object'
    && data.warmup !== null
  )
}

export function readState(): State | undefined {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (!data || !Array.isArray(data.items) || !Array.isArray(data.runs) || !Array.isArray(data.handoffs)) return
    if (!['operator', 'reviewer', 'reader'].includes(data.role)) return
    // 旧版本快照没有淘汰赛数据，补一份初始状态，保持刷新后的兼容。
    data.knockout = isKnockout(data.knockout) ? data.knockout : seedKnockout()
    return data as State
  } catch {
    return undefined
  }
}

export function writeState(state: State) {
  try {
    localStorage.setItem(key, JSON.stringify(state))
    return ''
  } catch {
    return '浏览器无法保存本次更改，请释放存储空间后重试，或先导出交接凭证。'
  }
}
