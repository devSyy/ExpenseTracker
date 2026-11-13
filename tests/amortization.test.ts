// 실행: npm test — 설계 문서(docs/주택자산_주택담보대출_기능설계.md) 부록 A의 검증값을 고정한다.
// 기준 예시: 4억 원 · 연 4.0% · 360개월 (독립 계산값, 반올림 없음)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addMonthsClamped, balanceAfter, buildSchedule, compareSchedules, daysBetweenYmd, prepayFee, sumRange,
  type AmortLoan
} from '../utils/amortization.ts'
import { annuityPayment, simulate } from '../utils/loanSim.ts'

const near = (a: number, b: number, eps = 1) => assert.ok(Math.abs(a - b) <= eps, `${a} !≈ ${b} (±${eps})`)
const BASE: AmortLoan = { principal: 400_000_000, annualRate: 4, method: '원리금균등', termMonths: 360 }

// ── 상환 방식별 ──
test('원리금균등: 월 1,909,661.18원, 총이자 287,478,025원', () => {
  const r = buildSchedule(BASE)
  assert.equal(r.months, 360)
  near(r.rows[0].payment, 1_909_661.18, 0.01)
  near(r.rows[0].interest, 1_333_333.33, 0.01)
  near(r.totalInterest, 287_478_025)
  near(r.totalPrincipal, 400_000_000, 1e-3)
  assert.equal(r.rows.at(-1)!.closing, 0)
  assert.deepEqual(r.warnings, [])
})

test('원금균등: 첫 회차 2,444,444원, 총이자 240,666,667원, 상환액은 매월 감소', () => {
  const r = buildSchedule({ ...BASE, method: '원금균등' })
  near(r.rows[0].payment, 2_444_444.44, 0.01)
  near(r.totalInterest, 240_666_667)
  assert.ok(r.rows[1].payment < r.rows[0].payment)
  near(r.rows[0].principal, r.rows[200].principal, 1e-6)
})

test('만기일시상환: 매월 이자만, 마지막 회차에 원금 전액 — 총이자 4억 8천만원', () => {
  const r = buildSchedule({ ...BASE, method: '만기일시상환' })
  near(r.rows[0].payment, 1_333_333.33, 0.01)
  assert.equal(r.rows[0].principal, 0)
  assert.equal(r.rows[358].closing, 400_000_000)
  near(r.rows[359].principal, 400_000_000, 1e-6)
  near(r.totalInterest, 480_000_000)
})

test('60회차 후 잔액 361,790,053원, 그동안 이자 76,369,723원', () => {
  const r = buildSchedule(BASE)
  near(balanceAfter(r, 60, BASE.principal), 361_790_053)
  near(sumRange(r, 1, 60).interest, 76_369_723)
  assert.equal(balanceAfter(r, 0, BASE.principal), BASE.principal)
  assert.equal(balanceAfter(r, 999, BASE.principal), 0)
})

test('금리 0%: 원금 ÷ 회차, 이자 0, NaN 없음', () => {
  const r = buildSchedule({ principal: 12_000_000, annualRate: 0, method: '원리금균등', termMonths: 12 })
  assert.equal(r.rows[0].payment, 1_000_000)
  assert.equal(r.totalInterest, 0)
  assert.ok(r.rows.every((x) => Number.isFinite(x.principal)))
})

test('loanSim(대출 메뉴 시뮬레이터)과 같은 조건이면 총이자가 같다', () => {
  const ours = buildSchedule(BASE)
  const theirs = simulate({ balance: BASE.principal, rate: 4, method: '원리금균등', remainingMonths: 360 })
  near(ours.totalInterest, theirs.totalInterest, 1e-3)
  assert.equal(ours.months, theirs.months)
})

// ── 원 단위 반올림 ──
test('원 단위: 이자는 절사된 정수, 원금 합계는 대출금과 정확히 같고 마지막 회차가 잔액을 보정한다', () => {
  const r = buildSchedule({ ...BASE, rounding: 'won' })
  assert.ok(r.rows.every((x) => Number.isInteger(x.interest) && Number.isInteger(x.principal)))
  assert.equal(r.rows[0].interest, 1_333_333)
  assert.equal(r.rows[0].payment, 1_909_661)
  assert.equal(r.totalPrincipal, 400_000_000)
  assert.equal(r.rows.at(-1)!.closing, 0)
  near(r.totalInterest, 287_478_025, 2_000)
})

