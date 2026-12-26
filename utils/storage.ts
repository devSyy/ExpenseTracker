// Storage 계층 — 브라우저 저장소 접근을 단일 어댑터 뒤로 추상화한다 (기본 IndexedDB, 폴백 localStorage).
// 상위 계층(Repository)은 이 모듈만 사용하고, 컴포저블/UI는 Storage를 직접 만지지 않는다.
//
// SSR/비브라우저 환경(테스트 포함)에서는 인메모리 저장소로 안전하게 호출된다.

import { reactive } from 'vue'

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

// ─────────────────────────────────────────── IndexedDB 어댑터 (기본 저장소)
//
// localStorage(약 5MB)는 거래·동기화 상태가 쌓이면 금방 찬다. 그래서 실제 저장은 IndexedDB에 하고,
// 읽기·쓰기 API는 그대로 동기식으로 두기 위해 메모리 캐시를 앞에 둔다.
//   - 앱 시작 때 hydrateStorage()가 IndexedDB 전체를 캐시로 읽는다 (plugins/00.storage.client.ts가 먼저 기다린다).
//   - 쓰기는 캐시에 바로 반영하고, IndexedDB 기록은 같은 tick의 쓰기를 모아 한 트랜잭션으로 한다.
//   - IndexedDB 기록 실패(용량 초과 등)는 set()의 반환값으로 알 수 없으므로 storageHealth로 알린다.
//   - 다른 탭에는 BroadcastChannel로 쓴 값을 보내 캐시를 맞춘다 (localStorage의 storage 이벤트 대신).
// IndexedDB를 열 수 없는 환경(일부 시크릿 모드 등)에서는 예전처럼 localStorage를 쓴다.

const IDB_NAME = 'et-data'
const IDB_STORE = 'kv'
/** 이 값이 localStorage에 있으면 데이터 이전이 끝났다는 뜻 */
const MIGRATED_MARK = 'et:storage:idb:v1'
/** 더는 쓰지 않는 키 — 옮기지 않고 지운다 */
const RETIRED_KEYS = ['txmeta:receipts:v1']

export interface StorageHealth {
  backend: 'idb' | 'localStorage' | 'memory'
  /** 마지막 IndexedDB 기록 실패. 다음 기록이 성공하면 null로 돌아온다 */
  writeError: string | null
}
export const storageHealth: StorageHealth = reactive({ backend: 'memory', writeError: null })

type ExternalListener = (key: string) => void
const externalListeners = new Set<ExternalListener>()
/** 다른 탭이 저장소에 쓴 키를 구독한다 (이 탭의 캐시는 이미 맞춰진 뒤 호출된다) */
export function onExternalWrite(fn: ExternalListener): () => void {
  externalListeners.add(fn)
  return () => { externalListeners.delete(fn) }
}
function emitExternal(key: string): void {
  for (const fn of externalListeners) { try { fn(key) } catch { /* ignore */ } }
}

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(IDB_STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
    req.onblocked = () => reject(new Error('IndexedDB blocked'))
  })
}

function errText(e: unknown): string {
  const name = (e as DOMException | null)?.name
  if (name === 'QuotaExceededError') return '브라우저 저장 공간이 부족해 저장하지 못했습니다.'
  return `브라우저 저장소에 기록하지 못했습니다 (${name || (e as Error | null)?.message || '알 수 없는 오류'}).`
}

class IdbAdapter implements StorageAdapter {
  private cache = new Map<string, string>()
  /** IndexedDB에 아직 기록하지 않은 변경 (null = 삭제) */
  private dirty = new Map<string, string | null>()
  private flushing: Promise<void> = Promise.resolve()
  private scheduled = false
  private channel: BroadcastChannel | null = null
  private db: IDBDatabase

  // 매개변수 속성(private db)은 쓰지 않는다 — node --test의 타입 제거 모드가 지원하지 않는다
  constructor(db: IDBDatabase) {
    this.db = db
  }

