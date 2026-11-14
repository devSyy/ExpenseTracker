// 카드 소득공제 메타 — 거래별 수동 구분, 카테고리·결제수단 매핑, 가맹점 규칙, 기준표 수정, 확인한 거래.
// 거래 레코드는 건드리지 않는다(거래 id로 따로 저장). 설계: docs/카드_가족구분_소득공제_기능설계.md §7
import { createRepository } from './createRepository'
import type { DeductionBucket, DeductionRules } from '~/utils/deductionRules'

export interface DeductionState {
  /** 거래 id → 직접 지정한 구분 */
  overrides: Record<string, DeductionBucket>
  /** 카테고리 이름 → 구분 기본값 수정 ('default' = 내장 매핑) */
  categoryMap: Record<string, DeductionBucket | 'default'>
  /** 결제수단 이름 → 구분 (간편결제·페이 등 구분이 '기타'인 결제수단용) */
  paymentMap: Record<string, DeductionBucket | 'default'>
  /** 가맹점 규칙: merchantKey(거래 내용) → 구분 (설계 §4-5, P2) */
  merchantMap: Record<string, DeductionBucket>
  /** 연도 → 기준표 수정 칸 */
  rulesOverride: Record<string, Partial<DeductionRules>>
  /** '확인함'으로 처리한 거래 id (확인 필요 목록에서 숨김) */
  dismissedReview: string[]
}

export const DEDUCTION_KEY = 'deduction:state:v1'

export function defaultDeductionState(): DeductionState {
  return { overrides: {}, categoryMap: {}, paymentMap: {}, merchantMap: {}, rulesOverride: {}, dismissedReview: [] }
}

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)

export const deductionRepo = createRepository<DeductionState>({
  key: DEDUCTION_KEY,
  default: defaultDeductionState,
  migrate: (raw) => {
    if (!isObj(raw)) return null
    return {
      overrides: isObj(raw.overrides) ? (raw.overrides as DeductionState['overrides']) : {},
      categoryMap: isObj(raw.categoryMap) ? (raw.categoryMap as DeductionState['categoryMap']) : {},
      paymentMap: isObj(raw.paymentMap) ? (raw.paymentMap as DeductionState['paymentMap']) : {},
      merchantMap: isObj(raw.merchantMap) ? (raw.merchantMap as DeductionState['merchantMap']) : {},
      rulesOverride: isObj(raw.rulesOverride) ? (raw.rulesOverride as DeductionState['rulesOverride']) : {},
      dismissedReview: Array.isArray(raw.dismissedReview) ? raw.dismissedReview.filter((s): s is string => typeof s === 'string') : []
    }
  }
})
