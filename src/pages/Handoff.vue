<script setup lang="ts">
import { computed, ref } from 'vue'
import { exportHandoff } from '../core/exports'
import { meta, rowTime } from '../core/workspace'
import { useWorkspace, workspace } from '../store'
import {
  TOUCH_MAX,
  TOUCH_MIN,
  WARMUP_WINDOW_MINUTES,
  buildWarmupPlan,
  findTeam,
  halfLabel,
  offlineSheetDrafts,
  otherTeamId,
  seedSemifinals,
} from '../domain/knockout'
import type { HalfId, Ruling } from '../core/types'
import ResultPanel from '../components/ResultPanel.vue'
import SectionHead from '../components/SectionHead.vue'

const app = useWorkspace()
const selected = ref('')
const note = ref('')
const error = ref('')
const run = computed(() => app.state.runs.find(row => row.id === selected.value) ?? app.state.runs[0])
const signed = computed(() => app.state.handoffs.find(item => item.runId === run.value?.id))
function choose(id: string) {
  selected.value = id
  note.value = ''
  error.value = ''
}

const knockout = computed(() => app.state.knockout)
const ties = computed(() => knockout.value.semifinals.length ? knockout.value.semifinals : seedSemifinals)
const warmTie = computed(() => ties.value.find(tie => tie.id === knockout.value.warmup.tieId) ?? ties.value[0])
const warmPrimary = computed(() => warmTie.value && findTeam(warmTie.value, knockout.value.warmup.primaryTeamId))
const warmSecondaryId = computed(() => warmTie.value ? otherTeamId(warmTie.value, knockout.value.warmup.primaryTeamId) : '')
const teamName = (tieId: string, teamId: string) => {
  const tie = ties.value.find(item => item.id === tieId)
  return tie ? findTeam(tie, teamId)?.name ?? teamId : teamId
}
const plan = computed(() => buildWarmupPlan(knockout.value.warmup, ties.value))
const tieByHalf = computed(() => {
  const map: Partial<Record<HalfId, typeof ties.value[number]>> = {}
  for (const tie of ties.value) map[tie.half] = tie
  return map
})

const warmForm = ref({ tieId: knockout.value.warmup.tieId, primaryTeamId: knockout.value.warmup.primaryTeamId, touchMinutes: knockout.value.warmup.touchMinutes })
function syncWarmForm() {
  warmForm.value = {
    tieId: knockout.value.warmup.tieId,
    primaryTeamId: knockout.value.warmup.primaryTeamId,
    touchMinutes: knockout.value.warmup.touchMinutes,
  }
}
function onWarmTieChange() {
  const tie = ties.value.find(item => item.id === warmForm.value.tieId)
  if (tie) warmForm.value.primaryTeamId = tie.teamA.id
}
function saveWarmup() {
  error.value = workspace.setWarmup(warmForm.value.tieId, warmForm.value.primaryTeamId, Number(warmForm.value.touchMinutes))
}

function syncNow() {
  error.value = workspace.syncSheets()
}
function acceptLate(tieId: string) {
  error.value = workspace.acceptLateSheet(tieId)
}

const ruleDrafts = ref<Record<string, { winnerId: string; note: string }>>({})
function draftFor(tieId: string, firstId: string) {
  if (!ruleDrafts.value[tieId]) ruleDrafts.value[tieId] = { winnerId: firstId, note: '' }
  return ruleDrafts.value[tieId]
}
function issueRuling(tieId: string) {
  const draft = ruleDrafts.value[tieId]
  if (!draft) return
  error.value = workspace.rule(tieId, draft.winnerId, draft.note)
}
function rulingOf(tieId: string): Ruling | undefined {
  return knockout.value.rulings[tieId]
}
function slotWidth(length: number) {
  return Math.round((length / WARMUP_WINDOW_MINUTES) * 100)
}
function slotLeft(start: number) {
  return Math.round((start / WARMUP_WINDOW_MINUTES) * 100)
}
const finalsOrder: HalfId[] = ['upper', 'lower']
function lateDraftAvailable(tieId: string) {
  const existing = new Set(knockout.value.sheets.map(sheet => sheet.id))
  return offlineSheetDrafts.some(draft => draft.tieId === tieId && !existing.has(draft.id))
}
</script>

