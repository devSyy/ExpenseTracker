// 가족 구성원 컴포저블.
// primaryMemberId(새 항목 작성 시 자동 태깅) + activeMemberIds(화면 합산 대상) 관리.
import { createId } from '~/utils/id'
import { computed } from 'vue'
import {
  familyRepo,
  defaultFamilyState,
  ROLE_OPTIONS,
  roleEmoji,
  roleColor,
  type FamilyMember,
  type FamilyRole,
  type FamilyState
} from '~/repositories/familyRepository'
import { localOnly } from '~/utils/syncEngine'

export type { FamilyMember, FamilyRole, FamilyState }
export { ROLE_OPTIONS, roleEmoji, roleColor }

const state = familyRepo.state

const members = computed(() => state.value.members)
const familyName = computed(() => state.value.familyName)

const primaryMemberId = computed<string | null>(() => state.value.primaryMemberId)
/**
 * 화면 표시/업로드 대상이 되는 활성 멤버 ID 목록.
 * 빈 배열은 "선택된 가족 없음"을 의미하며, 이 경우 업로드가 비활성화되고 표시할 데이터도 없다.
 */
const activeMemberIds = computed<string[]>(() => state.value.activeMemberIds)
const activeMembers = computed<FamilyMember[]>(() =>
  state.value.members.filter((m) => activeMemberIds.value.includes(m.id))
)
const hasActiveMember = computed<boolean>(() => activeMemberIds.value.length > 0)
/**
 * 기준 멤버 — 소속이 비어 있는 카드·거래를 **계산상** 누구 것으로 볼지 정할 때 쓴다 (FamilyState.baseMemberId).
 * 주 멤버는 사이드바에서 이름을 누를 때마다 바뀌므로(업로드 대상), 카드 명의자·소득공제 귀속의 대체값으로 쓰면
 * 주 멤버를 고를 때마다 카드와 공제액이 다른 사람에게 옮겨 간다. 목록 순서(▲▼)에도 묶지 않는다.
 * 저장값이 사라진 구성원을 가리키면(동기화 경합 등) 목록 맨 위 구성원.
 */
const baseMemberId = computed<string | null>(() => {
  const id = state.value.baseMemberId
  if (id && state.value.members.some((m) => m.id === id)) return id
  return state.value.members[0]?.id ?? null
})
const primaryMember = computed<FamilyMember | null>(() =>
  state.value.members.find((m) => m.id === state.value.primaryMemberId) ?? state.value.members[0] ?? null
)

/**
 * 업로드/저장의 실제 대상이 되는 멤버 ID.
 * - 활성 멤버가 없으면 null (업로드 비활성화)
 * - 주 멤버가 활성이면 주 멤버
 * - 그 외에는 활성 멤버 중 첫 번째
 */
const uploadTargetMemberId = computed<string | null>(() => {
  const ids = activeMemberIds.value
  if (ids.length === 0) return null
  const primary = state.value.primaryMemberId
  if (primary && ids.includes(primary)) return primary
  return ids[0] ?? null
})
const uploadTargetMember = computed<FamilyMember | null>(() =>
  state.value.members.find((m) => m.id === uploadTargetMemberId.value) ?? null
)

/**
 * 직접 입력하는 거래의 올린 사람 — 고른 구성원이 화면에 표시 중이면 그 사람, 아니면 업로드 대상.
 * 체크 해제된 구성원에게 저장하면 "추가됨"인데 목록에서 보이지 않으므로 표시 중인 구성원만 받는다.
 */
function resolveEntryMember(picked?: string | null): string | undefined {
  if (picked && activeMemberIds.value.includes(picked)) return picked
  return uploadTargetMemberId.value ?? primaryMemberId.value ?? undefined
}

function memberName(id: string | null | undefined): string {
  if (!id) return ''
  return state.value.members.find((m) => m.id === id)?.name ?? ''
}

/** activeMemberIds.set: 멤버 ID 집합 (필터/합산 시 사용) */
const activeMemberSet = computed(() => new Set(activeMemberIds.value))

function setFamilyName(name: string) {
  const v = name.trim() || '우리 가족'
  state.value = { ...state.value, familyName: v }
}

function setPrimary(id: string) {
  if (!state.value.members.some((m) => m.id === id)) return
  // primary는 항상 활성에 포함
  const active = state.value.activeMemberIds.includes(id)
    ? state.value.activeMemberIds
    : [...state.value.activeMemberIds, id]
  state.value = { ...state.value, primaryMemberId: id, activeMemberIds: active }
}

/** 기준 멤버 변경 — 명의자 없는 카드·소속 없는 거래의 귀속이 이 사람으로 바뀐다 (가족 관리에서만) */
function setBaseMember(id: string) {
  if (!state.value.members.some((m) => m.id === id)) return
  state.value = { ...state.value, baseMemberId: id }
}

function toggleActive(id: string) {
  if (!state.value.members.some((m) => m.id === id)) return
  const active = state.value.activeMemberIds
  if (active.includes(id)) {
    // 주 멤버도 해제 가능하다. 전원 해제 시 = "선택된 가족 없음" (업로드 비활성화)
    state.value = { ...state.value, activeMemberIds: active.filter((x) => x !== id) }
  } else {
    state.value = { ...state.value, activeMemberIds: [...active, id] }
  }
}

