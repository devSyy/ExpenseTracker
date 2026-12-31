// 예시 대출 판정 — 처음 실행 시 들어가는 기본 대출(repositories/loansRepository.ts defaultLoanState)이
// 손대지 않은 채 남아 있는지. 실제로 갚는 돈이 아니므로 캘린더·다음 달 전망·정기 거래 제안·DSR에서 뺀다.
import type { Loan } from '~/composables/useLoans'

/** 기본 대출 그대로인지 — 기본값의 모든 항목이 같고 상환일·주택을 지정하지 않았을 때만. 하나라도 고쳤으면 실제 대출로 본다 */
export function isSampleLoan(loan: Loan, defaults: readonly Loan[]): boolean {
  if (loan.payDay || loan.houseId) return false
  const d = defaults.find((x) => x.id === loan.id)
  return !!d && (Object.keys(d) as (keyof Loan)[]).every((k) => d[k] === loan[k])
}