<template>
  <main>
    <SectionHead :title="meta.modules[3]" hint="主裁定夺前安排十分钟热身、保留两张原始记分单；裁定后把胜队锁进对应半区的决赛席位。" />

    <div class="ko-grid">
      <!-- 热身安排 -->
      <section class="panel warm-panel" data-testid="warmup">
        <div class="actions">
          <h2>决赛热身（10 分钟窗口）</h2>
          <StatusPill tone="neutral">热身不占晋级</StatusPill>
        </div>
        <p class="panel-note">一次只容一队上场。一队练足 10 分钟，另一队开赛前先摸球；两队都有机会在决赛前上场触球。</p>
        <div class="form-grid compact">
          <label class="field"><span>主热身半决赛</span>
            <select v-model="warmForm.tieId" @change="onWarmTieChange">
              <option v-for="tie in ties" :key="tie.id" :value="tie.id">{{ tie.label }}</option>
            </select>
          </label>
          <label class="field"><span>练足 10 分钟的队</span>
            <select v-model="warmForm.primaryTeamId">
              <option v-for="t in [warmTie?.teamA, warmTie?.teamB].filter(Boolean)" :key="t!.id" :value="t!.id">{{ t!.name }}</option>
            </select>
          </label>
          <label class="field form-wide"><span>另一队摸球时长<small>{{ TOUCH_MIN }}–{{ TOUCH_MAX }} 分钟</small></span>
            <input v-model.number="warmForm.touchMinutes" type="number" :min="TOUCH_MIN" :max="TOUCH_MAX" step="1" />
          </label>
        </div>
        <div class="actions action-row">
          <AppButton primary :disabled="app.state.role === 'reader'" @click="saveWarmup">安排热身</AppButton>
          <AppButton @click="syncWarmForm">恢复当前安排</AppButton>
        </div>

        <div v-if="plan && warmTie && warmPrimary" class="warm-timeline" :aria-label="`热身时间表，窗口${WARMUP_WINDOW_MINUTES}分钟`">
          <div class="warm-track">
            <div
              v-for="slot in plan.slots"
              :key="slot.teamId"
              class="warm-slot"
              :class="{ touch: slot.touch, full: !slot.touch }"
              :style="{ left: slotLeft(slot.start) + '%', width: slotWidth(slot.length) + '%' }"
            >
              <strong>{{ teamName(warmTie.id, slot.teamId) }}</strong>
              <small>{{ slot.touch ? '摸球 ' : '主热身 ' }}{{ slot.length }} 分钟</small>
            </div>
          </div>
          <div class="warm-scale"><span>0′</span><span>{{ Math.round(WARMUP_WINDOW_MINUTES / 2) }}′</span><span>{{ WARMUP_WINDOW_MINUTES }}′</span></div>
          <ul class="warm-legend">
            <li><span class="dot touch-dot"></span>{{ teamName(warmTie.id, warmSecondaryId) }}：先摸球 {{ plan.slots[0].length }} 分钟</li>
            <li><span class="dot full-dot"></span>{{ warmPrimary.name }}：随后练足 {{ plan.slots[1].length }} 分钟，两段合计占满 10 分钟窗口且互不重叠</li>
          </ul>
          <p class="panel-note">任一时间点场上只有一队；热身安排不会写入决赛席位，席位在主裁定夺前保持留空。</p>
        </div>
      </section>

      <!-- 决赛席位 -->
      <section class="panel finals-panel" data-testid="finals">
        <div class="actions"><h2>决赛席位</h2><StatusPill tone="warn">裁定前留空</StatusPill></div>
        <div class="finals-board">
          <div v-for="half in finalsOrder" :key="half" class="final-slot" :class="{ locked: tieByHalf[half] && rulingOf(tieByHalf[half]!.id) }">
            <template v-if="tieByHalf[half] && rulingOf(tieByHalf[half]!.id)">
              <span class="slot-label">{{ halfLabel(half) }}</span>
              <strong class="slot-team">{{ teamName(tieByHalf[half]!.id, rulingOf(tieByHalf[half]!.id)!.winnerId) }}</strong>
              <small>主裁 {{ rowTime(rulingOf(tieByHalf[half]!.id)!.at) }} 锁定</small>
            </template>
            <template v-else>
              <span class="slot-label">{{ halfLabel(half) }}</span>
              <strong class="slot-team vacant">席位留空</strong>
              <small>等待主裁定夺</small>
            </template>
          </div>
        </div>
        <p class="panel-note">晚到的记分单仅留档，不能改写已锁定的席位。</p>
      </section>

      <!-- 断网同步 -->
      <section class="panel sync-panel" data-testid="sync">
        <div class="actions">
          <h2>离线记分单</h2>
          <StatusPill :tone="knockout.pendingIds.length ? 'warn' : 'good'">{{ knockout.pendingIds.length ? '有待同步原单' : '全部已同步' }}</StatusPill>
        </div>
        <p class="panel-note">裁判终端断网，两张原始记分单缓存在本机。恢复网络后重试送抵：两张原单都会保留，同一张单重复重试不重复占票。</p>
        <div class="actions action-row">
          <AppButton primary :disabled="app.state.role === 'reader' || !knockout.pendingIds.length" @click="syncNow">恢复同步（重试送单）</AppButton>
          <AppButton :disabled="app.state.role === 'reader' || !knockout.pendingIds.length" @click="syncNow">再次重试（幂等）</AppButton>
        </div>
        <ul class="sheet-list">
          <li v-for="sheet in knockout.sheets" :key="sheet.id" class="sheet-row" :class="{ late: sheet.late }">
            <div>
              <strong>{{ sheet.games }} · {{ sheet.source }}</strong>
              <small>{{ ties.find(t => t.id === sheet.tieId)?.label }} · 记胜队 {{ teamName(sheet.tieId, sheet.winnerId) }} · {{ rowTime(sheet.at) }}</small>
            </div>
            <StatusPill :tone="sheet.late ? 'warn' : 'good'">{{ sheet.late ? '迟到留档·不改判' : '已计票' }}</StatusPill>
          </li>
          <li v-if="!knockout.sheets.length" class="sheet-row empty-row">暂无送抵记分单。</li>
        </ul>
      </section>

      <!-- 半决赛与裁定 -->
      <section class="panel rulings-panel" data-testid="rulings">
        <h2>半决赛记分单与主裁定夺</h2>
        <p class="panel-note">两张记分单各判一队赢，主裁在十分钟后定夺。复核员（主裁）可依据已同步原单填写裁定。</p>
        <div class="tie-grid">
          <article v-for="tie in ties" :key="tie.id" class="tie-card" :class="{ ruled: rulingOf(tie.id) }">
            <header class="tie-head">
              <strong>{{ tie.label }}</strong>
              <StatusPill :tone="rulingOf(tie.id) ? 'good' : 'warn'">{{ rulingOf(tie.id) ? '已裁定' : '待定夺' }}</StatusPill>
            </header>
            <div class="tie-teams">
              <span>{{ tie.teamA.name }}<small>{{ tie.teamA.group }}</small></span>
              <span class="vs">vs</span>
              <span>{{ tie.teamB.name }}<small>{{ tie.teamB.group }}</small></span>
            </div>
            <ul class="tie-sheets">
              <li v-for="sheet in knockout.sheets.filter(s => s.tieId === tie.id)" :key="sheet.id">
                原单 {{ sheet.id }}：胜 {{ teamName(tie.id, sheet.winnerId) }}（{{ sheet.games }}）
                <em v-if="sheet.late">迟到，不改判</em>
              </li>
              <li v-if="!knockout.sheets.some(s => s.tieId === tie.id)" class="muted">原单尚未同步。</li>
            </ul>

            <div v-if="rulingOf(tie.id)" class="ruling-locked">
              <p>决赛席位：<strong>{{ teamName(tie.id, rulingOf(tie.id)!.winnerId) }}</strong></p>
              <p class="panel-note">{{ rulingOf(tie.id)!.note }}</p>
              <small class="muted">依据原单：{{ rulingOf(tie.id)!.evidenceIds.join('、') || '无' }} · {{ rowTime(rulingOf(tie.id)!.at) }}</small>
              <div class="actions action-row">
                <AppButton :disabled="app.state.role === 'reader' || !lateDraftAvailable(tie.id)" @click="acceptLate(tie.id)">模拟迟到原单送抵</AppButton>
              </div>
            </div>
            <form v-else class="rule-form" @submit.prevent="issueRuling(tie.id)">
              <label class="field"><span>裁定胜队</span>
                <select v-model="draftFor(tie.id, tie.teamA.id).winnerId">
                  <option :value="tie.teamA.id">{{ tie.teamA.name }}</option>
                  <option :value="tie.teamB.id">{{ tie.teamB.name }}</option>
                </select>
              </label>
              <label class="field"><span>裁定依据</span>
                <textarea v-model="draftFor(tie.id, tie.teamA.id).note" rows="2" placeholder="核对记分单、临场记录后填写" />
              </label>
              <AppButton primary type="submit" :disabled="app.state.role !== 'reviewer'">主裁定夺并填入席位</AppButton>
              <p v-if="app.state.role !== 'reviewer'" class="muted">请切换到复核员（主裁）身份定夺。</p>
            </form>
          </article>
        </div>
      </section>
    </div>

    <p v-if="error" class="feedback" role="alert">{{ error }}</p>

    <!-- 既有演算与交接凭证 -->
    <div v-if="run" class="work-grid legacy-block">
      <div class="result-stack">
        <section class="panel"><h2>演算历史</h2><div class="run-list">
          <button v-for="row in app.state.runs" :key="row.id" class="run-choice" :aria-pressed="run?.id === row.id" @click="choose(row.id)">
            <strong>{{ row.scenario }}</strong><small>{{ rowTime(row.at) }} · {{ row.inputs.length }} 条输入</small>
          </button>
        </div></section>
        <section class="panel">
          <div class="actions"><h2>交接凭证</h2><StatusPill :tone="signed ? 'good' : 'neutral'">{{ signed ? '已签发' : '待签发' }}</StatusPill></div>
          <p v-if="signed" class="signed-note">{{ signed.note }}<br /><small>{{ rowTime(signed.at) }}</small></p>
          <label v-else class="field"><span>交接说明</span><textarea v-model="note" rows="3" :disabled="app.state.role !== 'reviewer'" /></label>
          <div class="actions action-row">
            <AppButton v-if="!signed" primary :disabled="app.state.role !== 'reviewer'" @click="error = workspace.sign(run!.id, note)">{{ meta.handoff }}</AppButton>
            <AppButton :disabled="!signed || app.state.role === 'reader'" @click="exportHandoff(run!, signed)">导出凭证</AppButton>
          </div>
        </section>
      </div>
      <ResultPanel :result="run.result" />
    </div>
    <section v-else class="empty legacy-block">暂无演算结果。热身、记分单与裁定可在上方直接操作；<RouterLink class="app-link" to="/workbench">前往{{ meta.modules[2] }}</RouterLink>可生成演算。</section>
  </main>
</template>
