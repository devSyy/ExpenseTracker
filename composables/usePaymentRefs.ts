// 결제수단 이름 변경·삭제를 거래 밖의 저장값(분류 규칙·저장한 필터·소득공제 구분·카드 연결)에 반영한다. 규칙은 utils/paymentRefs.ts.
import { autoRulesRepo } from '~/repositories/featureRepositories'
import { savedFiltersRepo } from '~/repositories/savedFiltersRepository'
import { deductionRepo } from '~/repositories/deductionRepository'
import { cardsRepo } from '~/repositories/cardsRepository'
import { remapNameKeys } from '~/utils/categoryRefs'
import { remapFilterPayment, remapRulePayment, renameCardLinks } from '~/utils/paymentRefs'

function renamePaymentRefs(from: string, to: string): void {
  if (from === to) return
  autoRulesRepo.state.value = remapRulePayment(autoRulesRepo.state.value, from, to)
  savedFiltersRepo.state.value = remapFilterPayment(savedFiltersRepo.state.value, from, to)

  const map = remapNameKeys(deductionRepo.state.value.paymentMap, from, to)
  if (map !== deductionRepo.state.value.paymentMap) deductionRepo.state.value = { ...deductionRepo.state.value, paymentMap: map }

  const cards = renameCardLinks(cardsRepo.state.value.cards, from, to)
  if (cards !== cardsRepo.state.value.cards) cardsRepo.state.value = { ...cardsRepo.state.value, cards }
}

/** 삭제: 없는 결제수단을 배정하거나 거르지 않게만 한다. 카드 연결은 남겨 카드 화면의 '사라진 결제수단' 안내로 사용자가 정리한다 */
function removePaymentRefs(name: string): void {
  autoRulesRepo.state.value = remapRulePayment(autoRulesRepo.state.value, name, null)
  savedFiltersRepo.state.value = remapFilterPayment(savedFiltersRepo.state.value, name, null)
}

export function usePaymentRefs() {
  return { renamePaymentRefs, removePaymentRefs }
}
