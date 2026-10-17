// 목표 저축 플래너 컴포저블 — 목표 CRUD와 계산 결과(planGoal)를 묶는다.
import { computed } from 'vue'
import { createId } from '~/utils/id'
import { savingsGoalsRepo, monthlySavingsGoalRepo } from '~/repositories/featureRepositories'
import { useSavings } from '~/composables/useSavings'
import { planGoal, type SavingsGoal, type GoalPlan } from '~/utils/goalPlan'
import { todayYmd } from '~/utils/recurring'

const goals = savingsGoalsRepo.state

export type GoalInput = Omit<SavingsGoal, 'id' | 'createdAt'>

export const emptyGoal = (): GoalInput => ({
  name: '', targetAmount: 0, targetDate: '', startAmount: 0, monthlyContribution: 0, annualRate: 3, linkedProductIds: [], note: ''
})

function validate(i: GoalInput): string | null {
  if (!i.name.trim()) return '목표 이름을 입력하세요'
  if (!(i.targetAmount > 0)) return '목표 금액을 1원 이상 입력하세요'
  if (!i.targetDate) return '목표일을 입력하세요'
  if (i.annualRate < 0 || i.annualRate > 100) return '수익률은 0~100% 사이로 입력하세요'
  return null
}

function addGoal(input: GoalInput): { ok: boolean; error?: string } {
  const err = validate(input)
  if (err) return { ok: false, error: err }
  goals.value = [...goals.value, { ...input, name: input.name.trim(), id: createId('sg_'), createdAt: new Date().toISOString() }]
  return { ok: true }
}
function updateGoal(id: string, input: GoalInput): { ok: boolean; error?: string } {
  const err = validate(input)
  if (err) return { ok: false, error: err }
  goals.value = goals.value.map((g) => (g.id === id ? { ...g, ...input, name: input.name.trim() } : g))
  return { ok: true }
}
function removeGoal(id: string) { goals.value = goals.value.filter((g) => g.id !== id) }

/** 월 저축 목표 금액 — 목표 페이지에서 설정하고 대시보드 저축 비율 카드가 읽는다 */
export function useMonthlySavingsGoal() {
  const monthlyGoal = monthlySavingsGoalRepo.state
  const setMonthlyGoal = (n: number) => { monthlyGoal.value = Math.max(0, Math.trunc(Number(n) || 0)) }
  const addMonthlyGoal = (delta: number) => setMonthlyGoal(monthlyGoal.value + delta)
  return { monthlyGoal, setMonthlyGoal, addMonthlyGoal }
}

export function useSavingsGoals() {
  const { productSummaries } = useSavings()
  const plans = computed<{ goal: SavingsGoal; plan: GoalPlan; linkedPaid: number }[]>(() => {
    const paid = new Map(productSummaries.value.map((p) => [p.id, p.paid]))
    const today = todayYmd()
    return goals.value.map((goal) => {
      const linkedPaid = goal.linkedProductIds.reduce((s, id) => s + (paid.get(id) ?? 0), 0)
      return { goal, linkedPaid, plan: planGoal(goal, linkedPaid, today) }
    })
  })
  return { goals, plans, productSummaries, addGoal, updateGoal, removeGoal }
}
