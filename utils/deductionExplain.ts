// 카드 소득공제 요약의 용어 설명 팝업 내용 (components/cards/DeductionTerm.vue).
// 숫자는 이미 계산된 DeductionResult만 읽는다 — 화면 값과 어긋나지 않게 다시 계산하지 않는다.
// 기준 숫자(공제 기준금액 %, 한도, 공제율)는 모두 rules에서 읽는다 — 기준표를 고치거나 연도가 바뀌어도 설명이 계산과 같게.
// 분석: docs/소득공제_용어설명팝업_분석_2026-11-15.md
import type { DeductionResult } from './cardDeduction'
import type { Headroom } from './deductionHeadroom'
import { BUCKET_LABEL, RATED_BUCKETS, type DeductionRules, type RatedBucket } from './deductionRules'

export type TermKey = 'usage' | 'deduction' | 'saving' | 'threshold' | 'baseLimit' | 'extraLimit' | 'maxDeduction' | 'reachUsage' | 'excess'

export interface ExplainRow {
  label: string
  value: string
  /** 결과 줄 (굵게) */
  strong?: boolean
  /** 보조 줄 (흐리게) */
  muted?: boolean
  /** 이 근로자에게 적용되는 구간 */
  active?: boolean
}

export interface ExplainLink {
  label: string
  /** 다른 페이지로 이동 */
  to?: string
  /** 소득공제 탭 안의 다른 화면 */
  view?: 'review' | 'rules' | 'dual'
}

export interface Explanation {
  title: string
  /** 연말 예상 기준이면 표시 */
  basis: string
  summary: string
  rows: ExplainRow[]
  formula: string
  notes: string[]
  links: ExplainLink[]
}

export interface ExplainInput {
  res: DeductionResult
  rules: DeductionRules
  /** 근로자 이름 */
  name: string
  salary: number | null
  childCount: number
  childCountIsDefault: boolean
  marginalRatePct: number
  /** 화면에 보이는 절세액 (모드에 맞춘 값) */
  saving: number
  mode: 'actual' | 'projected'
  /** 연말 예상에서 월평균으로 채운 남은 개월 수(소수) */
  remainingMonths?: number | null
  /** 거래가 있는 달 표시 (예: '1~11월 거래') */
  coverage?: string
  /** 기준표가 없어 다른 연도 값을 쓰는 중이면 그 연도 */
  fallbackFrom?: number | null
  /** 한도 도달 사용액·초과분 (utils/deductionHeadroom.ts) — 같은 모드의 값 */
  headroom?: Headroom | null
  /** 다른 근로자가 있어 맞벌이 비교로 보낼 수 있는지 */
  hasOtherEarner?: boolean
}

/** 원 단위 (반올림) */
export const won = (n: number): string => `${Math.round(n).toLocaleString('ko-KR')}원`
/** 만 원 단위 — 기준표 금액(만 원으로 나누어떨어짐) 표시용 */
const manWon = (n: number): string => `${(Math.round(n / 10_000)).toLocaleString('ko-KR')}만원`
const pct = (r: number): string => `${Math.round(r * 1000) / 10}%`

const TITLES: Record<TermKey, string> = {
  usage: '공제 대상 사용액',
  deduction: '예상 공제액',
  saving: '예상 절세액',
  threshold: '공제 기준금액 (최저사용금액)',
  baseLimit: '기본한도',
  extraLimit: '추가한도',
  maxDeduction: '최대 공제액',
  reachUsage: '한도 도달 사용액',
  excess: '초과분'
}

const salaryRange = (tiers: readonly { maxSalary: number | null }[], i: number): string => {
  const t = tiers[i]!
  const prev = i > 0 ? tiers[i - 1]!.maxSalary : null
  if (t.maxSalary !== null) return `총급여 ${manWon(t.maxSalary)} 이하`
  return prev !== null ? `총급여 ${manWon(prev)} 초과` : '총급여 전체'
}