  async load(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const tx = this.db.transaction(IDB_STORE, 'readonly')
      const req = tx.objectStore(IDB_STORE).openCursor()
      req.onsuccess = () => {
        const cur = req.result
        if (!cur) return
        if (typeof cur.value === 'string') this.cache.set(String(cur.key), cur.value)
        cur.continue()
      }
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel('et-storage')
      this.channel.onmessage = (e) => {
        const { key, raw } = (e.data ?? {}) as { key?: string; raw?: string | null }
        if (typeof key !== 'string') return
        if (raw == null) this.cache.delete(key)
        else this.cache.set(key, raw)
        emitExternal(key)
      }
    }
    // 탭이 가려지거나 닫힐 때 남은 기록을 바로 시작한다
    const flushNow = () => { if (this.dirty.size) void this.flush() }
    window.addEventListener('pagehide', flushNow)
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushNow() })
  }

  /** localStorage에 남은 키를 IndexedDB로 옮긴다. 기록이 끝난 뒤에만 localStorage에서 지운다. */
  async migrateFromLocalStorage(keys: string[]): Promise<void> {
    const moved: string[] = []
    for (const k of keys) {
      const raw = localStorage.getItem(k)
      if (raw == null) continue
      this.cache.set(k, raw)
      this.dirty.set(k, raw)
      moved.push(k)
    }
    for (const k of RETIRED_KEYS) {
      if (this.cache.has(k)) { this.cache.delete(k); this.dirty.set(k, null) }
    }
    await this.flush()
    if (storageHealth.writeError) throw new Error(storageHealth.writeError)
    for (const k of [...moved, ...RETIRED_KEYS]) { try { localStorage.removeItem(k) } catch { /* ignore */ } }
  }

  get<T>(key: string, defaultValue: T, validator?: (x: unknown) => x is T): T {
    const raw = this.cache.get(key)
    if (raw == null) return defaultValue
    try {
      const parsed = JSON.parse(raw)
      if (validator && !validator(parsed)) return defaultValue
      return parsed as T
    } catch { return defaultValue }
  }
  getRaw<T = unknown>(key: string): T | null {
    const raw = this.cache.get(key)
    if (raw == null) return null
    try { return JSON.parse(raw) as T } catch { return null }
  }
  set(key: string, value: unknown): boolean {
    let raw: string | undefined
    try { raw = JSON.stringify(value) } catch { return false }
    if (raw === undefined) return false
    this.cache.set(key, raw)
    this.queue(key, raw)
    emitWrite(key)
    return true
  }
  remove(key: string): void {
    if (!this.cache.has(key)) return
    this.cache.delete(key)
    this.queue(key, null)
    emitWrite(key)
  }
  keys(prefix?: string): string[] {
    return [...this.cache.keys()].filter((k) => !prefix || k.startsWith(prefix))
  }
  has(key: string): boolean { return this.cache.has(key) }

  /** 기록 대기 중인 변경까지 IndexedDB에 모두 쓴다 */
  whenFlushed(): Promise<void> {
    return this.dirty.size ? this.flush() : this.flushing
  }

  private queue(key: string, raw: string | null): void {
    this.dirty.set(key, raw)
    this.channel?.postMessage({ key, raw })
    if (this.scheduled) return
    this.scheduled = true
    queueMicrotask(() => { this.scheduled = false; void this.flush() })
  }

  private flush(): Promise<void> {
    this.flushing = this.flushing.then(() => this.writeBatch())
    return this.flushing
  }

  private writeBatch(): Promise<void> {
    if (!this.dirty.size) return Promise.resolve()
    const batch = new Map(this.dirty)
    this.dirty.clear()
    return new Promise<void>((resolve) => {
      let tx: IDBTransaction
      try {
        tx = this.db.transaction(IDB_STORE, 'readwrite')
      } catch (e) {
        this.requeue(batch)
        storageHealth.writeError = errText(e)
        return resolve()
      }
      const st = tx.objectStore(IDB_STORE)
      for (const [k, raw] of batch) {
        if (raw == null) st.delete(k)
        else st.put(raw, k)
      }
      tx.oncomplete = () => { storageHealth.writeError = null; resolve() }
      tx.onerror = tx.onabort = () => {
        this.requeue(batch)
        storageHealth.writeError = errText(tx.error)
        resolve()
      }
    })
  }

  /** 실패한 기록을 다음 기록 때 다시 시도한다 (그사이 같은 키가 또 바뀌었으면 새 값이 우선) */
  private requeue(batch: Map<string, string | null>): void {
    for (const [k, raw] of batch) if (!this.dirty.has(k)) this.dirty.set(k, raw)
  }
}

// ─────────────────────────────────────────── 공개 저장소

