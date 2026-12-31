// 정기 거래 컴포저블 — 규칙 CRUD와 자동 생성.
// 생성된 거래는 수입/지출 관리 장부(useIncomeExpense)에 들어가고, 거기서 대시보드로 미러링된다.
import { computed } from 'vue'
import { createId } from '~/utils/id'
import { recurringRepo } from '~/repositories/featureRepositories'
import { useIncomeExpense } from '~/composables/useIncomeExpense'
import { dueDates, addDaysYmd, nextOccurrence, monthlyEquivalent, type RecurringRule } from '~/utils/recurring'
import { todayYmd } from '~/utils/format'

const rules = recurringRepo.state

export type RecurringRuleInput = Omit<RecurringRule, 'id' | 'createdAt' | 'generatedThrough' | 'lastRunAt'> & { backfill?: boolean }

function validate(i: Partial<RecurringRuleInput>): string | null {
  if (!(i.title ?? '').trim()) return '이름을 입력하세요'
  if (!(Number(i.amount) > 0)) return '금액을 1원 이상 입력하세요'
  if (!i.startDate) return '시작일을 입력하세요'
  if (i.endDate && i.endDate < (i.startDate ?? '')) return '종료일이 시작일보다 빠릅니다'
  if (!(i.category ?? '').trim()) return '카테고리를 선택하세요'
  return null
}

function addRule(input: RecurringRuleInput): { ok: boolean; error?: string; rule?: RecurringRule } {
  const err = validate(input)
  if (err) return { ok: false, error: err }
  const today = todayYmd()
  const { backfill, ...rest } = input
  const rule: RecurringRule = {
    ...rest,
    title: rest.title.trim(),
    amount: Math.abs(Number(rest.amount)),
    id: createId('rc_'),
    // 과거 분을 만들지 않으려면 오늘(포함)까지를 이미 처리한 것으로 둔다
    generatedThrough: backfill ? '' : (rest.startDate > today ? '' : today),
    lastRunAt: '',
    ...(rest.enabled ? {} : { pausedAt: today }),
    createdAt: new Date().toISOString()
  }
  rules.value = [...rules.value, rule]
  return { ok: true, rule }
}

/**
 * 사용을 끄고 켤 때의 처리 기준선. 다시 켜면 쉬던 기간은 건너뛰고 오늘 분부터 만든다.
 * 끈 날 바로 다시 켜면(잘못 누른 경우) 아직 입력하지 않은 분이 사라지지 않게 그대로 둔다.
 */
function applyPause(prev: RecurringRule, next: RecurringRule, today: string): RecurringRule {
  if (prev.enabled === next.enabled) return next
  if (!next.enabled) return { ...next, pausedAt: today }
  const { pausedAt, ...rest } = next
  if (pausedAt === today) return rest
  const yesterday = addDaysYmd(today, -1)
  return { ...rest, generatedThrough: rest.generatedThrough > yesterday ? rest.generatedThrough : yesterday }
}

function updateRule(id: string, patch: Partial<RecurringRule>, today: string = todayYmd()): { ok: boolean; error?: string } {
  const idx = rules.value.findIndex((r) => r.id === id)
  if (idx === -1) return { ok: false, error: '규칙을 찾을 수 없습니다' }
  const merged = { ...rules.value[idx], ...patch }
  const err = validate(merged)
  if (err) return { ok: false, error: err }
  // 시작일을 앞당기면 그 사이 분도 처리 대상이 되도록 기준선을 풀지 않는다(의도치 않은 대량 생성 방지) — 필요하면 '과거분 생성'을 쓴다
  const next = rules.value.slice()
  next[idx] = applyPause(rules.value[idx], merged, today)
  rules.value = next
  return { ok: true }
}

function removeRule(id: string): boolean {
  const before = rules.value.length
  rules.value = rules.value.filter((r) => r.id !== id)
  return rules.value.length < before
}

/** 이 결제수단으로 입력하는 규칙 수 */
function countByPayment(name: string): number {
  return rules.value.filter((r) => r.paymentMethod === name).length
}

/** 결제수단 이름 변경·삭제를 규칙에 반영한다. 바뀐 규칙 수를 돌려준다 */
function remapPayment(from: string, to: string): number {
  const n = from === to ? 0 : countByPayment(from)
  if (n > 0) rules.value = rules.value.map((r) => (r.paymentMethod === from ? { ...r, paymentMethod: to } : r))
  return n
}

export interface RunResult { created: number; rules: number; titles: string[] }

/**
 * 도래한 발생일을 거래로 만든다. onlyAuto=true면 auto 규칙만(앱 시작 시 자동 실행용).
 * 규칙마다 generatedThrough를 오늘로 올려 같은 날짜가 두 번 만들어지지 않게 한다.
 */
function runDue(opts: { onlyAuto?: boolean; ruleId?: string; today?: string } = {}): RunResult {
  const today = opts.today ?? todayYmd()
  const ie = useIncomeExpense()
  const res: RunResult = { created: 0, rules: 0, titles: [] }
  const next = rules.value.map((r) => {
    if (opts.ruleId && r.id !== opts.ruleId) return r
    if (opts.onlyAuto && !r.auto) return r
    const dates = dueDates(r, today)
    // 꺼진 규칙은 두고(다시 켤 때 applyPause가 기준선을 올린다), 켜진 규칙은 도래한 날짜가 없어도 오늘로 올린다 — 이후 시작일을 당겨도 옛 분이 쏟아지지 않게
    if (!r.enabled) return r
    let made = 0
    for (const date of dates) {
      const tx = ie.add({
        date, kind: r.kind, category: r.category, description: r.title,
        paymentMethod: r.paymentMethod, amount: r.amount,
        note: `정기 거래 · ${r.title}`
      })
      if (tx) made++
    }
    if (made > 0) { res.created += made; res.rules++; res.titles.push(r.title) }
    return { ...r, generatedThrough: r.generatedThrough && r.generatedThrough > today ? r.generatedThrough : today, lastRunAt: made > 0 ? new Date().toISOString() : r.lastRunAt }
  })
  rules.value = next
  return res
}

/** 지금 만들어질 거래 수(미리보기) */
const pendingCount = computed(() => {
  const today = todayYmd()
  return rules.value.reduce((n, r) => n + dueDates(r, today).length, 0)
})

const monthlyOut = computed(() => rules.value.filter((r) => r.enabled && r.kind === '지출').reduce((s, r) => s + monthlyEquivalent(r), 0))
const monthlyIn = computed(() => rules.value.filter((r) => r.enabled && r.kind === '수입').reduce((s, r) => s + monthlyEquivalent(r), 0))

export function useRecurring() {
  return { rules, addRule, updateRule, removeRule, countByPayment, remapPayment, runDue, pendingCount, monthlyOut, monthlyIn, nextOccurrence, addDaysYmd }
}