test('원 단위 반올림(round) 옵션', () => {
  const r = buildSchedule({ principal: 1_000_000, annualRate: 5, method: '원리금균등', termMonths: 12, rounding: 'won', interestRound: 'round' })
  assert.equal(r.rows[0].interest, 4_167) // 4,166.67 → 반올림
})

// ── 거치 ──
test('거치 12개월: 그동안 이자만, 13회차부터 남은 108회차로 원리금균등', () => {
  const r = buildSchedule({ principal: 120_000_000, annualRate: 3, method: '원리금균등', termMonths: 120, graceMonths: 12 })
  for (let i = 0; i < 12; i++) {
    assert.equal(r.rows[i].principal, 0)
    assert.equal(r.rows[i].grace, true)
    near(r.rows[i].interest, 300_000, 1e-6)
  }
  near(r.rows[12].payment, annuityPayment(120_000_000, 3, 108), 1e-6)
  assert.equal(r.months, 120)
  assert.equal(r.rows.at(-1)!.closing, 0)
})

test('거치가 대출 기간 이상이면 마지막 회차에 원금 상환 + 경고', () => {
  const r = buildSchedule({ principal: 10_000_000, annualRate: 3, method: '원리금균등', termMonths: 12, graceMonths: 24 })
  assert.equal(r.rows.at(-1)!.closing, 0)
  assert.ok(r.warnings.some((w) => w.includes('거치')))
})

// ── 금리 변경 ──
test('61회차부터 5%: 월 2,114,989원(+205,327), 남은 이자 272,706,533 vs 유지 211,108,302', () => {
  const base = buildSchedule(BASE)
  const alt = buildSchedule(BASE, [{ kind: 'rateChange', seq: 61, rate: 5 }])
  near(alt.rows[60].payment, 2_114_989)
  near(alt.rows[60].payment - base.rows[60].payment, 205_327)
  near(sumRange(alt, 61, 360).interest, 272_706_533)
  near(sumRange(base, 61, 360).interest, 211_108_302)
  // 이미 낸 이자(1~60회차)는 바뀌지 않는다
  near(sumRange(alt, 1, 60).interest, sumRange(base, 1, 60).interest, 1e-6)
  assert.equal(alt.months, 360)
  assert.equal(alt.rows[60].rate, 5)
})

// ── 중도상환 ──
test('12회차 후 5천만 중도상환 A(기간 단축): 이자 90,703,344원 절감, 287회차에 종료', () => {
  const base = buildSchedule(BASE)
  const alt = buildSchedule(BASE, [{ kind: 'prepay', seq: 12, amount: 50_000_000, mode: 'shorten' }])
  const c = compareSchedules(base, alt)
  near(c.interestSaved, 90_703_344)
  assert.equal(alt.months, 287)
  assert.equal(c.monthsSaved, 73)
  near(alt.rows[12].payment, base.rows[12].payment, 1e-6) // 월 상환액 유지
  assert.equal(alt.rows[11].extra, 50_000_000)
})

test('12회차 후 5천만 중도상환 B(상환액 감소): 이자 34,559,383원 절감, 월 1,666,674원', () => {
  const base = buildSchedule(BASE)
  const alt = buildSchedule(BASE, [{ kind: 'prepay', seq: 12, amount: 50_000_000, mode: 'reduce' }])
  near(compareSchedules(base, alt).interestSaved, 34_559_383)
  near(alt.rows[12].payment, 1_666_674)
  assert.equal(alt.months, 360)
})

test('중도상환수수료는 순절감에서 빠진다', () => {
  const base = buildSchedule(BASE)
  const alt = buildSchedule(BASE, [{ kind: 'prepay', seq: 12, amount: 50_000_000, mode: 'shorten', feePct: 1.2 }])
  const c = compareSchedules(base, alt)
  near(c.fee, 600_000, 1e-6)
  near(c.netSaved, 90_703_344 - 600_000)
})

