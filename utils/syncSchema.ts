// 저장 키별 동기화 단위 정의.
//
// 동기화는 Storage 계층(utils/storage.ts)에서 일어난다. 도메인 코드는 손대지 않고,
// 저장소에 쓰인 값을 키별 규칙에 따라 레코드로 쪼갠다.
//   collection : 배열의 항목 하나 = 레코드 하나 (idField로 식별). 거래·카테고리·결제수단 등
//   doc        : 키 전체 = 레코드 하나. 객체 하나로 저장되는 상태(자산, 대출 등)
//   local      : 동기화하지 않음 (기기별 보기 설정 등)
// 모든 앱 키를 여기에 명시한다(tests/syncSchema.test.ts가 확인). 예전에는 등록하지 않은 키를 현재 값 모양으로
// 판정했는데, 값이 없는 기기에서는 배열 키가 doc으로 보여 받은 레코드 하나가 키 전체를 덮어썼다(S-1).
import { APP_STORAGE_KEYS } from './storage'

export type SyncMode = 'collection' | 'doc' | 'local'

export interface KeyConfig {
  key: string
  mode: SyncMode
  /** collection 항목 식별 필드 */
  idField?: string
  /** 배열이 객체 안의 필드에 있을 때 그 필드명 (예: 거래는 { transactions: [...] }) */
  path?: string
  /** collection에서 동기화 대상 항목만 고른다. 대상이 아닌 항목은 로컬에 그대로 남는다. */
  include?: (item: Record<string, unknown>) => boolean
  /** 값이 없을 때 path 컨테이너를 새로 만드는 방법 */
  emptyContainer?: () => Record<string, unknown>
  /** 정규화가 항목끼리 독립적이라 바뀐 항목만 따로 정규화해도 결과가 같다 (큰 목록의 변경 감지 비용을 줄인다) */
  itemwise?: boolean
}

const EXPLICIT: Record<string, Omit<KeyConfig, 'key'>> = {
  // 대시보드 거래 — 수입/지출 관리에서 미러링된 행(ieSourceId)은 수신 측에서 재생성되므로 제외
  'expense:transactions:v1': {
    mode: 'collection',
    idField: 'id',
    path: 'transactions',
    itemwise: true,
    include: (t) => !(typeof t.ieSourceId === 'string' && t.ieSourceId !== ''),
    emptyContainer: () => ({ v: 1, savedAt: new Date().toISOString(), fileName: '', transactions: [] })
  },
  'transactions:income-expense:v1': { mode: 'collection', idField: 'id' },
  // 카테고리·결제수단은 이름이 식별자다 (이름 변경 = 삭제 + 추가)
  'expense:categories:v1': { mode: 'collection', idField: 'name' },
  'expense:payments:v1': { mode: 'collection', idField: 'name' },
  'anniversaries:state:v1': { mode: 'collection', idField: 'id' },
  'contracts:state:v1': { mode: 'collection', idField: 'id' },
  'prepaid:assets:v1': { mode: 'collection', idField: 'id' },
  'savings:products:v1': { mode: 'collection', idField: 'id' },
  'savings:history:v1': { mode: 'collection', idField: 'id' },
  'recurring:rules:v1': { mode: 'collection', idField: 'id' },
  'rules:auto:v1': { mode: 'collection', idField: 'id' },
  'savings:goals:v1': { mode: 'collection', idField: 'id' },
  // 객체 하나(또는 id 없는 배열·숫자)로 저장되는 상태 — 키 전체가 레코드 하나
  'expense:txMeta:v1': { mode: 'doc' },
  'expense:spendingGoals:v1': { mode: 'doc' },
  'assets:state:v1': { mode: 'doc' },
  'loans:state:v1': { mode: 'doc' },
  'housing:state:v1': { mode: 'doc' },
  'carplan:state:v1': { mode: 'doc' },
  'carpurchase:state:v1': { mode: 'doc' },
  'savings:info:v1': { mode: 'doc' },
  'cards:state:v1': { mode: 'doc' },
  'family:state:v1': { mode: 'doc' },
  'networth:snapshots:v1': { mode: 'doc' },
  'savings:monthlyGoal:v1': { mode: 'doc' },
  'txmeta:tags:v1': { mode: 'doc' },
  'rules:unclassified:v1': { mode: 'doc' },
  'report:memos:v1': { mode: 'doc' },
  'datacheck:triageDismissed:v1': { mode: 'doc' },
  'deduction:state:v1': { mode: 'doc' },
  // 기기별 보기 설정 — 동기화하지 않음
  'expense:txTableView:v1': { mode: 'local' },
  'expense:savedFilters:v1': { mode: 'local' },
  'expense:menuVisibility:v1': { mode: 'local' }
}

export function isSyncedKey(key: string): boolean {
  return (APP_STORAGE_KEYS as readonly string[]).includes(key) && EXPLICIT[key]?.mode !== 'local'
}

export function syncedKeys(): string[] {
  return (APP_STORAGE_KEYS as readonly string[]).filter(isSyncedKey)
}

/** 동기화 단위가 명시된 키인지 (테스트용) */
export function isRegisteredKey(key: string): boolean {
  return key in EXPLICIT
}

/** 키의 동기화 단위. 값 모양과 무관하게 항상 같은 결과를 돌려준다(등록되지 않은 키는 doc). */
export function configFor(key: string): KeyConfig {
  return { key, ...(EXPLICIT[key] ?? { mode: 'doc' }) }
}

/** 동기화 대상 항목. doc 모드는 id = null 한 건. */
export interface Item {
  id: string | null
  data: unknown
}

