// 거래내역 저장 필터 — 편집 즉시 저장된다. 이 기기에만 둔다(동기화 대상 아님: syncSchema 'local', 백업에는 포함).
import { createRepository } from './createRepository'
import { normalizeSavedFilters, type SavedFilter } from '~/utils/savedFilters'

export const savedFiltersRepo = createRepository<SavedFilter[]>({
  key: 'expense:savedFilters:v1',
  default: () => [],
  migrate: normalizeSavedFilters
})