test('중도상환이 잔액보다 크면 완납 + 경고', () => {
  const alt = buildSchedule({ ...BASE, termMonths: 12, principal: 10_000_000 }, [{ kind: 'prepay', seq: 3, amount: 99_000_000, mode: 'shorten' }])
  assert.equal(alt.months, 3)
  assert.equal(alt.rows.at(-1)!.closing, 0)
  assert.ok(alt.warnings.some((w) => w.includes('잔액만큼')))
})

test('잔존기간 비례 중도상환수수료', () => {
  const i = { amount: 100_000_000, feePct: 1.2, startDate: '2025-01-01', waiverUntil: '2028-01-01' }
  near(prepayFee({ ...i, date: '2026-07-02', sliding: true }), 1_200_000 * 548 / 1095, 1e-6)
  assert.equal(prepayFee({ ...i, date: '2026-07-02' }), 1_200_000)
  assert.equal(prepayFee({ ...i, date: '2028-01-01', sliding: true }), 0)
  assert.equal(prepayFee({ ...i, date: '2026-07-02', feePct: 0 }), 0)
})

// ── 추가 대출 · 만기 연장 · 방식 변경 ──
test('추가 대출 / 만기 연장 / 상환 방식 변경 이벤트', () => {
  const add = buildSchedule(BASE, [{ kind: 'additional', seq: 13, amount: 50_000_000 }])
  near(add.rows[12].opening, buildSchedule(BASE).rows[11].closing + 50_000_000, 1e-6)
  assert.equal(add.rows.at(-1)!.closing, 0)
  assert.equal(add.months, 360)

  const ext = buildSchedule(BASE, [{ kind: 'extend', seq: 121, termMonths: 480 }])
  assert.equal(ext.months, 480)
  assert.ok(ext.rows[120].payment < buildSchedule(BASE).rows[120].payment)

  const mc = buildSchedule(BASE, [{ kind: 'methodChange', seq: 61, method: '원금균등' }])
  near(mc.rows[60].principal, mc.rows[100].principal, 1e-6)
  assert.equal(mc.rows.at(-1)!.closing, 0)
})

test('거치 조기 종료 이벤트', () => {
  const r = buildSchedule({ principal: 120_000_000, annualRate: 3, method: '원리금균등', termMonths: 120, graceMonths: 24 }, [{ kind: 'graceEnd', seq: 7 }])
  assert.equal(r.rows[5].grace, true)
  assert.equal(r.rows[6].grace, false)
  near(r.rows[6].payment, annuityPayment(120_000_000, 3, 114), 1e-6)
})

// ── 날짜 ──
test('상환일 31일: 없는 달은 말일로 당긴다 (평년 28일, 윤년 29일)', () => {
  assert.equal(addMonthsClamped('2026-01-31', 1), '2026-02-28')
  assert.equal(addMonthsClamped('2028-01-31', 1), '2028-02-29')
  assert.equal(addMonthsClamped('2026-12-15', 1), '2027-01-15')
  const r = buildSchedule({ ...BASE, startDate: '2026-01-31', payDay: 31 })
  assert.deepEqual(r.rows.slice(0, 3).map((x) => x.date), ['2026-02-28', '2026-03-31', '2026-04-30'])
  assert.equal(r.lastDate, '2056-01-31')
})

test('첫 상환일을 따로 지정하면 그 날짜부터 매월', () => {
  const r = buildSchedule({ ...BASE, startDate: '2026-01-10', firstPayDate: '2026-03-10' })
  assert.equal(r.rows[0].date, '2026-03-10')
  assert.equal(r.rows[1].date, '2026-04-10')
})

test('일할 이자(365): 실행일~첫 상환일 실제 일수', () => {
  const r = buildSchedule({ ...BASE, startDate: '2026-01-10', firstPayDate: '2026-03-10', interestBasis: 'daily365' })
  assert.equal(r.rows[0].days, 59)
  near(r.rows[0].interest, 400_000_000 * 0.04 * 59 / 365, 1e-6)
  assert.equal(r.rows[1].days, 31)
  assert.equal(r.rows.at(-1)!.closing, 0)
})

