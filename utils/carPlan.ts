// 차량 구매 시뮬레이터 — 순수 계산. 화면/저장소에 의존하지 않는다.
//
// 가정(화면에도 그대로 안내한다)
//  - 모든 금액은 사용자가 입력한 값이다. 가격 조회·세율 자동 갱신은 하지 않는다 (세율·감면은 법령/연도별로 바뀐다).
//  - 취득세 = 차량가(할인 반영) × 취득세율 − 감면액 (0 미만이면 0). 과세표준·부가세 처리 차이는 반영하지 않는 추정치.
//  - 할부는 원리금균등. 보유기간보다 할부가 길면 보유 종료 시 남은 원금은 매각대금으로 정산한다고 본다.
//  - TCO(총 소유비용) = 감가(차량가 − 잔존가치) + 취득세 + 부대비용 + 보유기간 내 할부이자 + 연 운행비 × 보유연수
//    → 현금 지출 합계에서 매각대금을 뺀 순지출과 같다.
// 상대 경로 + .ts 확장자: 이 모듈은 Node 단위 테스트(carData 등)가 그대로 import 해야 해서 '~' alias 를 쓰지 않는다. (Vite 도 그대로 해석)
import { annuityPayment } from './loanSim.ts'

export type FuelType = '가솔린' | '디젤' | 'LPG' | '하이브리드' | '전기'
export type PayMethod = '현금' | '할부'

export const FUEL_TYPES: FuelType[] = ['가솔린', '디젤', 'LPG', '하이브리드', '전기']

/** 후보 차량 최대 개수 */
export const MAX_CANDIDATES = 4

/** 연료별 참고 기본값 — 입력 시작점일 뿐이며 실제 연비·단가로 덮어써야 한다 */
export const FUEL_DEFAULTS: Record<FuelType, { efficiency: number; fuelPrice: number; unit: string; effUnit: string }> = {
  가솔린: { efficiency: 12, fuelPrice: 1700, unit: '원/L', effUnit: 'km/L' },
  디젤: { efficiency: 14, fuelPrice: 1550, unit: '원/L', effUnit: 'km/L' },
  LPG: { efficiency: 9, fuelPrice: 1000, unit: '원/L', effUnit: 'km/L' },
  하이브리드: { efficiency: 18, fuelPrice: 1700, unit: '원/L', effUnit: 'km/L' },
  전기: { efficiency: 5, fuelPrice: 300, unit: '원/kWh', effUnit: 'km/kWh' }
}

/** 취득세 프리셋 — 법령·연도에 따라 달라질 수 있으니 반드시 직접 확인 */
export const TAX_PRESETS: { key: string; label: string; rate: number; reduction: number }[] = [
  { key: 'normal', label: '일반 7%', rate: 7, reduction: 0 },
  { key: 'light', label: '경차 4%', rate: 4, reduction: 0 },
  { key: 'ev', label: '전기·수소 (감면)', rate: 7, reduction: 1_400_000 }
]

export interface CarCandidate {
  id: string
  name: string
  fuel: FuelType
  /** 차량가(옵션 포함) */
  price: number
  /** 프로모션·할인 */
  discount: number
  /** 취득세율(%) / 감면액(원) */
  taxRate: number
  taxReduction: number
  /** 공채할인·증지·번호판·탁송 등 부대비용 */
  fees: number
  payMethod: PayMethod
  downPayment: number
  loanRate: number
  loanMonths: number
  /** 연비 (km/L 또는 km/kWh) / 연료 단가 (원/L 또는 원/kWh) */
  efficiency: number
  fuelPrice: number
  /** 연간 보험료·자동차세·정비소모품 */
  insurance: number
  annualTax: number
  maintenance: number
  /** 보유 종료 시 잔존가치(차량가 대비 %) */
  residualPct: number
  note: string
}

export interface CarPlanState {
  /** 보유 기간(년) / 연 주행거리(km) — 모든 후보에 공통 */
  holdYears: number
  annualKm: number
  /** 기존 차량을 처분할 때 사라지는 월 비용(보험·유류·정비 등). 구매 후 월 지출 계산에서 뺀다 */
  currentCarMonthly: number
  /** 지금 모아 둔 구매 자금 / 매월 모을 수 있는 금액 — "몇 개월 후 가능" 계산용 */
  readyFunds: number
  monthlySave: number
  candidates: CarCandidate[]
}

export interface CarEval {
  vehicleCost: number
  acquisitionTax: number
  /** 구매 시점 총 지출(차량+세금+부대) */
  purchaseTotal: number
  /** 구매 시점 현금 (할부 원금 제외) */
  upfront: number
  loanPrincipal: number
  monthlyLoan: number
  interestInHold: number
  /** 보유 종료 시 남은 할부 원금 */
  balanceAtEnd: number
  fuelYear: number
  runningYear: number
  residual: number
  depreciation: number
  tco: number
  tcoPerMonth: number
  tcoPerKm: number
  /** 할부 기간 중 월 현금 부담 / 할부 종료 후 월 운행비 */
  monthlyDuringLoan: number
  monthlyRunning: number
  /** 할부 상환 개월 수 (현금이면 0) */
  loanActiveMonths: number
  /** 입력이 비어 의미 있는 비교가 아닌 경우 */
  empty: boolean
}

