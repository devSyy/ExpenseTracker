// 차량 구매 시뮬레이터 컴포저블.
//
// 현재 지출 기준선은 useSpendingGoals와 같은 집계(지출제외·환불 상계·이체·저축 제외, 멤버/숨김 카테고리 반영)를
// 그대로 빌려 쓴다 — 여기서 거래를 다시 걸러 이중 정의하지 않는다.
import { computed, ref, watch } from 'vue'
import { carPlanRepo } from '~/repositories/carPlanRepository'
import { useSpendingGoals } from '~/composables/useSpendingGoals'
import { createId } from '~/utils/id'
import { MAX_CANDIDATES, evaluate, newCandidate, type CarCandidate, type CarEval, type FuelType } from '~/utils/carPlan'

/** 최근 N개월(이번 달 제외)의 평균 월 지출. 데이터가 있는 달만 센다. */
function recentAvgMonthly(dayMap: Map<string, { total: number }>, months: number, now = new Date()) {
  const sums: number[] = []
  for (let i = 1; i <= months; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    const prefix = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-`
    let sum = 0, any = false
    for (const [k, v] of dayMap) if (k.startsWith(prefix)) { sum += v.total; any = true }
    if (any) sums.push(sum)
  }
  return { avg: sums.length ? sums.reduce((a, b) => a + b, 0) / sums.length : 0, months: sums.length }
}

export function useCarPlan() {
  const state = carPlanRepo.state
  const { dayMap, goals } = useSpendingGoals()
  const selectedId = ref(state.value.candidates[0]?.id ?? '')

  // 업로드/복원으로 후보 목록이 통째로 바뀌면 선택 id 가 사라질 수 있다 → 첫 후보로 보정
  watch(() => state.value.candidates.map((c) => c.id).join('|'), () => {
    if (!state.value.candidates.some((c) => c.id === selectedId.value)) selectedId.value = state.value.candidates[0]?.id ?? ''
  })

  const selected = computed(() => state.value.candidates.find((c) => c.id === selectedId.value) ?? state.value.candidates[0])

  const evals = computed<Record<string, CarEval>>(() => {
    const out: Record<string, CarEval> = {}
    for (const c of state.value.candidates) out[c.id] = evaluate(c, state.value.holdYears, state.value.annualKm)
    return out
  })

  const baseline = computed(() => recentAvgMonthly(dayMap.value, 3))
  const monthlyGoal = computed(() => goals.value.monthly)

  function addCandidate(fuel: FuelType = '가솔린'): CarCandidate | null {
    if (state.value.candidates.length >= MAX_CANDIDATES) return null
    const c = newCandidate(createId('car-'), `후보 ${state.value.candidates.length + 1}`, fuel)
    state.value.candidates.push(c)
    selectedId.value = c.id
    return c
  }

  function duplicateCandidate(id: string): CarCandidate | null {
    const src = state.value.candidates.find((c) => c.id === id)
    if (!src || state.value.candidates.length >= MAX_CANDIDATES) return null
    const c: CarCandidate = { ...src, id: createId('car-'), name: `${src.name} 복사` }
    state.value.candidates.push(c)
    selectedId.value = c.id
    return c
  }

  function removeCandidate(id: string): boolean {
    if (state.value.candidates.length <= 1) return false
    const i = state.value.candidates.findIndex((c) => c.id === id)
    if (i < 0) return false
    state.value.candidates.splice(i, 1)
    if (selectedId.value === id) selectedId.value = state.value.candidates[Math.max(0, i - 1)].id
    return true
  }

  function reset() {
    carPlanRepo.reset()
    selectedId.value = state.value.candidates[0]?.id ?? ''
  }

  return { state, selectedId, selected, evals, baseline, monthlyGoal, addCandidate, duplicateCandidate, removeCandidate, reset }
}
