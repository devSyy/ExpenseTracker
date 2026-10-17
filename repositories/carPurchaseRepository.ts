// 차량 구매 비용 비교 + 혜택 체크리스트 저장소. 입력 즉시 영속화(시뮬레이션 초안).
// 거래 스토어와 분리 — 어떤 집계(KPI·지출 추이)에도 들어가지 않는다.
// 기본값·검증·구버전 복구는 utils/carData.ts 가 맡는다(차량 업로드·전체 백업 복원과 같은 규칙을 쓰기 위함).
import { createRepository } from './createRepository'
import { CAR_PURCHASE_KEY, defaultCarPurchase, normalizeInput, normalizePurchaseState, type CarPurchaseState } from '~/utils/carData'

export { CAR_PURCHASE_KEY, defaultCarPurchase, normalizeInput }
export type { CarPurchaseState, PromoSetting } from '~/utils/carData'

export const carPurchaseRepo = createRepository<CarPurchaseState>({
  key: CAR_PURCHASE_KEY,
  default: defaultCarPurchase,
  // 필드가 늘어난 구버전/부분 저장값을 기본값 위에 얹어 복구한다. 객체가 아니면 null → 기본값.
  migrate: (raw) => (raw && typeof raw === 'object' && !Array.isArray(raw) ? normalizePurchaseState(raw) : null)
})
