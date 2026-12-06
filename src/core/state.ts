import { fields, seedRecords } from '../domain/records'
import { controls } from '../domain/controls'
import { readState, writeState } from './storage'
import { evaluate } from '../domain/analysis'
import { validateFields } from './validation'
import {
  TOUCH_MAX,
  TOUCH_MIN,
  findTeam,
  isLateSheet,
  offlineSheetDrafts,
  seedKnockout,
} from '../domain/knockout'
import type { Item, Parameters, Role, Snapshot, State } from './types'

export function createWorkspace() {
  let current: State = readState()
    ?? { items: structuredClone(seedRecords), runs: [], handoffs: [], role: 'operator', knockout: seedKnockout() }
  const observers = new Set<() => void>()

  function commit(next: State) {
    const error = writeState(next)
    if (!error) {
      current = next
      for (const refresh of observers) refresh()
    }
    return error
  }

  return {
    state: () => current,
    subscribe(refresh: () => void) {
      observers.add(refresh)
      return () => { observers.delete(refresh) }
    },
    role(role: Role) { return commit({ ...current, role }) },
    save(source: Item) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      const item = { ...source, name: source.name.trim(), group: source.group.trim(), values: { ...source.values } }
      if (!item.name || !item.group) return '请填写记录名称和分组。'
      const error = validateFields(fields, item.values)
      if (error) return error
      if (!item.id) return commit({ ...current, items: [...current.items, { ...item, id: crypto.randomUUID() }] })
      return commit({ ...current, items: current.items.map(existing => existing.id === item.id ? item : existing) })
    },
    remove(id: string) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      return commit({ ...current, items: current.items.filter(item => item.id !== id) })
    },
    run(parameters: Parameters, scenario: string, selected: string[]) {
      if (current.role === 'reader') return '访客仅可查看已有结论。'
      const items = current.items.filter(item => selected.includes(item.id))
      if (!items.length) return '请至少选择一条记录。'
      const error = validateFields(controls, parameters)
      if (error) return error
      try {
        const run: Snapshot = {
          id: crypto.randomUUID(),
          at: new Date().toISOString(),
          scenario,
          parameters: { ...parameters },
          inputs: items.map(item => item.name + ' · ' + item.id),
          result: evaluate(items, parameters),
        }
        return commit({ ...current, runs: [run, ...current.runs] })
      } catch {
        return '演算未完成，请检查当前输入和参数。'
      }
    },
    sign(runId: string, note: string) {
      if (current.role !== 'reviewer') return '请切换到复核员后签发。'
      if (!note.trim()) return '请填写交接说明。'
      if (!current.runs.some(run => run.id === runId)) return '这份演算记录已经不存在。'
      if (current.handoffs.some(handoff => handoff.runId === runId)) return '这份记录已签发。'
      const handoffs = [{ runId, at: new Date().toISOString(), note: note.trim() }, ...current.handoffs]
      return commit({ ...current, handoffs })
    },
    /** 断网裁判恢复网络后补送记分单。同一单据重试不重复计票，已裁定的半区只留档不改判。 */
    syncSheets() {
      if (current.role === 'reader') return '访客仅可查看已有结论。'
      const knockout = current.knockout
      if (!knockout.pendingIds.length) return '离线记分单都已同步，没有待送单据。'
      const at = new Date().toISOString()
      const arrived = offlineSheetDrafts
        .filter(draft => knockout.pendingIds.includes(draft.id) && !knockout.sheets.some(sheet => sheet.id === draft.id))
        .map(draft => ({ ...structuredClone(draft), at, status: 'synced' as const, late: isLateSheet(knockout, draft.tieId) }))
      if (!arrived.length) return '这些记分单已经送抵，重复同步不会重复计票。'
      const pendingIds = knockout.pendingIds.filter(id => !arrived.some(sheet => sheet.id === id))
      return commit({ ...current, knockout: { ...knockout, sheets: [...knockout.sheets, ...arrived], pendingIds } })
    },
    /** 断网终端在裁定后才恢复时，迟到的原单仍完整留档，但不能改动已经锁定的决赛席位。 */
    acceptLateSheet(tieId: string) {
      if (current.role === 'reader') return '访客仅可查看已有结论。'
      const knockout = current.knockout
      const tie = knockout.semifinals.find(item => item.id === tieId)
      if (!tie) return '该半决赛不存在。'
      if (!knockout.rulings[tieId]) return '主裁尚未定夺，记分单按正常同步处理。'
      const existing = new Set(knockout.sheets.map(sheet => sheet.id))
      const draft = offlineSheetDrafts.find(item => item.tieId === tieId && !existing.has(item.id))
      if (!draft) return '该半区的离线原单已经留档。'
      const sheet = { ...structuredClone(draft), at: new Date().toISOString(), status: 'synced' as const, late: true }
      const pendingIds = knockout.pendingIds.filter(id => id !== sheet.id)
      return commit({ ...current, knockout: { ...knockout, sheets: [...knockout.sheets, sheet], pendingIds } })
    },
    /** 主裁十分钟后定夺：把胜队写入对应半区的决赛席位，席位一经写入即锁定。 */
    rule(tieId: string, winnerId: string, note: string) {
      if (current.role !== 'reviewer') return '请切换到复核员（主裁）后定夺。'
      const knockout = current.knockout
      if (knockout.rulings[tieId]) return '该半区已经裁定，决赛席位已锁定。'
      const tie = knockout.semifinals.find(item => item.id === tieId)
      if (!tie) return '该半决赛不存在。'
      if (!findTeam(tie, winnerId)) return '胜队必须是本场半决赛的参赛队。'
      if (!note.trim()) return '请填写裁定依据。'
      const evidenceIds = knockout.sheets.filter(sheet => sheet.tieId === tieId && !sheet.late).map(sheet => sheet.id)
      const ruling = { tieId, winnerId, at: new Date().toISOString(), note: note.trim(), evidenceIds }
      return commit({ ...current, knockout: { ...knockout, rulings: { ...knockout.rulings, [tieId]: ruling } } })
    },
    /** 安排十分钟热身窗。热身只是赛前安排，不代表晋级，决赛席位在裁定前始终留空。 */
    setWarmup(tieId: string, primaryTeamId: string, touchMinutes: number) {
      if (current.role === 'reader') return '访客仅可查看已有结论。'
      const knockout = current.knockout
      const tie = knockout.semifinals.find(item => item.id === tieId)
      if (!tie) return '该半决赛不存在。'
      if (!findTeam(tie, primaryTeamId)) return '请选择本场半决赛的参赛队作为主热身队。'
      if (!Number.isInteger(touchMinutes) || touchMinutes < TOUCH_MIN || touchMinutes > TOUCH_MAX) {
        return '摸球时长需为 ' + TOUCH_MIN + '–' + TOUCH_MAX + ' 分钟的整数。'
      }
      return commit({ ...current, knockout: { ...knockout, warmup: { tieId, primaryTeamId, touchMinutes } } })
    },
  }
}

export const workspace = createWorkspace()
