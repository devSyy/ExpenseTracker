// 카테고리 이름 변경·삭제를 거래 밖의 저장값(정기 거래·분류 규칙·예산·필터 등)에 반영한다. 규칙은 utils/categoryRefs.ts.
import { autoRulesRepo, recurringRepo, unclassifiedCategoriesRepo } from '~/repositories/featureRepositories'
import { spendingGoalsRepo } from '~/repositories/spendingGoalsRepository'
import { savedFiltersRepo } from '~/repositories/savedFiltersRepository'
import { deductionRepo } from '~/repositories/deductionRepository'
import { remapCategoryKeys, remapCategoryList, remapFilterCategory, remapRuleCategory } from '~/utils/categoryRefs'

/** 이 카테고리로 입력·분류하는 정기 거래와 분류 규칙 수 */
function countRules(name: string): number {
  return [...recurringRepo.state.value, ...autoRulesRepo.state.value].filter((r) => r.category === name).length
}

/** ruleTo: 규칙이 쓸 카테고리 / to: 나머지 설정의 새 이름(null이면 삭제) */
function apply(from: string, ruleTo: string, to: string | null): void {
  recurringRepo.state.value = remapRuleCategory(recurringRepo.state.value, from, ruleTo)
  autoRulesRepo.state.value = remapRuleCategory(autoRulesRepo.state.value, from, ruleTo)
  savedFiltersRepo.state.value = remapFilterCategory(savedFiltersRepo.state.value, from, to)
  unclassifiedCategoriesRepo.state.value = remapCategoryList(unclassifiedCategoriesRepo.state.value, from, to)

  const map = remapCategoryKeys(deductionRepo.state.value.categoryMap, from, to)
  if (map !== deductionRepo.state.value.categoryMap) deductionRepo.state.value = { ...deductionRepo.state.value, categoryMap: map }

  const budgets = spendingGoalsRepo.state.value.categories
  const nextBudgets = budgets && remapCategoryKeys(budgets, from, to)
  if (nextBudgets !== budgets) {
    spendingGoalsRepo.state.value = { ...spendingGoalsRepo.state.value, categories: nextBudgets }
    spendingGoalsRepo.save() // 자동 저장이 꺼진 저장소
  }
}

export function useCategoryRefs() {
  return {
    countRules,
    renameRefs: (from: string, to: string) => apply(from, to, to),
    /** 규칙은 폴백 카테고리로 옮기고, 예산·필터 조건은 지운다 */
    removeRefs: (name: string, fallback: string) => apply(name, fallback, null)
  }
}