function arrayOf(cfg: KeyConfig, value: unknown): unknown[] {
  if (value == null) return []
  if (Array.isArray(value)) return value
  if (cfg.path && typeof value === 'object') {
    const arr = (value as Record<string, unknown>)[cfg.path]
    return Array.isArray(arr) ? arr : []
  }
  return []
}

function itemId(cfg: KeyConfig, item: unknown): string | null {
  if (!item || typeof item !== 'object') return null
  const v = (item as Record<string, unknown>)[cfg.idField ?? 'id']
  return typeof v === 'string' && v !== '' ? v : null
}

/** 저장소 값 → 동기화 항목 목록 (식별자가 없는 항목·include에서 빠진 항목은 제외) */
export function extract(cfg: KeyConfig, value: unknown): Map<string | null, unknown> {
  const out = new Map<string | null, unknown>()
  if (cfg.mode === 'doc') {
    if (value != null) out.set(null, value)
    return out
  }
  for (const item of arrayOf(cfg, value)) {
    const id = itemId(cfg, item)
    if (id == null) continue
    if (cfg.include && !cfg.include(item as Record<string, unknown>)) continue
    out.set(id, item)
  }
  return out
}

export interface Change {
  id: string | null
  /** null = 삭제 */
  data: unknown | null
}

/**
 * 원격 변경을 저장소 값에 반영한 새 값을 돌려준다. (doc 모드에서 삭제면 undefined → 키 제거)
 * 동기화 대상이 아닌 항목(미러 행 등)과 식별자 없는 항목은 그대로 둔다.
 */
export function applyChanges(cfg: KeyConfig, current: unknown, changes: Change[]): unknown | undefined {
  if (cfg.mode === 'doc') {
    // doc 레코드는 id가 없다. id가 있는 변경은 다른 단위로 쓰인 레코드라 키 전체를 덮어쓰지 않게 버린다
    const docChanges = changes.filter((c) => c.id == null)
    if (docChanges.length === 0) return current
    const last = docChanges[docChanges.length - 1]
    return last.data == null ? undefined : last.data
  }

  const arr = [...arrayOf(cfg, current)]
  const index = new Map<string, number>()
  arr.forEach((item, i) => {
    const id = itemId(cfg, item)
    if (id != null && !index.has(id)) index.set(id, i)
  })
  const removed = new Set<number>()
  for (const c of changes) {
    if (c.id == null) continue
    const pos = index.get(c.id)
    if (c.data == null) {
      if (pos != null) removed.add(pos)
      index.delete(c.id)
    } else if (pos != null && !removed.has(pos)) {
      arr[pos] = c.data
    } else {
      index.set(c.id, arr.length)
      arr.push(c.data)
    }
  }
  const next = removed.size ? arr.filter((_, i) => !removed.has(i)) : arr

  if (Array.isArray(current) || !cfg.path) return next
  const container = current && typeof current === 'object'
    ? { ...(current as Record<string, unknown>) }
    : (cfg.emptyContainer?.() ?? {})
  container[cfg.path] = next
  return container
}

/** 동기화 대상 항목을 모두 비운 값 (전체 재동기화용). doc 모드는 undefined(키 제거). */
export function clearSynced(cfg: KeyConfig, current: unknown): unknown | undefined {
  if (cfg.mode === 'doc') return undefined
  const ids = [...extract(cfg, current).keys()]
  if (ids.length === 0) return current
  return applyChanges(cfg, current, ids.map((id) => ({ id, data: null })))
}

// ─────────────────────────────────────────── 변경 감지용 해시

/** 키 순서와 무관한 직렬화 */
export function canonical(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null'
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`
  const o = v as Record<string, unknown>
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`
}

/** cyrb53 — 충돌 확률이 낮은 53bit 비암호 해시 (변경 감지 전용) */
export function hashOf(v: unknown): string {
  const str = canonical(v)
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}

/** 저장 키의 화면 표시 이름 (보류 안내 등) */
const KEY_LABELS: Record<string, string> = {
  'expense:transactions:v1': '대시보드 거래',
  'expense:txMeta:v1': '대시보드 저장 정보',
  'expense:categories:v1': '카테고리',
  'expense:payments:v1': '결제수단',
  'expense:spendingGoals:v1': '지출 목표',
  'transactions:income-expense:v1': '수입/지출',
  'assets:state:v1': '자산',
  'loans:state:v1': '대출',
  'housing:state:v1': '주택',
  'savings:info:v1': '적금 정보',
  'savings:history:v1': '적금 납입 내역',
  'savings:products:v1': '적금 상품',
  'cards:state:v1': '카드',
  'family:state:v1': '가족 구성원',
  'contracts:state:v1': '계약',
  'anniversaries:state:v1': '기념일',
  'prepaid:assets:v1': '지역화폐·선불',
  'carplan:state:v1': '차량 구매 시뮬레이터',
  'carpurchase:state:v1': '차량 구매 비교',
  'recurring:rules:v1': '정기 거래',
  'rules:auto:v1': '분류 규칙',
  'rules:unclassified:v1': '미분류 카테고리 설정',
  'networth:snapshots:v1': '순자산 기록',
  'savings:goals:v1': '저축 목표',
  'savings:monthlyGoal:v1': '월 저축 목표',
  'txmeta:tags:v1': '거래 태그',
  'report:memos:v1': '월 마감 메모',
  'datacheck:triageDismissed:v1': '이체 미분류 비활성화',
  'deduction:state:v1': '카드 소득공제'
}

export function keyLabel(key: string): string {
  return KEY_LABELS[key] ?? key
}
