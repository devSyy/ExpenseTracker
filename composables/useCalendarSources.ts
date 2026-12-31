// 캘린더·리포트 전망이 함께 쓰는 날짜 소스 — 여러 도메인의 데이터를 CalendarSources 한 모양으로 모은다.
import { computed } from 'vue'
import { useLoans } from '~/composables/useLoans'
import { useSavings, isInstallmentType } from '~/composables/useSavings'
import { useContracts } from '~/composables/useContracts'
import { useAnniversaries } from '~/composables/useAnniversaries'
import { useRecurring } from '~/composables/useRecurring'
import { productLabel } from '~/composables/useSavings'
import { eventsForMonth, type CalendarSources, type CalendarEvent } from '~/utils/calendarEvents'
import { housingRepo } from '~/repositories/housingRepository'
import { housingMilestones } from '~/utils/housingLedger'

export function useCalendarSources() {
  const { realLoans } = useLoans()
  const { products } = useSavings()
  const { contracts } = useContracts()
  const { anniversaries } = useAnniversaries()
  const { rules } = useRecurring()

  const sources = computed<CalendarSources>(() => ({
    loans: realLoans.value.map((l) => ({
      id: l.id, product: l.product, institution: l.institution, payDay: (l as { payDay?: number | null }).payDay ?? null,
      monthlyPayment: l.monthlyPayment, maturityDate: l.maturityDate, status: l.status, balance: l.balance
    })),
    savings: products.value.map((p, i) => ({
      id: p.id, label: productLabel(p, i), payDay: p.payDay, startDate: p.startDate, endDate: p.endDate,
      amount: Number(p.targetAmount) || 0, installment: isInstallmentType(p.type) && !!p.type
    })),
    contracts: contracts.value.map((c) => ({
      id: c.id, title: c.title, counterparty: c.counterparty, startDate: c.startDate, endDate: c.endDate,
      amount: c.amount, cycle: c.cycle, noticeDays: c.noticeDays, terminated: c.terminated, autoRenew: c.autoRenew
    })),
    anniversaries: anniversaries.value.map((a) => ({
      id: a.id, title: a.title, date: a.date, calendar: a.calendar, repeatYearly: a.repeatYearly, person: a.person
    })),
    recurring: rules.value,
    milestones: housingMilestones(realLoans.value, housingRepo.state.value)
  }))

  const eventsOf = (y: number, m: number): CalendarEvent[] => eventsForMonth(sources.value, y, m)
  return { sources, eventsOf }
}