const nz = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0)

export function newCandidate(id: string, name: string, fuel: FuelType = '가솔린'): CarCandidate {
  const d = FUEL_DEFAULTS[fuel]
  return {
    id, name, fuel,
    price: 0, discount: 0,
    taxRate: 7, taxReduction: 0, fees: 0,
    payMethod: '할부', downPayment: 0, loanRate: 5.5, loanMonths: 60,
    efficiency: d.efficiency, fuelPrice: d.fuelPrice,
    insurance: 0, annualTax: 0, maintenance: 0,
    residualPct: 50,
    note: ''
  }
}

export function evaluate(c: CarCandidate, holdYears: number, annualKm: number): CarEval {
  const years = Math.max(1, nz(holdYears))
  const holdMonths = Math.round(years * 12)
  const vehicleCost = Math.max(0, nz(c.price) - nz(c.discount))
  const acquisitionTax = Math.max(0, Math.round(vehicleCost * nz(c.taxRate) / 100) - nz(c.taxReduction))
  const fees = nz(c.fees)
  const purchaseTotal = vehicleCost + acquisitionTax + fees

  const financed = c.payMethod === '할부'
  const loanMonths = financed ? Math.max(1, Math.floor(nz(c.loanMonths))) : 0
  const loanPrincipal = financed ? Math.max(0, vehicleCost - nz(c.downPayment)) : 0
  const monthlyLoan = loanPrincipal > 0 ? annuityPayment(loanPrincipal, nz(c.loanRate), loanMonths) : 0

  // 보유기간 내 이자 / 종료 시 잔액
  let bal = loanPrincipal
  let interestInHold = 0
  const r = nz(c.loanRate) / 100 / 12
  const steps = Math.min(loanMonths, holdMonths)
  for (let m = 0; m < steps && bal > 0; m++) {
    const interest = bal * r
    interestInHold += interest
    bal = Math.max(0, bal - (monthlyLoan - interest))
  }
  const balanceAtEnd = loanMonths > holdMonths ? bal : 0

  const fuelYear = nz(c.efficiency) > 0 ? (nz(annualKm) / nz(c.efficiency)) * nz(c.fuelPrice) : 0
  const runningYear = fuelYear + nz(c.insurance) + nz(c.annualTax) + nz(c.maintenance)

  const residual = vehicleCost * Math.min(100, nz(c.residualPct)) / 100
  const depreciation = vehicleCost - residual
  const tco = depreciation + acquisitionTax + fees + interestInHold + runningYear * years

  const loanActiveMonths = loanPrincipal > 0 ? Math.min(loanMonths, holdMonths) : 0
  return {
    vehicleCost, acquisitionTax, purchaseTotal,
    upfront: purchaseTotal - loanPrincipal,
    loanPrincipal, monthlyLoan, interestInHold, balanceAtEnd,
    fuelYear, runningYear, residual, depreciation,
    tco,
    tcoPerMonth: tco / holdMonths,
    tcoPerKm: nz(annualKm) > 0 ? tco / (nz(annualKm) * years) : 0,
    monthlyDuringLoan: monthlyLoan + runningYear / 12,
    monthlyRunning: runningYear / 12,
    loanActiveMonths,
    empty: vehicleCost <= 0
  }
}

/** 구매 후 월 지출 = 현재 평균 월 지출 − 기존 차량 월 비용 + 후보의 월 현금 부담 */
export function monthlyAfterPurchase(avgMonthlySpend: number, currentCarMonthly: number, monthlyBurden: number): number {
  return Math.max(0, avgMonthlySpend - nz(currentCarMonthly)) + monthlyBurden
}

/** 구매 시점 현금을 모으는 데 걸리는 개월 수 (월 저축 가능액이 0이면 null) */
export function monthsToSave(upfront: number, ready: number, monthlySave: number): number | null {
  const need = Math.max(0, upfront - nz(ready))
  if (need === 0) return 0
  return nz(monthlySave) > 0 ? Math.ceil(need / nz(monthlySave)) : null
}

export function isValidCarPlan(x: unknown): x is CarPlanState {
  if (!x || typeof x !== 'object') return false
  const s = x as Record<string, unknown>
  return typeof s.holdYears === 'number' && typeof s.annualKm === 'number'
    && Array.isArray(s.candidates)
    && (s.candidates as unknown[]).every((c) => !!c && typeof c === 'object' && typeof (c as any).id === 'string' && typeof (c as any).price === 'number')
}
