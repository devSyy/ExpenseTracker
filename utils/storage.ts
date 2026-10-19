// Storage 계층 — localStorage 직접 접근을 단일 어댑터 뒤로 추상화한다.
// 상위 계층(Repository)은 이 모듈만 사용하고, 컴포저블/UI는 Storage를 직접 만지지 않는다.
//
// SSR/비브라우저 환경에서는 인메모리 폴백을 제공해 안전하게 호출된다.

export interface StorageAdapter {
  get<T>(key: string, defaultValue: T, validator?: (x: unknown) => x is T): T
  /** 원시 객체를 반환 (검증 없음). null이면 default를 사용한다. */
  getRaw<T = unknown>(key: string): T | null
  set(key: string, value: unknown): boolean
  remove(key: string): void
  keys(prefix?: string): string[]
  has(key: string): boolean
}

function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof localStorage !== 'undefined'
}

// 저장소 쓰기 구독 — 백업 알림이 "데이터가 바뀌었다"를 감지하는 용도.
// 어댑터 한 곳에서 알리므로 리포지토리·백업 복원 등 모든 쓰기 경로를 놓치지 않는다.
type WriteListener = (key: string) => void
const writeListeners = new Set<WriteListener>()
export function onStorageWrite(fn: WriteListener): () => void {
  writeListeners.add(fn)
  return () => { writeListeners.delete(fn) }
}
function emitWrite(key: string): void {
  for (const fn of writeListeners) { try { fn(key) } catch { /* 구독자 오류가 저장을 막지 않는다 */ } }
}

class LocalStorageAdapter implements StorageAdapter {
  get<T>(key: string, defaultValue: T, validator?: (x: unknown) => x is T): T {
    try {
      const raw = localStorage.getItem(key)
      if (raw == null) return defaultValue
      const parsed = JSON.parse(raw)
      if (validator && !validator(parsed)) return defaultValue
      return parsed as T
    } catch {
      return defaultValue
    }
  }
  getRaw<T = unknown>(key: string): T | null {
    try {
      const raw = localStorage.getItem(key)
      return raw == null ? null : (JSON.parse(raw) as T)
    } catch {
      return null
    }
  }
  set(key: string, value: unknown): boolean {
    try {
      localStorage.setItem(key, JSON.stringify(value))
      emitWrite(key)
      return true
    } catch {
      // QuotaExceeded 등은 호출자가 결정. 여기서는 false만 반환.
      return false
    }
  }
  remove(key: string): void {
    try { localStorage.removeItem(key); emitWrite(key) } catch { /* ignore */ }
  }
  keys(prefix?: string): string[] {
    const out: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (!k) continue
      if (!prefix || k.startsWith(prefix)) out.push(k)
    }
    return out
  }
  has(key: string): boolean {
    try { return localStorage.getItem(key) !== null } catch { return false }
  }
}

class MemoryStorageAdapter implements StorageAdapter {
  private store = new Map<string, string>()
  get<T>(key: string, defaultValue: T, validator?: (x: unknown) => x is T): T {
    const raw = this.store.get(key)
    if (raw == null) return defaultValue
    try {
      const parsed = JSON.parse(raw)
      if (validator && !validator(parsed)) return defaultValue
      return parsed as T
    } catch { return defaultValue }
  }
  getRaw<T = unknown>(key: string): T | null {
    const raw = this.store.get(key)
    if (raw == null) return null
    try { return JSON.parse(raw) as T } catch { return null }
  }
  set(key: string, value: unknown): boolean {
    try { this.store.set(key, JSON.stringify(value)); return true }
    catch { return false }
  }
  remove(key: string): void { this.store.delete(key) }
  keys(prefix?: string): string[] {
    const out: string[] = []
    for (const k of this.store.keys()) {
      if (!prefix || k.startsWith(prefix)) out.push(k)
    }
    return out
  }
  has(key: string): boolean { return this.store.has(key) }
}

export const storage: StorageAdapter = isBrowser()
  ? new LocalStorageAdapter()
  : new MemoryStorageAdapter()

/** 앱이 사용하는 모든 저장 키 (백업/복원 대상). 새 도메인 추가 시 여기에도 등록. */
export const APP_STORAGE_KEYS = [
  // taxonomies
  'expense:categories:v1',
  'expense:payments:v1',
  // dashboard transactions (excel-loaded)
  'expense:transactions:v1',
  'expense:txMeta:v1',
  // 거래내역 테이블 보기 설정 (컬럼 표시 여부)
  'expense:txTableView:v1',
  // 좌측 메뉴 노출 설정 (숨길 메뉴 목록)
  'expense:menuVisibility:v1',
  // 지출 목표 (월/분기/반기/연)
  'expense:spendingGoals:v1',
  // income/expense ledger
  'transactions:income-expense:v1',
  // assets
  'assets:state:v1',
  // loans
  'loans:state:v1',
  // 차량 구매 시뮬레이터 (후보·공통 조건)
  'carplan:state:v1',
  // 차량 구매 비용 비교 · 혜택 체크리스트
  'carpurchase:state:v1',
  // savings
  'savings:info:v1',
  'savings:history:v1',
  'savings:products:v1',
  // cards
  'cards:state:v1',
  // family
  'family:state:v1',
  // contracts
  'contracts:state:v1',
  // anniversaries
  'anniversaries:state:v1',
  // 선불 자산 (지역화폐·상품권 등) — 정의·충전 원장·카드 연결
  'prepaid:assets:v1',
  // 정기 거래 규칙 / 자동 분류 규칙
  'recurring:rules:v1',
  'rules:auto:v1',
  // 순자산 월별 스냅샷 / 목표 저축 플래너
  'networth:snapshots:v1',
  'savings:goals:v1',
  // 월 저축 목표 금액 (대시보드 저축 비율 기준선)
  'savings:monthlyGoal:v1',
  // 거래 태그 · 영수증 첨부 (거래 id → 값)
  'txmeta:tags:v1',
  'txmeta:receipts:v1',
  // 월 마감 리포트 메모
  'report:memos:v1'
] as const
