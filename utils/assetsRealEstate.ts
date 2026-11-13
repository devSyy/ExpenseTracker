// 자산 현황 '부동산' 항목 ↔ 주택 메뉴 연동 — 순수 함수. 설계: docs/주택자산_주택담보대출_기능설계.md §0, §8-4-3
//
// 주택이 1채 이상 등록되면 부동산 = 주택 시세 합계 + 기타 부동산(토지·상가 등, 직접 입력)으로 계산한다.
// 예전에 직접 입력한 부동산 금액은 지우지 않고 두되 합계에는 쓰지 않는다(순자산 이중 반영 방지).
// 주택을 모두 지우면 다시 직접 입력한 금액으로 돌아간다.

export const REAL_ESTATE_KEY = 'realEstate'
/** 주택 외 부동산 금액을 담는 항목 키(자산 entries 안) */
export const REAL_ESTATE_OTHER_KEY = 'realEstateOther'

export interface RealEstateView {
  /** 주택 메뉴에서 관리 중이면 true */
  managed: boolean
  amount: number
  housePrice: number
  houseCount: number
  other: number
  otherNote: string
  /** 관리 중이라 합계에서 빠진 예전 직접 입력 금액 */
  ignoredManual: number
}

type Entries = Record<string, { amount: number; note: string } | undefined>

export function realEstateView(entries: Entries, housing: { count: number; price: number }): RealEstateView {
  const manual = entries[REAL_ESTATE_KEY]?.amount ?? 0
  const other = entries[REAL_ESTATE_OTHER_KEY]?.amount ?? 0
  const managed = housing.count > 0
  return {
    managed,
    amount: managed ? housing.price + other : manual,
    housePrice: managed ? housing.price : 0,
    houseCount: housing.count,
    other,
    otherNote: entries[REAL_ESTATE_OTHER_KEY]?.note ?? '',
    ignoredManual: managed ? manual : 0
  }
}

/** 편집할 때 실제로 고칠 항목 키 — 관리 중이면 부동산 대신 기타 부동산 */
export function editableAssetKey(key: string, managed: boolean): string {
  return key === REAL_ESTATE_KEY && managed ? REAL_ESTATE_OTHER_KEY : key
}
