// 신규 기능용 리포지토리 모음 — 정기 거래, 자동 분류 규칙, 순자산 스냅샷, 저축 목표, 거래 태그, 리포트 메모.
// 모두 자동 저장(autoPersist) 방식이다. 키는 utils/storage.ts의 APP_STORAGE_KEYS에도 등록되어 있어 백업에 포함된다.
import { createRepository } from './createRepository'
import type { RecurringRule } from '~/utils/recurring'
import type { AutoRule } from '~/utils/autoRules'
import { buildDefaultRules } from '~/utils/defaultAutoRules'
import type { NetSnapshot } from '~/utils/netWorth'
import type { SavingsGoal } from '~/utils/goalPlan'

const isArr = <T>(check: (x: any) => boolean) => (x: unknown): x is T[] => Array.isArray(x) && x.every(check)
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)

export const recurringRepo = createRepository<RecurringRule[]>({
  key: 'recurring:rules:v1',
  default: () => [],
  validator: isArr<RecurringRule>((r) => r && typeof r.id === 'string' && typeof r.title === 'string' && typeof r.amount === 'number' && typeof r.cycle === 'string')
})

export const autoRulesRepo = createRepository<AutoRule[]>({
  key: 'rules:auto:v1',
  // 규칙을 한 번도 저장하지 않은 사용자는 기본 규칙으로 시작한다(저장된 적 있으면 그대로 — 기본 규칙은 규칙 페이지에서 다시 추가)
  default: () => buildDefaultRules(),
  validator: isArr<AutoRule>((r) => r && typeof r.id === 'string' && typeof r.keyword === 'string' && typeof r.category === 'string')
})

/** 분류 규칙이 '미분류'로 보는 카테고리 이름들 — 규칙은 이 카테고리 거래만 바꾼다(덮어쓰기 제외). 비어 있으면 ['기타'] */
export const unclassifiedCategoriesRepo = createRepository<string[]>({
  key: 'rules:unclassified:v1',
  default: () => ['기타'],
  validator: isArr<string>((s) => typeof s === 'string')
})

export const netWorthRepo =createRepository<NetSnapshot[]>({
  key: 'networth:snapshots:v1',
  default: () => [],
  validator: isArr<NetSnapshot>((r) => r && typeof r.ym === 'string' && typeof r.assets === 'number' && typeof r.loans === 'number' && typeof r.savings === 'number')
})

export const savingsGoalsRepo = createRepository<SavingsGoal[]>({
  key: 'savings:goals:v1',
  default: () => [],
  validator: isArr<SavingsGoal>((r) => r && typeof r.id === 'string' && typeof r.targetAmount === 'number' && Array.isArray(r.linkedProductIds))
})

/** 월 저축 목표 금액(원). 0이면 미설정 — 대시보드 저축 비율 그래프의 기준선으로 쓴다 */
export const monthlySavingsGoalRepo = createRepository<number>({
  key: 'savings:monthlyGoal:v1',
  default: () => 0,
  validator: (x): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0
})

/** 거래 id → 태그 목록 */
export const txTagsRepo = createRepository<Record<string, string[]>>({
  key: 'txmeta:tags:v1',
  default: () => ({}),
  validator: (x): x is Record<string, string[]> => isObj(x) && Object.values(x).every((v) => Array.isArray(v))
})

/**
 * 데이터 점검 > 이체 미분류에서 '비활성화'한 거래 id 목록.
 * 그 화면의 큐에서만 내리는 표시다 — 거래 데이터·집계·다른 점검 탭은 건드리지 않는다.
 */
export const triageDismissedRepo = createRepository<string[]>({
  key: 'datacheck:triageDismissed:v1',
  default: () => [],
  validator: isArr<string>((s) => typeof s === 'string')
})

export interface ReportMemo { memo: string; closedAt: string }
/** 'YYYY-MM' → 월 마감 메모 */
export const reportMemosRepo = createRepository<Record<string, ReportMemo>>({
  key: 'report:memos:v1',
  default: () => ({}),
  validator: (x): x is Record<string, ReportMemo> => isObj(x)
})