/** 여러 명이 선택된 상태에서 업로드/저장 대상만 바꾼다 (선택 집합은 유지). */
function setUploadTarget(id: string) {
  if (!state.value.members.some((m) => m.id === id)) return
  const active = state.value.activeMemberIds.includes(id)
    ? state.value.activeMemberIds
    : [...state.value.activeMemberIds, id]
  state.value = { ...state.value, primaryMemberId: id, activeMemberIds: active }
}

function deactivateAll() {
  state.value = { ...state.value, activeMemberIds: [] }
}

function activateAll() {
  state.value = { ...state.value, activeMemberIds: state.value.members.map((m) => m.id) }
}

function activateOnly(id: string) {
  if (!state.value.members.some((m) => m.id === id)) return
  state.value = { ...state.value, primaryMemberId: id, activeMemberIds: [id] }
}

function isActive(id: string): boolean {
  return activeMemberIds.value.includes(id)
}

function addMember(input: Partial<Omit<FamilyMember, 'id'>>): FamilyMember {
  const role = (input.role as string) || '기타'
  const member: FamilyMember = {
    id: createId('m_'),
    name: (input.name?.trim()) || (role !== '기타' ? role : '새 가족'),
    role,
    color: input.color || roleColor(role),
    emoji: input.emoji || roleEmoji(role),
    note: input.note
  }
  // 새 멤버는 기본으로 활성에 포함
  state.value = {
    ...state.value,
    members: [...state.value.members, member],
    activeMemberIds: [...state.value.activeMemberIds, member.id]
  }
  return member
}

function updateMember(id: string, patch: Partial<FamilyMember>): boolean {
  const idx = state.value.members.findIndex((m) => m.id === id)
  if (idx === -1) return false
  const next = state.value.members.slice()
  next[idx] = { ...next[idx], ...patch }
  state.value = { ...state.value, members: next }
  return true
}

/** 이 구성원을 지우면 그 사람의 데이터를 이어받을 구성원 — 기준 멤버, 기준 멤버를 지우면 남은 목록의 맨 위 */
function heirOf(id: string): FamilyMember | null {
  const rest = state.value.members.filter((m) => m.id !== id)
  return rest.find((m) => m.id === baseMemberId.value) ?? rest[0] ?? null
}

function removeMember(id: string): boolean {
  if (state.value.members.length <= 1) return false
  const nextMembers = state.value.members.filter((m) => m.id !== id)
  let primary = state.value.primaryMemberId
  if (primary === id) primary = nextMembers[0]?.id ?? null
  // 기준 멤버를 지우면 지금 계산에 쓰이던 대체값(baseMemberId computed)과 같은 규칙으로 맨 위 구성원
  const base = state.value.baseMemberId && state.value.baseMemberId !== id && nextMembers.some((m) => m.id === state.value.baseMemberId)
    ? state.value.baseMemberId
    : nextMembers[0]?.id ?? null
  const nextActive = state.value.activeMemberIds.filter((x) => x !== id)
  state.value = {
    ...state.value,
    members: nextMembers,
    primaryMemberId: primary,
    baseMemberId: base,
    activeMemberIds: nextActive.length > 0 ? nextActive : (primary ? [primary] : [])
  }
  return true
}

function moveMember(id: string, direction: -1 | 1) {
  const idx = state.value.members.findIndex((m) => m.id === id)
  if (idx === -1) return
  const target = idx + direction
  if (target < 0 || target >= state.value.members.length) return
  const next = state.value.members.slice()
  ;[next[idx], next[target]] = [next[target], next[idx]]
  state.value = { ...state.value, members: next }
}

function resetToDefaultsHere() {
  state.value = defaultFamilyState()
}

/**
 * 항목의 소속 구성원. memberId가 없으면 주 멤버, 삭제된 구성원이면 기준 멤버로 본다 (카드 명의자 utils/cardOwner.ts와 같은 규칙).
 * 저장된 memberId는 바꾸지 않는다 — 삭제된 사람의 거래가 화면에서만 다른 구성원에게 합쳐진다.
 */
function resolveOwner(memberId: string | null | undefined): string | undefined {
  if (!memberId) return state.value.primaryMemberId ?? undefined
  return state.value.members.some((m) => m.id === memberId) ? memberId : baseMemberId.value ?? undefined
}

/** 항목이 화면에 표시 중인 구성원의 것인지 */
function isMemberActive(memberId: string | null | undefined): boolean {
  return activeMemberSet.value.has(resolveOwner(memberId) ?? '')
}

export function useFamily() {
  return {
    state,
    members,
    familyName,
    primaryMember,
    primaryMemberId,
    baseMemberId,
    activeMembers,
    activeMemberIds,
    activeMemberSet,
    hasActiveMember,
    uploadTargetMemberId,
    uploadTargetMember,
    resolveEntryMember,
    memberName,
    isActive,
    isMemberActive,
    resolveOwner,
    heirOf,
    setFamilyName,
    setPrimary,
    setBaseMember,
    setUploadTarget,
    toggleActive,
    activateAll,
    activateOnly,
    deactivateAll,
    addMember,
    updateMember,
    removeMember,
    moveMember,
    resetToDefaults,
    ROLE_OPTIONS,
    roleEmoji,
    roleColor
  }
}

// 초기화는 이 기기에만 적용한다. 다른 기기 반영은 설정 > 기기 동기화의 '동기화 저장'으로 (utils/syncEngine.ts localOnly)
function resetToDefaults(...args: Parameters<typeof resetToDefaultsHere>): ReturnType<typeof resetToDefaultsHere> {
  return localOnly(() => resetToDefaultsHere(...args))
}
