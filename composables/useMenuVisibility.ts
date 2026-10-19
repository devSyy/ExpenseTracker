// 좌측 메뉴 노출 여부 컴포저블. 사이드바와 설정 > 메뉴 관리가 같은 상태를 본다.
import { computed } from 'vue'
import { menuVisibilityRepo } from '~/repositories/menuVisibilityRepository'
import { MENU_DEFS, MENU_GROUPS } from '~/utils/menus'

const state = menuVisibilityRepo.state
const hiddenSet = computed(() => new Set(state.value.hidden))

export function useMenuVisibility() {
  /** 메뉴 노출 여부. 목록에 없는 key(준비 중 메뉴 등)는 노출 */
  const isVisible = (key: string): boolean => !hiddenSet.value.has(key)

  /** 그룹 헤더는 하위 메뉴가 하나라도 보일 때만 노출 */
  const isGroupVisible = (group: string): boolean =>
    MENU_DEFS.some((m) => m.group === group && isVisible(m.key))

  function setVisible(key: string, visible: boolean) {
    const def = MENU_DEFS.find((m) => m.key === key)
    if (!def || def.locked) return
    const next = new Set(state.value.hidden)
    if (visible) next.delete(key); else next.add(key)
    state.value = { hidden: [...next] }
  }

  function setAll(visible: boolean) {
    state.value = { hidden: visible ? [] : MENU_DEFS.filter((m) => !m.locked).map((m) => m.key) }
  }

  const hiddenCount = computed(() => state.value.hidden.length)

  return { isVisible, isGroupVisible, setVisible, setAll, hiddenCount, defs: MENU_DEFS, groups: MENU_GROUPS }
}
