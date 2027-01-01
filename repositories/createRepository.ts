// 제네릭 리포지토리 팩토리.
//
// UI(컴포저블/페이지)는 storage를 직접 만지지 않고, 도메인별 Repository를 통해서만
// 데이터를 읽고 쓴다. Repository는 reactive한 state를 노출하고, 옵션에 따라
// 변경을 자동 영속화하거나(autoPersist:true) 명시적 save() 호출에서만 저장한다.
import { ref, shallowRef, watch, type Ref } from 'vue'
import { storage } from '~/utils/storage'

export interface RepositoryOptions<T> {
  /** localStorage 키 */
  key: string
  /** 비어있을 때/검증 실패 시 사용할 초기값 팩토리 */
  default: () => T
  /** 저장된 값의 형식 검증 (선택) */
  validator?: (x: unknown) => x is T
  /** 구버전 → 신버전 마이그레이션 (선택). raw가 검증을 통과하지 못해도 구조 변환에 사용. */
  migrate?: (raw: unknown) => T | null
  /**
   * true(기본): state 변경 시 자동으로 storage에 저장.
   * false: 명시적 save() 호출에서만 저장 (예: 엑셀 업로드처럼 명시 저장 UX).
   */
  autoPersist?: boolean
  /**
   * true면 state를 통째로 교체할 때만 변경을 감지한다(shallowRef). 항목이 수천 건인 큰 목록용 —
   * 깊은 반응형이면 항목의 필드를 읽을 때마다 추적 비용이 붙어 한 건만 고쳐도 화면이 수백 ms 멈춘다.
   * 항목이나 배열을 제자리에서 고치면 화면에도 저장에도 반영되지 않으므로 항상 새 값을 대입해야 한다.
   * 자동 저장은 깊은 변경 감시에 기대므로 autoPersist:false와 함께만 쓴다.
   */
  shallow?: boolean
}

export interface Repository<T> {
  /** reactive 상태 — UI는 이것을 직접 구독하거나 바인딩한다. */
  readonly state: Ref<T>
  /** 저장소에서 다시 불러와 state에 반영. */
  load(): T
  /** 현재 state를 저장소에 저장. */
  save(): boolean
  /** 초기값으로 리셋 (저장소에도 반영됨, autoPersist에 따라). */
  reset(): void
  /** 저장소 키 — 백업 모듈이 키 목록을 수집할 때 사용. */
  readonly key: string
}

/** 저장 키 → 리포지토리. 동기화 엔진이 원격 변경을 저장소에 쓴 뒤 화면 상태를 다시 읽을 때 쓴다. */
const registry = new Map<string, Repository<unknown>>()

/** 해당 키의 리포지토리 state를 저장소에서 다시 읽는다. 등록된 리포지토리가 없으면 false. */
export function reloadRepository(key: string): boolean {
  const repo = registry.get(key)
  if (!repo) return false
  repo.load()
  return true
}

/** 저장 키 → 리포지토리 옵션. 동기화 엔진의 변경 감지가 리포지토리와 같은 정규화를 쓰도록 둔다. */
const optionsByKey = new Map<string, RepositoryOptions<unknown>>()

/**
 * 저장 형식의 값을 리포지토리가 불러올 때와 같은 방식(validator → migrate)으로 정규화해,
 * JSON 직렬화 형태로 돌려준다. 구버전 데이터에 기본값을 채우는 것처럼 표현만 다른 값을 같게 만든다.
 * 등록된 리포지토리가 없거나 정규화에 실패하면 undefined.
 */
export function normalizeForSync(key: string, raw: unknown): unknown | undefined {
  const opts = optionsByKey.get(key)
  if (!opts || raw == null) return undefined
  try {
    const copy = JSON.parse(JSON.stringify(raw))
    const v = normalizeRaw(opts, copy)
    return v == null ? undefined : JSON.parse(JSON.stringify(v))
  } catch {
    return undefined
  }
}

export function createRepository<T>(opts: RepositoryOptions<T>): Repository<T> {
  const initial = loadInitial(opts)
  const state = (opts.shallow ? shallowRef(initial) : ref(initial)) as Ref<T>

  if (opts.autoPersist !== false) {
    // 깊은 변경까지 추적해 자동 영속화
    watch(state, (v) => storage.set(opts.key, v), { deep: true })
  }

  function load(): T {
    const v = loadInitial(opts)
    state.value = v
    return v
  }

  function save(): boolean {
    return storage.set(opts.key, state.value)
  }

  function reset(): void {
    state.value = opts.default()
    if (opts.autoPersist === false) {
      // 자동 저장이 꺼진 경우, 리셋도 저장소에서 제거
      storage.remove(opts.key)
    }
  }

  const repo: Repository<T> = { state, load, save, reset, key: opts.key }
  registry.set(opts.key, repo as Repository<unknown>)
  optionsByKey.set(opts.key, opts as RepositoryOptions<unknown>)
  return repo
}

function loadInitial<T>(opts: RepositoryOptions<T>): T {
  // 키가 없으면 곧장 default
  if (!storage.has(opts.key)) return opts.default()

  // raw 파싱값을 한 번만 읽어두고 단계적으로 평가
  const raw = storage.getRaw(opts.key)
  if (raw == null) return opts.default()
  return normalizeRaw(opts, raw)
}

function normalizeRaw<T>(opts: RepositoryOptions<T>, raw: unknown): T {
  // 1) validator가 있고 통과하면 그대로 사용
  if (opts.validator && opts.validator(raw)) {
    return raw as T
  }

  // 2) migrate가 있으면 변환 시도 (validator가 없거나 검증에 실패한 경우)
  //    예: transactionsRepo는 PersistedShape{ transactions:[...] } → Transaction[]로 변환 필요
  if (opts.migrate) {
    const migrated = opts.migrate(raw)
    if (migrated != null) return migrated
  }

  // 3) validator도 migrate도 없으면 raw를 그대로 신뢰 (단순 객체 저장 패턴)
  if (!opts.validator && !opts.migrate) {
    return raw as T
  }

  // 4) 모두 실패 → default
  return opts.default()
}