/** 시작 전·SSR·테스트에서는 메모리, hydrateStorage() 뒤에는 IndexedDB(또는 localStorage)를 쓴다 */
let backend: StorageAdapter = new MemoryStorageAdapter()
let idb: IdbAdapter | null = null
let hydrated = false

export const storage: StorageAdapter = {
  get: (key, def, validator) => { warnEarly(key); return backend.get(key, def, validator) },
  getRaw: (key) => { warnEarly(key); return backend.getRaw(key) },
  set: (key, value) => { warnEarly(key); return backend.set(key, value) },
  remove: (key) => backend.remove(key),
  keys: (prefix) => backend.keys(prefix),
  has: (key) => { warnEarly(key); return backend.has(key) }
}

function warnEarly(key: string): void {
  if (!hydrated && isBrowser()) console.error(`[storage] 저장소를 불러오기 전에 '${key}'에 접근했습니다. 이 값은 저장되지 않습니다.`)
}

/** 앱 시작 때 한 번 — 저장소를 불러오고, 처음이면 localStorage 데이터를 옮긴다 */
export async function hydrateStorage(): Promise<void> {
  if (hydrated || !isBrowser()) return
  try {
    if (typeof indexedDB === 'undefined') throw new Error('indexedDB 없음')
    const a = new IdbAdapter(await openIdb())
    await a.load()
    if (!localStorage.getItem(MIGRATED_MARK)) {
      await a.migrateFromLocalStorage(migratableKeys())
      localStorage.setItem(MIGRATED_MARK, new Date().toISOString())
    }
    idb = a
    backend = a
    storageHealth.backend = 'idb'
  } catch (e) {
    // IndexedDB를 쓸 수 없다 — 이전 방식(localStorage) 그대로
    console.warn('[storage] IndexedDB를 쓸 수 없어 localStorage를 사용합니다', e)
    backend = new LocalStorageAdapter()
    storageHealth.backend = 'localStorage'
    window.addEventListener('storage', (ev) => { if (ev.key) emitExternal(ev.key) })
  }
  hydrated = true
}

/** 기록 대기 중인 변경을 모두 디스크에 쓸 때까지 기다린다 (복원 직후 새로고침 등) */
export function flushStorage(): Promise<void> {
  return idb ? idb.whenFlushed() : Promise.resolve()
}

/** 이 origin이 쓰는 브라우저 저장 공간 (바이트). 지원하지 않으면 null */
export async function estimateStorage(): Promise<{ usage: number; quota: number } | null> {
  try {
    const est = await navigator.storage?.estimate?.()
    if (!est || !est.quota) return null
    return { usage: est.usage ?? 0, quota: est.quota }
  } catch { return null }
}

/** localStorage에서 옮길 키 — 같은 origin(예: 예전 github.io 공용 도메인)의 다른 앱 데이터는 건드리지 않도록 이 앱의 키만 고른다 */
function migratableKeys(): string[] {
  const extra = [
    'backup:meta:v1', 'savings:selected:v1', 'networth:includeSavings:v1',
    'expense:migr:payment-mapping-backfill:v1'
  ]
  const out = new Set<string>([...APP_STORAGE_KEYS, ...extra])
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)
    if (k && k.startsWith('sync:')) out.add(k)
  }
  return [...out]
}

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
  // 거래내역 저장 필터
  'expense:savedFilters:v1',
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
  // 주택 자산 (주택·시세 이력·대출 조건 변경·실제 납부) — 대출 본체는 loans:state:v1
  'housing:state:v1',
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
  'rules:unclassified:v1',
  // 순자산 월별 스냅샷 / 목표 저축 플래너
  'networth:snapshots:v1',
  'savings:goals:v1',
  // 월 저축 목표 금액 (대시보드 저축 비율 기준선)
  'savings:monthlyGoal:v1',
  // 거래 태그 (거래 id → 태그 목록)
  'txmeta:tags:v1',
  // 월 마감 리포트 메모
  'report:memos:v1',
  // 데이터 점검 > 이체 미분류에서 비활성화한 거래 id (그 화면 큐에서만 숨김)
  'datacheck:triageDismissed:v1',
  // 카드 소득공제 — 거래별 구분 수동 지정·카테고리 매핑·기준표 수정
  'deduction:state:v1'
] as const
