import type {
  HalfId,
  KnockoutState,
  ScoreSheet,
  Semifinal,
  TeamRef,
  WarmupPlan,
  WarmupSetting,
} from '../core/types'

export const WARMUP_WINDOW_MINUTES = 10
export const TOUCH_MIN = 1
export const TOUCH_MAX = 4

const team = (id: string, name: string, group: string): TeamRef => ({ id, name, group })

export const seedSemifinals: Semifinal[] = [
  {
    id: 'SF1',
    half: 'upper',
    label: '半决赛一（上半区）',
    teamA: team('D01', '桥东 A 组', '桥东球社'),
    teamB: team('D03', '滨堤组合', '新区球社'),
  },
  {
    id: 'SF2',
    half: 'lower',
    label: '半决赛二（下半区）',
    teamA: team('D02', '松岸双打', '松岸球社'),
    teamB: team('D06', '松岸青年', '松岸球社'),
  },
]

/** 断网裁判终端缓存的两张原始记分单，恢复网络后随重试一起送抵。 */
export const offlineSheetDrafts: Omit<ScoreSheet, 'status' | 'late' | 'at'>[] = [
  { id: 'SH-OFF-1', tieId: 'SF1', winnerId: 'D01', games: '2:1', source: '1 号场断网终端' },
  { id: 'SH-OFF-2', tieId: 'SF2', winnerId: 'D06', games: '2:0', source: '2 号场断网终端' },
]

export function seedKnockout(): KnockoutState {
  return {
    semifinals: structuredClone(seedSemifinals),
    sheets: [],
    pendingIds: offlineSheetDrafts.map(draft => draft.id),
    rulings: {},
    warmup: { tieId: 'SF1', primaryTeamId: 'D01', touchMinutes: 2 },
  }
}

export function tieTeams(tie: Semifinal): TeamRef[] {
  return [tie.teamA, tie.teamB]
}

export function findTeam(tie: Semifinal, teamId: string): TeamRef | undefined {
  return tieTeams(tie).find(candidate => candidate.id === teamId)
}

export function otherTeamId(tie: Semifinal, teamId: string): string {
  return tie.teamA.id === teamId ? tie.teamB.id : tie.teamA.id
}

export function halfLabel(half: HalfId) {
  return half === 'upper' ? '上半区决赛席位' : '下半区决赛席位'
}

/**
 * 一次只容一队的十分钟热身窗：主队练满 10 分钟，客队在开场先摸球 touchMinutes 分钟。
 * 两段不重叠（客队 0..touch，主队 touch..10），因此任何时刻场上至多一队。
 */
export function buildWarmupPlan(setting: WarmupSetting, ties: Semifinal[]): WarmupPlan | undefined {
  const tie = ties.find(item => item.id === setting.tieId)
  if (!tie) return undefined
  const primary = findTeam(tie, setting.primaryTeamId)
  if (!primary) return undefined
  const touch = Math.min(TOUCH_MAX, Math.max(TOUCH_MIN, Math.round(setting.touchMinutes)))
  const secondaryId = otherTeamId(tie, primary.id)
  return {
    ...setting,
    touchMinutes: touch,
    window: WARMUP_WINDOW_MINUTES,
    slots: [
      { teamId: secondaryId, start: 0, length: touch, touch: true },
      { teamId: primary.id, start: touch, length: WARMUP_WINDOW_MINUTES - touch, touch: false },
    ],
  }
}

export function sheetById(state: KnockoutState, sheetId: string) {
  return state.sheets.find(sheet => sheet.id === sheetId)
}

export function sheetsOfTie(state: KnockoutState, tieId: string) {
  return state.sheets.filter(sheet => sheet.tieId === tieId)
}

export function rulingOf(state: KnockoutState, tieId: string) {
  return state.rulings[tieId]
}

/** 裁定后晚到的记分单只作留档，不能再改动决赛席位。 */
export function isLateSheet(state: KnockoutState, tieId: string) {
  return Boolean(state.rulings[tieId])
}
