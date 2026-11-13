// 데이터 점검 > 이체 미분류의 '비활성화' 목록.
// 분류하지 않아도 되는 거래를 그 화면의 큐에서만 내려 둔다 — 거래 데이터(카테고리·집계)는 바꾸지 않는다.
// 저장은 거래와 별도 키(datacheck:triageDismissed:v1)라 백업·동기화에 포함되지만 거래 레코드는 그대로다.
import { computed } from 'vue'
import { triageDismissedRepo } from '~/repositories/featureRepositories'

const list = triageDismissedRepo.state
const ids = computed(() => new Set(list.value))

/** 비활성화(on=true) 또는 다시 활성화(on=false). 실제로 바뀐 건수를 돌려준다 */
function setDismissed(target: readonly string[], on: boolean): number {
  const cur = new Set(list.value)
  let n = 0
  for (const id of target) {
    if (on ? cur.has(id) : !cur.has(id)) continue
    if (on) cur.add(id); else cur.delete(id)
    n++
  }
  if (n > 0) list.value = [...cur]
  return n
}

// 삭제된 거래를 가리키는 id는 남아 있어도 화면에서 무시된다 (거래가 없으면 묶음에 들어갈 일이 없다).
// 거래를 불러오기 전에 정리하면 목록이 통째로 지워질 수 있어 자동 정리는 하지 않는다.

export function useTriageDismissed() {
  return { ids, setDismissed }
}
