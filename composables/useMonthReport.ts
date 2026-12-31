// 월 마감 리포트 컴포저블 — 대시보드 거래(미러링 포함)를 리포트용 거래(ReportTx)로 바꾸고 월별 리포트를 만든다.
// 집계 규칙은 대시보드 KPI와 같다: 지출 = 제외되지 않은 flowKind '지출', 수입 = flowKind '수입', 저축 = 저축 흐름.
import { computed } from 'vue'
import { useExpenses, flowKind, isExcluded, isSavingsFlow, savingsAmountOf } from '~/composables/useExpenses'
import { useFamily } from '~/composables/useFamily'
import { useTaxonomies } from '~/composables/useTaxonomies'
import { spendingGoalsRepo } from '~/repositories/spendingGoalsRepository'
import { reportMemosRepo } from '~/repositories/featureRepositories'
import { buildReport, type ReportTx } from '~/utils/monthReport'
import { detectCollectionGaps } from '~/utils/dataCheck'

const memos = reportMemosRepo.state

export function useMonthReport() {
  const { transactions, calcTransactions, displayOwnerOf: ownerOf } = useExpenses()
  const fam = useFamily()
  const tax = useTaxonomies()

  const reportTxs = computed<ReportTx[]>(() => {
    const hidden = new Set(tax.categories.value.filter((c) => c.hidden).map((c) => c.name))
    const out: ReportTx[] = []
    for (const t of calcTransactions.value) {
      if (!fam.isMemberActive(t.memberId) || hidden.has(t.category)) continue
      const base = { id: t.id, date: t.date, amount: Number(t.amount) || 0, category: t.category, paymentMethod: t.paymentMethod, costType: t.costType, description: t.description, oneOff: t.oneOff === true, memberId: ownerOf(t) }
      const kind = flowKind(t)
      if (kind === '수입') out.push({ ...base, kind: '수입' })
      else if (kind === '저축') out.push({ ...base, amount: savingsAmountOf(t), kind: '저축' }) // 저축 인출은 음수 — 저축 합계에서 빠진다
      else if (kind === '지출' && !isExcluded(t)) {
        out.push({ ...base, kind: '지출' })
        if (isSavingsFlow(t)) out.push({ ...base, kind: '저축' }) // 저축 태그 결제수단: 지출에도 남고 저축으로도 센다 (대시보드와 동일)
      }
    }
    return out
  })

  /** 거래가 있는 달 목록(최신순) + 이번 달 */
  const months = computed<{ y: number; m: number; key: string }[]>(() => {
    const set = new Set<string>()
    const now = new Date()
    set.add(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`)
    for (const t of reportTxs.value) set.add(`${t.date.getFullYear()}-${String(t.date.getMonth() + 1).padStart(2, '0')}`)
    return [...set].sort().reverse().map((key) => ({ key, y: +key.slice(0, 4), m: +key.slice(5, 7) }))
  })

  // 데이터 완결성 — 데이터 점검 화면과 같은 판정 (수기 입력 미러는 연동 대상이 아니므로 뺀다)
  const gaps = computed(() => detectCollectionGaps(transactions.value.filter((t) => !t.ieSourceId && fam.isMemberActive(t.memberId))))

  const monthlyGoal = computed(() => spendingGoalsRepo.state.value.monthly || 0)
  const categoryBudgets = computed(() => spendingGoalsRepo.state.value.categories ?? {})
  const reportFor = (y: number, m: number, excludeOneOff = false) =>
    buildReport(reportTxs.value, y, m, monthlyGoal.value, { gaps: gaps.value, categoryBudgets: categoryBudgets.value, excludeOneOff })

  function saveMemo(ym: string, memo: string, close: boolean) {
    const cur = memos.value[ym]
    memos.value = { ...memos.value, [ym]: { memo, closedAt: close ? new Date().toISOString() : (cur?.closedAt ?? '') } }
  }
  function reopen(ym: string) {
    const cur = memos.value[ym]
    if (cur) memos.value = { ...memos.value, [ym]: { ...cur, closedAt: '' } }
  }

  return { reportTxs, months, reportFor, monthlyGoal, memos, saveMemo, reopen }
}
