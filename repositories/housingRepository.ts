// 주택 자산 리포지토리 — 주택·시세 이력·보유비용·대출 조건 변경 이력·실제 납부·거래 분할.
// 대출 본체는 loans:state:v1에 있다(Loan.houseId로 연결). 기본값·검증은 utils/housingData.ts가 맡는다.
import { createRepository } from './createRepository'
import { HOUSING_KEY, defaultHousingState, normalizeHousingState, type HousingState } from '~/utils/housingData'

export { HOUSING_KEY, defaultHousingState }
export type { HousingState } from '~/utils/housingData'

export const housingRepo = createRepository<HousingState>({
  key: HOUSING_KEY,
  default: defaultHousingState,
  // 항목 단위로 검증해 손상된 항목만 버린다. 객체가 아니면 null → 기본값.
  migrate: normalizeHousingState
})