test('일할 이자(윤년 366): 해를 넘는 회차는 해마다 나눠 계산', () => {
  const loan: AmortLoan = { principal: 100_000_000, annualRate: 4, method: '만기일시상환', termMonths: 24, startDate: '2027-11-15', interestBasis: 'dailyActual' }
  const r = buildSchedule(loan)
  assert.equal(r.rows[1].date, '2028-01-15')
  assert.equal(daysBetweenYmd('2027-12-15', '2028-01-15'), 31)
  near(r.rows[1].interest, 100_000_000 * 0.04 * (17 / 365 + 14 / 366), 1e-6)
})

test('날짜로 준 이벤트: 금리 변경은 그 날 이후 첫 회차, 중도상환은 그 날 이전 마지막 회차', () => {
  const loan: AmortLoan = { ...BASE, firstPayDate: '2026-02-15' }
  const r = buildSchedule(loan, [
    { kind: 'rateChange', date: '2026-05-20', rate: 5 },
    { kind: 'prepay', date: '2026-05-20', amount: 10_000_000, mode: 'shorten' }
  ])
  assert.equal(r.rows[3].rate, 4) // 4회차 2026-05-15
  assert.equal(r.rows[4].rate, 5) // 5회차 2026-06-15
  assert.equal(r.rows[3].extra, 10_000_000)
})

test('날짜 정보 없이 날짜 이벤트를 주면 건너뛰고 경고', () => {
  const r = buildSchedule(BASE, [{ kind: 'rateChange', date: '2026-05-20', rate: 5 }])
  assert.equal(r.rows[100].rate, 4)
  assert.ok(r.warnings.length > 0)
})

// ── 실제 납부 · 은행 고지액 ──
test('실제 납부가 예정과 같으면 이후 회차도 그대로', () => {
  const base = buildSchedule({ ...BASE, rounding: 'won' })
  const r = buildSchedule({ ...BASE, rounding: 'won' }, [], [{ seq: 1, principal: base.rows[0].principal, interest: base.rows[0].interest }])
  assert.equal(r.rows[0].status, 'paid')
  assert.equal(r.rows[1].status, 'scheduled')
  assert.equal(r.rows[100].payment, base.rows[100].payment)
})

test('실제 원금을 더 냈으면 실제 잔액에서 다시 계산하고 만기는 유지', () => {
  const base = buildSchedule(BASE)
  const r = buildSchedule(BASE, [], [{ seq: 1, principal: base.rows[0].principal + 1_000_000, interest: base.rows[0].interest }])
  near(r.rows[1].opening, base.rows[1].opening - 1_000_000, 1e-6)
  assert.ok(r.rows[1].payment < base.rows[1].payment)
  assert.equal(r.months, 360)
  assert.equal(r.rows.at(-1)!.closing, 0)
})

test('은행 고지 월상환액이 있으면 그 금액을 쓴다', () => {
  const r = buildSchedule({ ...BASE, quotedPayment: 1_910_000 })
  assert.equal(r.rows[0].payment, 1_910_000)
  assert.equal(r.rows.at(-1)!.closing, 0)
  assert.ok(r.months <= 360)
})

// ── 예외 ──
test('월 상환액이 이자보다 적으면 원금 0 + 경고, 만기에 잔액 상환', () => {
  const r = buildSchedule({ ...BASE, quotedPayment: 1_000_000 })
  assert.equal(r.rows[0].principal, 0)
  assert.ok(r.warnings.some((w) => w.includes('이자보다 적어')))
  assert.equal(r.rows.at(-1)!.closing, 0)
})

test('600회차 초과 조건은 중단하고 경고', () => {
  const r = buildSchedule({ ...BASE, termMonths: 700 })
  assert.equal(r.months, 600)
  assert.ok(r.warnings.some((w) => w.includes('600')))
})

test('잔액 0 / 기간 0이면 빈 결과', () => {
  assert.equal(buildSchedule({ ...BASE, principal: 0 }).months, 0)
  assert.equal(buildSchedule({ ...BASE, termMonths: 0 }).months, 0)
})
