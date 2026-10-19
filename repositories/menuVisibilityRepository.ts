// 좌측 메뉴 노출 설정 리포지토리 (숨길 메뉴 key 목록).
//
// '보이는 목록'이 아니라 '숨긴 목록'을 저장한다 — 나중에 메뉴가 추가돼도 기본이 노출이라
// 저장된 설정 때문에 새 메뉴가 사라지는 일이 없다. 기기별 보기 설정이라 동기화하지 않는다
// (txTableView와 같은 취급). 편집 즉시 저장(autoPersist)이며 거래 데이터의 명시 저장과 무관하다.
import { createRepository } from './createRepository'
import { MENU_DEFS } from '~/utils/menus'

const KEY = 'expense:menuVisibility:v1'

export interface MenuVisibility {
  /** 사이드바에서 숨길 메뉴 key (MENU_DEFS.key) */
  hidden: string[]
}

function defaultMenuVisibility(): MenuVisibility {
  return { hidden: [] }
}

export const menuVisibilityRepo = createRepository<MenuVisibility>({
  key: KEY,
  default: defaultMenuVisibility,
  migrate: (raw) => {
    if (!raw || typeof raw !== 'object') return null
    const r = raw as Partial<MenuVisibility>
    if (!Array.isArray(r.hidden)) return defaultMenuVisibility()
    // 모르는 key·숨길 수 없는 메뉴는 걸러낸다 (수동 편집/구버전 방어)
    const hideable = new Set(MENU_DEFS.filter((m) => !m.locked).map((m) => m.key))
    return { hidden: [...new Set(r.hidden.filter((k): k is string => typeof k === 'string' && hideable.has(k)))] }
  }
})

export { defaultMenuVisibility, KEY as MENU_VISIBILITY_KEY }
