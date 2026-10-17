// 차량 구매 시뮬레이터 저장소 — 입력값을 바로 영속화한다(시뮬레이션 초안이라 명시 저장 UX가 필요 없다).
// 거래 스토어와 분리: 여기 값은 어떤 집계(KPI·지출 추이)에도 들어가지 않는다.
// 기본값·검증은 utils/carData.ts 가 맡는다(차량 업로드·전체 백업 복원과 같은 규칙을 쓰기 위함).
import { createRepository } from './createRepository'
import { CAR_PLAN_KEY, defaultCarPlan, normalizePlanState } from '~/utils/carData'
import type { CarPlanState } from '~/utils/carPlan'

export { CAR_PLAN_KEY, defaultCarPlan }

export const carPlanRepo = createRepository<CarPlanState>({
  key: CAR_PLAN_KEY,
  default: defaultCarPlan,
  // 손상/구버전 값은 후보·숫자 단위로 복구, 객체가 아니면 null → 기본값
  migrate: (raw) => (raw && typeof raw === 'object' && !Array.isArray(raw) ? normalizePlanState(raw) : null)
})