/** 이 근로자의 총급여에 맞는 구간 번호 (총급여가 없으면 -1) */
const tierIndex = (tiers: readonly { maxSalary: number | null }[], salary: number | null): number =>
  salary === null || salary <= 0 ? -1 : tiers.findIndex((t) => t.maxSalary === null || salary <= t.maxSalary)

/** 추가한도 대상 구분 이름 — 결과가 없으면(총급여 미입력) 기준표에서 읽는다 */
const extraNames = (res: DeductionResult, rules: DeductionRules): string => {
  const list = res.extraBuckets.length ? res.extraBuckets : rules.extraLimit[rules.extraLimit.length - 1]?.buckets ?? []
  return list.filter((b) => !(b === 'transit' && rules.transitFollowsPayment)).map((b) => BUCKET_LABEL[b]).join('·')
}

const bucketName = (b: RatedBucket, rules: DeductionRules): string => `${BUCKET_LABEL[b]}(${pct(rules.rates[b])})`

export function explainDeduction(key: TermKey, x: ExplainInput): Explanation {
  const { res, rules } = x
  const noSalary = res.status === 'noSalary'
  const out: Explanation = {
    title: key === 'deduction' && x.mode === 'projected' ? '연말 예상 공제액' : TITLES[key],
    basis: x.mode === 'projected' ? '연말 예상 기준 — 남은 달을 최근 월평균으로 채운 값' : '현재까지 올린 거래 기준',
    summary: '',
    rows: [],
    formula: '',
    notes: [],
    links: []
  }
  const salaryLink: ExplainLink = { label: '가족 페이지에서 총급여·세율 입력', to: '/family#tax' }
  const needSalary = () => {
    out.notes.push('총급여를 입력해야 공제 기준금액과 공제액을 계산할 수 있어요.')
    out.links.push(salaryLink)
  }

  switch (key) {
    case 'usage': {
      out.summary = `올해 ${x.name}에게 합산된 신용카드·체크카드·현금영수증 등 공제 대상 결제 금액이에요. 구분마다 공제율이 다릅니다.`
      for (const b of RATED_BUCKETS) {
        if (res.usage[b] > 0) out.rows.push({ label: bucketName(b, rules), value: won(res.usage[b]) })
      }
      if (out.rows.length === 0) out.rows.push({ label: '공제 대상 결제', value: '없음', muted: true })
      out.rows.push({ label: '합계', value: won(res.totalUsage), strong: true })
      if (x.coverage) out.rows.push({ label: '반영된 거래', value: x.coverage, muted: true })
      if (x.mode === 'projected' && x.remainingMonths) {
        out.rows.push({ label: '월평균으로 채운 기간', value: `약 ${Math.round(x.remainingMonths * 10) / 10}개월`, muted: true })
      }
      out.notes.push('환불과 짝지어진 결제는 결제·환불 모두 뺐어요.')
      out.notes.push('공과금·보험료·세금 같은 공제 제외 결제와, 구분을 정하지 않은 간편결제는 들어가지 않아요.')
      out.notes.push('그래서 카드 관리의 사용금액(카드 실적)과 다를 수 있어요.')
      if (x.salary !== null && rules.cultureMaxSalary !== null && x.salary > rules.cultureMaxSalary) {
        out.notes.push(`총급여가 ${manWon(rules.cultureMaxSalary)}을 넘어 문화체육 사용분은 원래 결제수단(신용·체크)으로 옮겨 계산했어요.`)
      }
      if (rules.transitFollowsPayment) out.notes.push('대중교통 사용분은 원래 결제수단(신용·체크)으로 옮겨 계산했어요.')
      out.links.push({ label: '자동 판정이 애매한 거래 확인', view: 'review' }, { label: '결제수단 공제 구분 정하기', view: 'rules' })
      break
    }

    case 'deduction': {
      out.summary = '공제 기준금액을 넘게 쓴 금액에 구분별 공제율을 곱한 뒤, 기본한도와 추가한도로 자른 금액이에요. 이만큼 과세 대상 소득이 줄어듭니다.'
      out.formula = '공제액 = min(공제 가능액, 기본한도) + min(기본한도를 넘은 공제 가능액, 추가한도, 추가 대상 공제액)'
      if (noSalary) { needSalary(); break }
      out.rows.push(
        { label: '사용액 × 공제율 합계', value: won(res.gross) },
        { label: '공제 기준금액만큼 빠지는 공제', value: `− ${won(res.thresholdDeduction)}` },
        { label: '공제 가능액', value: won(res.eligible) },
        { label: `기본공제 (한도 ${manWon(res.baseLimit)})`, value: won(res.base) },
        { label: `추가공제 (한도 ${manWon(res.extraLimit)})`, value: won(res.extra) },
        { label: x.mode === 'projected' ? '연말 예상 공제액' : '예상 공제액', value: won(res.deduction), strong: true }
      )
      out.notes.push('거래 데이터로 계산한 추정치예요. 카드사·국세청 자료(현금영수증·해외 사용 등)와 차이가 있을 수 있어요.')
      break
    }

    case 'saving': {
      out.summary = '공제액만큼 과세 대상 소득이 줄어 덜 내게 되는 세금이에요. 공제액에 내 세율을 곱해 어림합니다.'
      out.formula = '절세액 = 공제액 × 세율(지방소득세 포함)'
      if (noSalary) { needSalary(); break }
      out.rows.push(
        { label: '공제액', value: won(res.deduction) },
        { label: '세율 (지방소득세 포함)', value: `${x.marginalRatePct}%` },
        { label: '예상 절세액', value: won(x.saving), strong: true }
      )
      out.notes.push('세율이 한 구간이라고 가정해요. 과세표준이 세율 구간 경계에 걸치면 실제 효과는 조금 달라져요.')
      out.notes.push('다른 공제·세액공제로 낼 세금이 이미 적다면 실제로 줄어드는 세금은 이보다 적을 수 있어요.')
      out.links.push({ label: '가족 페이지에서 세율 바꾸기', to: '/family#tax' })
      break
    }

    case 'threshold': {
      out.summary = `총급여의 ${pct(rules.thresholdPct)}까지 쓴 금액은 공제되지 않아요. 이 금액을 넘게 쓴 부분부터 공제가 시작됩니다.`
      out.formula = `공제 기준금액 = 총급여 × ${pct(rules.thresholdPct)}`
      if (noSalary) { needSalary(); break }
      out.rows.push(
        { label: '총급여', value: won(x.salary ?? 0) },
        { label: `공제 기준금액 (× ${pct(rules.thresholdPct)})`, value: won(res.threshold), strong: true },
        { label: '공제 대상 사용액', value: won(res.totalUsage) },
        res.remainingToThreshold > 0
          ? { label: '공제 기준금액까지 남은 금액', value: won(res.remainingToThreshold), strong: true }
          : { label: '공제 기준금액을 넘은 금액', value: won(res.totalUsage - res.threshold), strong: true }
      )
      for (const b of RATED_BUCKETS) {
        if (res.filled[b] > 0) out.rows.push({ label: `공제 기준금액에 쓰인 ${BUCKET_LABEL[b]}`, value: won(res.filled[b]), muted: true })
      }
      out.notes.push('공제 기준금액은 공제율이 낮은 신용카드 사용분부터 채운 것으로 계산해요(근로자에게 가장 유리한 법정 방식). 그래서 공제 기준금액을 넘기 전에는 어떤 결제수단을 써도 공제에 차이가 없어요.')
      break
    }

    case 'baseLimit': {
      out.summary = '신용·체크·현금영수증 등 일반 사용분으로 받을 수 있는 공제의 최대 금액이에요. 총급여 구간과 자녀 수에 따라 정해집니다.'
      out.formula = '기본공제 = min(공제 가능액, 기본한도)'
      const at = tierIndex(rules.baseLimit, x.salary)
      rules.baseLimit.forEach((t, i) => {
        const bonus = t.perChild ? ` (+자녀 1명당 ${manWon(t.perChild)}, 최대 ${manWon(t.maxChildBonus ?? 0)})` : ''
        out.rows.push({ label: salaryRange(rules.baseLimit, i), value: `${manWon(t.limit)}${bonus}`, active: i === at, muted: i !== at })
      })
      if (noSalary) { needSalary(); break }
      const tier = rules.baseLimit[at]
      if (tier?.perChild && x.childCount > 0) {
        out.rows.push({ label: `자녀 가산 (${x.childCount}명)`, value: `+ ${won(res.baseLimit - tier.limit)}` })
      }
      out.rows.push(
        { label: `${x.name}의 기본한도`, value: won(res.baseLimit), strong: true },
        { label: '지금 기본공제', value: won(res.base) },
        { label: res.base >= res.baseLimit ? '기본한도 도달' : '남은 여유', value: res.base >= res.baseLimit ? '—' : won(res.baseLimit - res.base) }
      )
      if (tier?.perChild) {
        out.notes.push(x.childCountIsDefault
          ? '자녀 수는 가족 페이지에서 공제 받는 사람이 이 근로자로 된 자녀 수로 셌어요. 다르면 가족 페이지에서 바꿀 수 있어요.'
          : '자녀 수는 가족 페이지에서 직접 정한 값이에요.')
        out.links.push({ label: '가족 페이지에서 자녀 수 확인', to: '/family#tax' })
      }
      break
    }

    case 'extraLimit': {
      const buckets = extraNames(res, rules)
      out.summary = `기본한도를 다 채운 뒤에도 ${buckets} 사용분은 추가한도까지 더 공제받을 수 있어요.`
      out.formula = '추가공제 = min(기본한도를 넘은 공제 가능액, 추가한도, 추가 대상 사용액 × 공제율)'
      const at = tierIndex(rules.extraLimit, x.salary)
      rules.extraLimit.forEach((t, i) => {
        out.rows.push({
          label: salaryRange(rules.extraLimit, i),
          value: `${manWon(t.limit)} (${t.buckets.map((b) => BUCKET_LABEL[b]).join('·')})`,
          active: i === at,
          muted: i !== at
        })
      })
      if (noSalary) { needSalary(); break }
      out.rows.push(
        { label: '기본한도를 넘은 공제 가능액', value: won(Math.max(0, res.eligible - res.base)) },
        { label: '추가한도', value: won(res.extraLimit) },
        { label: `추가 대상 공제액 (${buckets})`, value: won(res.extraCap) },
        { label: '추가공제 (세 값 중 가장 작은 값)', value: won(res.extra), strong: true }
      )
      if (res.base < res.baseLimit) out.notes.push('아직 기본한도를 다 채우지 않아 추가공제는 없어요. 기본한도를 넘는 부분부터 추가공제가 붙어요.')
      if (rules.transitFollowsPayment) out.notes.push('대중교통은 결제수단 공제율로 계산해서 추가한도 대상이 아니에요.')
      if (x.salary !== null && rules.cultureMaxSalary !== null && x.salary > rules.cultureMaxSalary) {
        out.notes.push(`총급여가 ${manWon(rules.cultureMaxSalary)}을 넘어 문화체육은 추가한도 대상이 아니에요.`)
      }
      out.links.push({ label: '기준표 보기', view: 'rules' })
      break
    }

    case 'maxDeduction': {
      out.summary = '받을 수 있는 공제의 최대 금액이에요. 일반 사용분(신용·체크 등)으로는 기본한도까지, 그 위는 추가한도 대상 구분 사용분으로만 채워져요.'
      out.formula = '최대 공제액 = 기본한도 + 추가한도'
      if (noSalary) { needSalary(); break }
      const buckets = res.extraBuckets.map((b) => BUCKET_LABEL[b]).join('·')
      out.rows.push(
        { label: '기본한도', value: won(res.baseLimit) },
        { label: `추가한도${buckets ? ` (${buckets})` : ''}`, value: won(res.extraLimit) },
        { label: '최대 공제액', value: won(res.baseLimit + res.extraLimit), strong: true },
        { label: x.mode === 'projected' ? '연말 예상 공제액' : '지금 공제액', value: won(res.deduction) }
      )
      break
    }

    case 'reachUsage': {
      out.summary = '지금 결제 구성(신용·체크 등의 비율) 그대로 쓸 때 기본한도를 다 채우는 사용액이에요. 이보다 더 쓴 일반 사용분은 공제가 늘지 않아요.'
      out.formula = `신용카드만 쓰면 = 공제 기준금액 + 기본한도 ÷ ${pct(rules.rates.credit)}`
      if (noSalary || !x.headroom) { needSalary(); break }
      const hr = x.headroom
      out.rows.push(
        { label: '공제 기준금액', value: won(hr.threshold) },
        { label: '기본한도', value: won(hr.baseLimit) },
        { label: '한도 도달 사용액', value: won(hr.reachUsage), strong: true },
        { label: '공제 대상 사용액', value: won(hr.totalUsage) },
        hr.totalUsage < hr.reachUsage
          ? { label: '한도까지 더 쓸 수 있는 금액', value: won(hr.reachUsage - hr.totalUsage) }
          : { label: '한도를 넘은 금액', value: won(hr.totalUsage - hr.reachUsage) }
      )
      if (hr.totalUsage < hr.threshold) out.notes.push('아직 공제 기준금액 전이라 결제 구성을 알기 어려워 신용카드만 쓴다고 보고 계산했어요.')
      out.notes.push(`체크카드(${pct(rules.rates.debit)}) 비중이 높을수록 공제율이 높아 더 적은 지출로 한도에 닿아요.`)
      out.notes.push(`추가한도 대상(${extraNames(res, rules)})은 기본한도를 넘어도 추가한도까지 공제돼요.`)
      break
    }

    case 'excess': {
      out.summary = '기본한도를 다 채운 뒤 쓴 일반 사용액이에요. 이 금액은 더 써도 공제가 늘지 않아요.'
      out.formula = `초과분 = 공제 대상 사용액 − 한도 도달 사용액 (추가한도가 남은 동안 ${extraNames(res, rules)}은 제외)`
      if (noSalary || !x.headroom) { needSalary(); break }
      const hr = x.headroom
      out.rows.push(
        { label: '공제 대상 사용액', value: won(hr.totalUsage) },
        { label: '한도 도달 사용액', value: won(hr.reachUsage) },
        { label: '초과분', value: won(hr.excess), strong: true }
      )
      if (hr.wastedEligible > 0) out.rows.push({ label: '한도에 잘린 공제 가능액 (참고)', value: won(hr.wastedEligible), muted: true })
      if (hr.excess > 0) {
        out.notes.push('남은 기간 지출을 공제 기준금액을 넘길 수 있는 다른 근로자 본인 명의 카드로 결제하면 가족 전체 절세액이 늘 수 있어요.')
        out.notes.push('맞벌이 배우자는 서로의 사용액을 합산할 수 없어요 — 옮기려면 그 사람 명의 카드로 결제해야 해요.')
        if (x.hasOtherEarner) out.links.push({ label: '맞벌이 비교에서 계산해 보기', view: 'dual' })
      } else {
        out.notes.push('아직 초과분이 없어요. 한도 도달 사용액까지는 쓴 만큼 공제가 늘어요.')
      }
      break
    }
  }

  if (x.fallbackFrom) out.notes.push(`${rules.year}년 기준표가 아직 없어 ${x.fallbackFrom}년 값으로 계산했어요.`)
  return out
}
