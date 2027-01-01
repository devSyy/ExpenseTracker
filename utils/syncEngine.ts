// 동기화 엔진 (설계서 7장)
//
// 동작 방식
// - 로컬 변경 감지: Storage 계층의 쓰기를 감시해 키 값을 레코드로 쪼개고, 마지막으로 동기화한 상태(shadow)와
//   해시를 비교한다. 실제로 바뀐 항목만 updatedAt을 새로 찍어 outbox에 넣고, 사라진 항목은 tombstone으로 남긴다.
//   리포지토리 정규화(구버전 데이터의 기본값 채움 등)로 표현만 달라진 항목은 바뀐 것으로 보지 않는다.
//   그래서 도메인 코드(삭제 로직, 지출 계산 소스 등)는 바꾸지 않는다.
// - 동기화 한 번 = pull → 저장소 반영 → outbox flush(push). 수동·자동 트리거 모두 같은 순서다.
// - push: outbox 레코드를 암호화해 50건씩 업로드. 서버가 LWW로 판정한다.
// - pull: seq 커서로 변경분을 받아 복호화 → shadow보다 새로운 것만 저장소에 반영 → 해당 리포지토리 다시 읽기.
// - 410 RESYNC_REQUIRED(epoch 변경·GC 경과·커서 역전)면 전체 재동기화.
import { nextTick, reactive, ref } from 'vue'
import { storage, onStorageWrite, onExternalWrite } from './storage'
import { normalizeForSync, reloadRepository } from '~/repositories/createRepository'
import {
  applyChanges, clearSynced, configFor, extract, hashOf, isSyncedKey, syncedKeys, type Change
} from './syncSchema'
import { freeLimitResetText } from './syncIssue'
import { deriveAll, keyStore, openSealed, recordId, seal, sha256Hex } from './syncCrypto'
import { buildJoinLink, generateAccessId, generateAccessKey } from './syncCodec'

// ─────────────────────────────────────────── 로컬 상태 (앱 백업 대상 키가 아니다)

const K_CONFIG = 'sync:config:v1'
const K_CURSOR = 'sync:cursor:v1'
const K_SHADOW = 'sync:shadow:v1'
const K_OUTBOX = 'sync:outbox:v1'
const K_CLOCK = 'sync:clock:v1'
const K_APPLIED = 'sync:applied:v1'
const K_HELD = 'sync:held:v1'
const K_DIAG = 'sync:diag:v1'
/** 이 앱 버전이 모르는 저장 키의 수신 레코드 (rid → 레코드). 앱이 업데이트되면 반영한다 */
const K_PARKED = 'sync:parked:v1'

interface SyncConfig { syncId: string; authToken: string; deviceId: string; api: string }
interface Cursor { seq: number; epoch: number; lastSyncAt: number | null }
/**
 * 마지막으로 동기화된 레코드 상태. k=저장키, id=항목ID(doc은 null), h=내용 해시,
 * n=정규화 내용 해시(없으면 h와 같다고 본다), u=updatedAt, dv=기록 기기, d=삭제
 */
interface ShadowEntry { k: string; id: string | null; h: string; n?: string; u: number; dv: string; d?: 1 }
type Shadow = Record<string, ShadowEntry>

/** 진단용 누적 기록 — 설정 > 동기화 진단에 표시한다 */
interface DiagLog {
  /** 마지막 수신 때 서버의 head (마지막으로 발급된 seq) */
  serverHead: number | null
  /** 복호화하지 못하고 건너뛴 레코드 수와 최근 rid */
  decryptFailed: number
  decryptFailedRids: string[]
  /** 이 앱 버전이 모르는 저장 키라 건너뛴 레코드 수 (키별) */
  unknownKeys: Record<string, number>
  /** 최근 오류 (시각순, 최대 10건) */
  errors: Array<{ at: number; code: string; message: string }>
}

/** 암호화되는 평문 레코드 */
interface PlainRecord { v: 1; k: string; id: string | null; d: unknown | null; u: number; dv: string; del: boolean }

const PUSH_BATCH = 50
const DEBOUNCE_MS = 2000
const MAX_BACKOFF_MS = 60_000
/** 기록된 시계가 지금보다 이만큼 넘게 앞서 있으면 시계가 잘못돼 있던 것으로 본다 */
const CLOCK_REBASE_MS = 10 * 60 * 1000
/** 서버 요청 하나가 이 시간 안에 끝나지 않으면 응답 없음으로 본다 — 멈춘 요청이 동기화를 영영 붙잡지 않도록 */
const REQUEST_TIMEOUT_MS = 30_000
/** 무료 사용량 소진 중 재시도 간격의 상한 — 초기화가 늦어지거나 요금제가 바뀌어도 오래 멈춰 있지 않게 */
const FREE_LIMIT_RETRY_MS = 30 * 60 * 1000

export type ResyncReason = 'EPOCH_CHANGED' | 'GC_PASSED' | 'CURSOR_AHEAD'

export const syncStatus = reactive({
  ready: false,
  configured: false,
  syncId: '',
  phase: 'idle' as 'idle' | 'syncing' | 'error' | 'blocked',
  lastSyncAt: null as number | null,
  pending: 0,
  /** 저장하지 않은 거래 편집이 있어 수신을 미뤘다 */
  deferred: false,
  error: null as null | { code: string; message: string; retryAfter?: number },
  /** 이 기기에서만 초기화되어 전파를 보류한 저장 키 — '동기화 저장'을 눌러야 모든 기기에 반영된다 */
  held: [] as string[],
  /** 사용자 결정이 필요한 재동기화 (epoch 변경 + 미반영 변경 존재) */
  resync: null as null | { reason: ResyncReason; pending: number; epoch: number },
  /** 서버 무응답(연결 실패·시간 초과·429/5xx)이 이어지기 시작한 시각 — 서버가 응답하면 null */
  serverDownSince: null as number | null,
  /** 원인과 관계없이 동기화 실패가 이어지기 시작한 시각 — 동기화에 성공하면 null */
  failingSince: null as number | null
})

/**
 * 진행 중인 받기·보내기 단계의 진행률 — 화면이 '약 N초 남음'을 보여 준다.
 * 받기는 seq 범위(덮어쓴 레코드 자리만큼 비어 있어 실제보다 조금 많게 잡힌다), 보내기는 outbox 건수로 센다.
 * total이 0이면 아직 전체 양을 모른다(첫 페이지 전). etaAt은 지금까지의 평균 속도로 본 끝날 예상 시각이다.
 */
export const syncProgress = reactive({
  stage: null as null | 'pull' | 'push',
  done: 0,
  total: 0,
  startedAt: 0,
  etaAt: null as number | null
})

function beginProgress(stage: 'pull' | 'push', total: number): void {
  Object.assign(syncProgress, { stage, done: 0, total, startedAt: Date.now(), etaAt: null })
}
function stepProgress(done: number, total: number): void {
  if (!syncProgress.stage) return
  const now = Date.now()
  syncProgress.total = Math.max(total, 0)
  syncProgress.done = Math.min(Math.max(done, 0), syncProgress.total)
  syncProgress.etaAt = syncProgress.done > 0
    ? now + ((now - syncProgress.startedAt) / syncProgress.done) * (syncProgress.total - syncProgress.done)
    : null
}
function endProgress(): void {
  Object.assign(syncProgress, { stage: null, done: 0, total: 0, etaAt: null })
}

/** QR/링크로 들어온 참여 정보 — 설정 화면이 받아서 채운다 */
export const pendingJoin = ref<{ id: string; key: string } | null>(null)

// ─────────────────────────────────────────── 런타임

let apiBase = ''
let cfg: SyncConfig | null = null
let keys: { encKey: CryptoKey; ridKey: CryptoKey; accessKey: string } | null = null
const ridCache = new Map<string, string>()
let diffQueue: Promise<void> = Promise.resolve()
let debounceTimer: ReturnType<typeof setTimeout> | null = null
let retryTimer: ReturnType<typeof setTimeout> | null = null
let backoff = 2000
let running = false
/** 동기화 중에 다시 요청됐다 — 끝나면 한 번 더 돈다 */
let rerun = false
let capturing = 0
/** 엔진이 원격 변경을 저장소에 쓰는 중 — 자기 쓰기를 로컬 변경으로 오인하지 않게 한다 */
let applying = 0

function applyingWrites<T>(fn: () => T): T {
  applying++
  try { return fn() } finally { applying-- }
}

export interface Reloader { reload: () => void; isDirty?: () => boolean }
const reloaders = new Map<string, Reloader>()

/** 저장 키의 화면 상태를 다시 읽는 방법을 등록한다. 등록이 없으면 리포지토리 load()를 쓴다. */
export function registerReloader(key: string, r: Reloader): void {
  reloaders.set(key, r)
}

// 매개변수 속성(public x)은 쓰지 않는다 — node --test의 타입 제거 모드가 지원하지 않는다
class SyncHttpError extends Error {
  status: number
  code: string
  reason?: ResyncReason
  epoch?: number
  retryAfter?: number
  constructor(status: number, code: string, message: string, reason?: ResyncReason, epoch?: number, retryAfter?: number) {
    super(message)
    this.status = status
    this.code = code
    this.reason = reason
    this.epoch = epoch
    this.retryAfter = retryAfter
  }
}

// ─────────────────────────────────────────── 초기화

export async function initSync(api: string): Promise<void> {
  apiBase = api.replace(/\/+$/, '')
  // 앱 공용 쓰기 감시(백업 변경 알림과 공유). 원격 변경 적용 중의 쓰기는 무시한다.
  onStorageWrite((key: string) => {
    if (applying > 0 || !cfg || !keys || !isSyncedKey(key)) return
    if (capturing > 0) {
      // 초기화 중의 쓰기 → 이 기기에만 적용하고 전파를 보류한다
      const h = heldKeys()
      if (!h.has(key)) { h.add(key); saveHeld(h) }
      return
    }
    if (heldKeys().has(key)) return   // 보류 중인 키의 이후 편집도 '동기화 저장' 때 함께 보낸다
    enqueueDiff([key]).then((queued) => { if (queued) schedulePush() })
  })
  // 다른 탭이 원격 변경을 적용하면 이 탭도 화면 상태를 다시 읽는다
  onExternalWrite((key) => {
    if (key === K_APPLIED) {
      const v = storage.getRaw<{ keys: string[] }>(K_APPLIED)
      if (v?.keys) reloadKeys(v.keys)
    }
    if (key === K_CONFIG) void loadConfig()
    if (key === K_HELD) syncStatus.held = [...heldKeys()]
  })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void syncNow()
  })
  window.addEventListener('online', () => void syncNow())
  if ('storage' in navigator && typeof navigator.storage.persist === 'function') {
    navigator.storage.persist().catch(() => undefined)
  }

  await loadConfig()
  syncStatus.ready = true
  if (cfg && keys) {
    repairBrokenCollections()          // 변경 감지보다 먼저 — 깨진 값을 그대로 비교하면 모든 항목이 삭제로 전파된다
    applyParked()                      // 앱 업데이트로 알게 된 키의 보관 레코드 반영 — 역시 변경 감지보다 먼저
    await enqueueDiff(syncedKeys())   // 엔진이 꺼져 있던 동안의 쓰기를 반영
    await syncNow()
  }
}

async function loadConfig(): Promise<void> {
  cfg = storage.getRaw<SyncConfig>(K_CONFIG)
  keys = null
  ridCache.clear()
  if (cfg) {
    const stored = await keyStore.load().catch(() => null)
    if (stored) {
      keys = stored
    } else {
      // 설정은 있는데 키가 없다 — 저장 공간이 삭제된 경우(iOS Safari 장기 미사용 등)
      setError('KEYS_MISSING', '이 기기의 접속 정보가 지워졌습니다. 접속ID와 접속키로 다시 참여하세요.', 'blocked')
    }
  }
  syncStatus.configured = !!cfg
  syncStatus.syncId = cfg?.syncId ?? ''
  syncStatus.lastSyncAt = cursor().lastSyncAt
  syncStatus.pending = outbox().size
  syncStatus.held = [...heldKeys()]
}

// ─────────────────────────────────────────── 이 기기에만 적용하는 초기화

/**
 * fn 안에서 일어난 저장소 쓰기를 '이 기기에만 적용'으로 표시한다. 초기화 기능을 이것으로 감싼다.
 * 자동 저장 리포지토리는 다음 tick에 저장하므로 그 쓰기까지 잡도록 표시를 tick 이후에 푼다.
 * 동기화를 쓰지 않는 기기에서는 fn을 그대로 실행한다.
 */
export function localOnly<T>(fn: () => T): T {
  if (!cfg) return fn()
  capturing++
  try {
    return fn()
  } finally {
    void nextTick().then(() => Promise.resolve()).then(() => { capturing-- })
  }
}

/** 동기화 저장 — 보류한 키의 현재 상태(초기화 결과 + 이후 편집)를 모든 기기에 반영한다 */
export async function commitHeld(): Promise<void> {
  const list = [...heldKeys()]
  if (!list.length) return
  saveHeld(new Set())
  await enqueueDiff(list)
  await syncNow()
}

/** 서버 데이터로 되돌리기 — 이 기기의 초기화를 취소하고 공간의 데이터로 다시 채운다 */
export async function discardHeld(): Promise<void> {
  if (!heldKeys().size) return
  saveHeld(new Set())
  await withLock(async () => {
    syncStatus.phase = 'syncing'
    try {
      await fullResync(cursor().epoch, true)
    } catch (e) {
      await handleError(e)
    }
  })
}

// ─────────────────────────────────────────── 공간 생성 / 참여 / 해제

export async function createSpace(): Promise<{ id: string; key: string }> {
  assertApi()
  for (let attempt = 0; attempt < 3; attempt++) {
    const id = generateAccessId()
    const key = await generateAccessKey()
    const d = await deriveAll(id, key)
    try {
      await request('POST', '/v1/spaces', { syncId: id, authHash: await sha256Hex(d.authToken) }, null)
    } catch (e) {
      if (e instanceof SyncHttpError && e.code === 'SPACE_EXISTS') continue   // 접속ID 충돌 → 재생성
      throw e
    }
    await activate(id, key, d.authToken, d.encKey, d.ridKey, 1)
    await enqueueDiff(syncedKeys())   // 이 기기의 데이터 전체를 올린다
    await syncNow()
    return { id, key }
  }
  throw new Error('접속ID 생성에 연속으로 실패했습니다. 잠시 후 다시 시도하세요.')
}

/**
 * 기존 공간 참여.
 * - replace: 이 기기의 동기화 대상 데이터를 지우고 서버 데이터로 채운다 (기본)
 * - merge  : 서버 데이터를 받은 뒤 이 기기에만 있는 항목을 올린다 (같은 원본을 양쪽에서 올렸다면 중복 가능)
 */
export async function joinSpace(id: string, key: string, mode: 'replace' | 'merge'): Promise<void> {
  assertApi()
  const d = await deriveAll(id, key)
  // 인증 확인 (401/429는 그대로 호출자에게 전달)
  const probe = await request<{ epoch: number }>('GET', `/v1/spaces/${id}/changes?since=0&limit=1`, undefined, d.authToken)

  await activate(id, key, d.authToken, d.encKey, d.ridKey, probe.epoch)
  syncStatus.phase = 'syncing'   // 첫 수신이 끝날 때까지 '동기화 중'으로 표시
  if (mode === 'replace') {
    // 다 받은 뒤에 이 기기 데이터를 바꾼다(S-6). 받다가 실패하면 참여를 취소한다 —
    // 참여 상태로 남으면 다음 시작 때 변경 감지가 이 기기 데이터를 모두 올려 '병합'이 되어 버린다
    try {
      await replaceFromServer(probe.epoch, false)
    } catch (e) {
      await leaveSpace()
      throw e
    }
  } else {
    await pullAll()
    await enqueueDiff(syncedKeys())
  }
  await syncNow()
}

/** 이 기기에 동기화 대상 데이터가 하나라도 있는지 — '바꾸기' 참여 전 확인용(S-6) */
export function hasLocalSyncedData(): boolean {
  return syncedKeys().some((key) => extract(configFor(key), storage.getRaw(key) ?? undefined).size > 0)
}

export async function revealAccess(baseUrl: string): Promise<{ id: string; key: string; link: string } | null> {
  if (!cfg || !keys) return null
  return { id: cfg.syncId, key: keys.accessKey, link: buildJoinLink(baseUrl, cfg.syncId, keys.accessKey) }
}

/** 이 기기 해제 — 키·커서·outbox를 지우고 로컬 데이터는 남긴다 */
export async function leaveSpace(): Promise<void> {
  cfg = null
  keys = null
  ridCache.clear()
  for (const k of [K_CONFIG, K_CURSOR, K_SHADOW, K_OUTBOX, K_CLOCK, K_HELD, K_DIAG, K_PARKED]) storage.remove(k)
  await keyStore.clear().catch(() => undefined)
  Object.assign(syncStatus, {
    configured: false, syncId: '', phase: 'idle', lastSyncAt: null, pending: 0, held: [],
    deferred: false, error: null, resync: null, serverDownSince: null, failingSince: null
  })
}

/** 공간 폐기 — 서버의 모든 레코드를 지우고 이 기기도 해제한다. 다른 기기는 다음 동기화에서 401을 받는다. */
export async function destroySpace(): Promise<void> {
  if (!cfg) return
  await request('DELETE', `/v1/spaces/${cfg.syncId}`, undefined, cfg.authToken)
  await leaveSpace()
}

async function activate(
  id: string, accessKey: string, authToken: string, encKey: CryptoKey, ridKey: CryptoKey, epoch: number
): Promise<void> {
  const deviceId = cfg?.deviceId ?? crypto.randomUUID()
  await keyStore.save({ encKey, ridKey, accessKey })
  cfg = { syncId: id, authToken, deviceId, api: apiBase }
  keys = { encKey, ridKey, accessKey }
  ridCache.clear()
  storage.set(K_CONFIG, cfg)
  storage.set(K_CURSOR, { seq: 0, epoch, lastSyncAt: null } satisfies Cursor)
  storage.set(K_SHADOW, {})
  storage.set(K_OUTBOX, [])
  storage.remove(K_HELD)
  storage.remove(K_DIAG)
  storage.remove(K_PARKED)
  Object.assign(syncStatus, { configured: true, syncId: id, error: null, resync: null, phase: 'idle', held: [], serverDownSince: null, failingSince: null })
}

// ─────────────────────────────────────────── 동기화 실행

/**
 * 동기화 — 수동 버튼과 모든 자동 트리거(앱 시작·포커스 복귀·온라인 복귀·로컬 변경 직후)의 단일 진입점.
 * 순서: 대기 중인 변경 감지 마무리 → pull(원격 변경 수신) → 저장소 반영 → outbox flush(push).
 * 받은 원격 변경이 더 새로우면 같은 레코드의 미전송 로컬 변경은 LWW로 outbox에서 빠진다.
 */
export async function syncNow(opts: { manual?: boolean } = {}): Promise<void> {
  if (!cfg || !keys || syncStatus.resync) return
  // 차단 상태라도 사용자가 직접 누르면 다시 시도한다(S-5) — 시계를 고쳤거나 다시 참여했을 수 있다
  if (syncStatus.phase === 'blocked' && !opts.manual && syncStatus.error?.code !== 'TOO_MANY_ATTEMPTS') return
  if (running) { rerun = true; return }   // 이 탭에서 동기화 중 — 끝난 뒤 한 번 더 돈다(S-4)
  const acquired = await withLock(async () => {
    if (running) { rerun = true; return }
    running = true
    try {
      do {
        rerun = false
        syncStatus.phase = 'syncing'
        try {
          await diffQueue
          rebaseFutureStamps()
          await pullAll()
          await pushAll()
          backoff = 2000
          syncStatus.error = null
          syncStatus.serverDownSince = null
          syncStatus.failingSince = null
          syncStatus.phase = 'idle'
        } catch (e) {
          rerun = false   // 실패했으면 오류 처리의 재시도 일정에 맡긴다
          await handleError(e)
        }
      } while (rerun && cfg && keys)
    } finally {
      running = false
      syncStatus.pending = outbox().size
    }
  })
  // 다른 탭이 동기화 중이었다 — 그 탭이 끝난 뒤 이 탭의 변경도 보내도록 잠시 뒤 다시 시도한다(S-4)
  if (!acquired) {
    if (debounceTimer) clearTimeout(debounceTimer)
    debounceTimer = setTimeout(() => void syncNow(), DEBOUNCE_MS)
  }
}

/**
 * S-5 — 기기 시계가 앞서 있던 동안 찍은 updatedAt은 시계를 고친 뒤에도 미래라서 서버가 계속 거부한다.
 * 기록된 시계가 지금보다 크게 앞서 있으면, 아직 보내지 못한 이 기기의 변경을 지금 시각으로 다시 찍는다.
 */
function rebaseFutureStamps(): void {
  if (!cfg) return
  const now = Date.now()
  if ((storage.getRaw<number>(K_CLOCK) ?? 0) <= now + CLOCK_REBASE_MS) return
  storage.set(K_CLOCK, now)
  const shadow = loadShadow()
  let changed = false
  for (const rid of outbox()) {
    const s = shadow[rid]
    if (!s || s.dv !== cfg.deviceId || s.u <= now + CLOCK_REBASE_MS) continue
    shadow[rid] = { ...s, u: tick() }
    changed = true
  }
  if (changed) saveShadow(shadow)
}

function schedulePush(): void {
  syncStatus.pending = outbox().size
  if (debounceTimer) clearTimeout(debounceTimer)
  debounceTimer = setTimeout(() => void syncNow(), DEBOUNCE_MS)
}

/** 같은 기기의 여러 탭 중 하나만 동기화한다 (R-05). 결과: 잠금을 얻어 fn을 실행했는지 */
async function withLock(fn: () => Promise<void>): Promise<boolean> {
  const locks = (globalThis.navigator as Navigator & { locks?: LockManager } | undefined)?.locks
  if (!locks) { await fn(); return true }
  return locks.request('et-sync', { ifAvailable: true }, async (lock) => {
    if (!lock) return false
    await fn()
    return true
  })
}

async function handleError(e: unknown): Promise<void> {
  if (e instanceof SyncHttpError) {
    // 서버가 응답은 했다(거부했더라도) — 무응답 알림 대상이 아니다
    if (e.status !== 429 && e.status < 500) syncStatus.serverDownSince = null
    if (e.status === 410 && e.reason) return startResync(e.reason, e.epoch ?? 1)
    if (e.status === 401) {
      return setError('UNAUTHORIZED', '접속 정보가 더 이상 맞지 않습니다. 이 기기를 해제한 뒤 다시 참여하세요.', 'blocked')
    }
    if (e.code === 'CLOCK_SKEW') {
      return setError('CLOCK_SKEW', '기기 시계가 실제 시각보다 크게 앞서 있습니다. 시계를 맞춘 뒤 동기화 버튼을 누르세요.', 'blocked')
    }
    if (e.code === 'TOO_MANY_ATTEMPTS') {
      setError(e.code, e.message, 'blocked', e.retryAfter)
      return scheduleRetry((e.retryAfter ?? 60) * 1000)
    }
    if (e.code === 'FREE_LIMIT') {
      syncStatus.serverDownSince = null   // 서버는 살아 있다 — 무응답이 아니라 사용량 소진으로 알린다
      setError(e.code, `동기화 서버의 오늘 무료 사용량이 소진되었습니다. ${freeLimitResetText(Date.now())}부터 자동으로 다시 동기화합니다.`, 'error')
      return scheduleRetry(Math.min((e.retryAfter ?? Infinity) * 1000 + 5000, FREE_LIMIT_RETRY_MS))
    }
    if (e.status === 429 || e.status >= 500) {
      markServerDown()
      setError(e.code, '서버가 응답하지 않아 잠시 후 다시 시도합니다.', 'error')
      return scheduleRetry(nextBackoff())
    }
    return setError(e.code, e.message, 'error')
  }
  // 네트워크 오류·시간 초과 — 로컬 기능은 그대로, 연결되면 다시 시도
  markServerDown()
  if (e instanceof DOMException && (e.name === 'TimeoutError' || e.name === 'AbortError')) {
    setError('TIMEOUT', '서버가 제때 응답하지 않아 잠시 후 다시 시도합니다.', 'error')
    return scheduleRetry(nextBackoff())
  }
  setError('NETWORK', '서버에 연결할 수 없습니다. 연결되면 자동으로 다시 시도합니다.', 'error')
  scheduleRetry(nextBackoff())
}

function markServerDown(): void {
  syncStatus.serverDownSince ??= Date.now()
}

function setError(code: string, message: string, phase: 'error' | 'blocked', retryAfter?: number): void {
  syncStatus.error = { code, message, retryAfter }
  syncStatus.failingSince ??= Date.now()
  syncStatus.phase = phase
  updateDiag((d) => { d.errors = [...d.errors, { at: Date.now(), code, message }].slice(-10) })
}

function nextBackoff(): number {
  const v = backoff
  backoff = Math.min(backoff * 2, MAX_BACKOFF_MS)
  return v
}

function scheduleRetry(ms: number): void {
  if (retryTimer) clearTimeout(retryTimer)
  retryTimer = setTimeout(() => {
    if (syncStatus.phase === 'blocked') syncStatus.phase = 'idle'
    void syncNow()
  }, ms)
}

// ─────────────────────────────────────────── 로컬 변경 감지

/** 변경 감지를 순서대로 실행한다. 결과: outbox에 새로 넣은 레코드가 있는지 */
function enqueueDiff(keysToScan: string[]): Promise<boolean> {
  const run = diffQueue.then(() => diffKeys(keysToScan)).catch((e) => { console.error('[sync] diff', e); return false })
  diffQueue = run.then(() => undefined)
  return run
}

/**
 * 저장 키의 현재 값을 shadow(마지막으로 동기화된 상태)와 항목별로 비교한다.
 * 실제로 내용이 바뀐 항목만 updatedAt을 새로 찍어 outbox에 넣는다. 저장 버튼이 키 전체를 다시 써도
 * 손대지 않은 항목은 그대로라서, 다른 기기의 동시 편집을 LWW로 덮어쓰지 않는다.
 */
async function diffKeys(keysToScan: string[]): Promise<boolean> {
  if (!cfg || !keys) return false
  // rid 계산(비동기)을 먼저 끝낸다. 아래 비교·기록은 await 없이 한 번에 실행해야
  // 그 사이 끝난 pull/push의 shadow·outbox 기록을 덮어쓰지 않는다(S-2)
  // 기다리는 동안 값이 또 바뀔 수 있으므로, 기다림 없이 한 바퀴를 돌 때까지 반복한다
  // 마지막 바퀴에는 기다림이 없으므로 그때 읽은 값이 곧 현재 값이다 — 다시 파싱하지 않고 아래 비교에 쓴다
  const current = new Map<string, { value: unknown; items: Map<string | null, unknown> }>()
  for (let fetched = true; fetched;) {
    fetched = false
    for (const key of keysToScan) {
      const value = storage.getRaw(key) ?? undefined
      const items = extract(configFor(key), value)
      current.set(key, { value, items })
      for (const id of items.keys()) {
        if (ridCache.has(ridCacheKey(key, id))) continue
        await ridFor(key, id)
        fetched = true
      }
    }
    if (!cfg || !keys) return false
  }

  const shadow = loadShadow()
  const box = outbox()
  const held = heldKeys()
  let queued = false
  let shadowChanged = false

  for (const key of keysToScan) {
    if (held.has(key)) continue
    const { value, items } = current.get(key)!
    const seen = new Set<string>()
    // 정규화는 비용이 있어 필요할 때만 한다 — 항목별로 나눌 수 있으면 그 항목만, 아니면 키 전체를 한 번만
    const itemwise = configFor(key).itemwise === true
    let norm: Map<string | null, string> | null = null
    const normOf = (id: string | null, h: string) => itemwise
      ? normalizedHashOf(key, id, items.get(id))
      : (norm ??= normalizedHashes(key, value)).get(id) ?? h

    for (const [id, data] of items) {
      const rid = ridCache.get(ridCacheKey(key, id))!
      seen.add(rid)
      const h = hashOf(data)
      const s = shadow[rid]
      if (s && !s.d) {
        if (s.h === h) {
          // 이전 버전 shadow에는 정규화 해시가 없다 — 내용이 같을 때 채워 둔다
          if (s.n === undefined) {
            const n = normOf(id, h)
            if (n !== h) { shadow[rid] = { ...s, n }; shadowChanged = true }
          }
          continue
        }
        const n = normOf(id, h)
        if (n === (s.n ?? s.h)) {
          // 표현만 달라졌다(기본값 채움 등). 내용은 같으므로 updatedAt·outbox는 그대로 두고 해시만 맞춘다
          shadow[rid] = { ...s, h, n }
          shadowChanged = true
          continue
        }
        shadow[rid] = { k: key, id, h, n, u: tick(), dv: cfg.deviceId }
      } else {
        shadow[rid] = { k: key, id, h, n: normOf(id, h), u: tick(), dv: cfg.deviceId }
      }
      box.add(rid)
      queued = true
    }
    // shadow에는 있는데 지금 값에 없는 항목 → 삭제
    for (const [rid, s] of Object.entries(shadow)) {
      if (s.k !== key || s.d || seen.has(rid)) continue
      shadow[rid] = { k: key, id: s.id, h: '', u: tick(), dv: cfg.deviceId, d: 1 }
      box.add(rid)
      queued = true
    }
  }
  if (queued || shadowChanged) saveShadow(shadow)
  if (queued) saveOutbox(box)
  return queued
}

/** 저장 키 값의 항목별 정규화 해시 — 리포지토리가 불러올 때와 같은 정규화를 거친 내용의 해시 */
function normalizedHashes(key: string, value: unknown): Map<string | null, string> {
  const out = new Map<string | null, string>()
  const norm = normalizeForSync(key, value)
  if (norm === undefined) return out
  for (const [id, data] of extract(configFor(key), norm)) out.set(id, hashOf(data))
  return out
}

/** 원격 레코드 한 건의 정규화 해시 */
function normalizedHashOf(key: string, id: string | null, data: unknown): string {
  const value = applyChanges(configFor(key), undefined, [{ id, data }])
  return normalizedHashes(key, value).get(id) ?? hashOf(data)
}

function ridCacheKey(key: string, id: string | null): string {
  return `${key}\u0000${id ?? ''}`
}

async function ridFor(key: string, id: string | null): Promise<string> {
  const ck = ridCacheKey(key, id)
  let rid = ridCache.get(ck)
  if (!rid) {
    rid = await recordId(keys!.ridKey, key, id)
    ridCache.set(ck, rid)
  }
  return rid
}

function tick(remote?: number): number {
  const prev = storage.getRaw<number>(K_CLOCK) ?? 0
  const next = remote != null ? Math.max(prev, remote) : Math.max(Date.now(), prev + 1)
  storage.set(K_CLOCK, next)
  return next
}

// ─────────────────────────────────────────── push

async function pushAll(): Promise<void> {
  if (!cfg || !keys) return
  const rids = [...outbox()]
  if (rids.length === 0) return
  beginProgress('push', rids.length)
  try {
    await pushBatches(rids)
  } finally {
    endProgress()
  }
}

async function pushBatches(rids: string[]): Promise<void> {
  // shadow·outbox는 await 없이 다시 읽고 → 고치고 → 저장한다. 보내는 동안 diff가 넣은 레코드를 지우지 않도록(S-2)
  for (let i = 0; i < rids.length; i += PUSH_BATCH) {
    stepProgress(i, rids.length)
    if (!cfg || !keys) return
    const batch = rids.slice(i, i + PUSH_BATCH)
    const plains: PlainRecord[] = []
    const sending: string[] = []
    {
      const shadow = loadShadow()
      const box = outbox()
      let shadowChanged = false
      let boxChanged = false
      // 저장 키는 묶음당 한 번만 파싱한다 (이 블록에는 await가 없어 그사이 값이 바뀌지 않는다)
      const itemsByKey = new Map<string, Map<string | null, unknown>>()
      const itemsOf = (key: string) => {
        let m = itemsByKey.get(key)
        if (!m) itemsByKey.set(key, (m = extract(configFor(key), storage.getRaw(key) ?? undefined)))
        return m
      }
      for (const rid of batch) {
        if (!box.has(rid)) continue   // 그사이 pull에서 LWW로 빠졌다
        const s = shadow[rid]
        if (!s) { box.delete(rid); boxChanged = true; continue }
        let data: unknown | null = null
        if (!s.d) {
          data = itemsOf(s.k).get(s.id) ?? null
          if (data == null) {
            // 기록 이후 사라졌다 → 삭제로 보낸다 (다음 diff도 같은 결론)
            shadow[rid] = { ...s, h: '', d: 1 }
            shadowChanged = true
          }
        }
        const e = shadow[rid]
        plains.push({ v: 1, k: e.k, id: e.id, d: e.d ? null : data, u: e.u, dv: e.dv, del: !!e.d })
        sending.push(rid)
      }
      if (shadowChanged) saveShadow(shadow)
      if (boxChanged) saveOutbox(box)
    }
    if (sending.length === 0) continue

    const records = await Promise.all(sending.map(async (rid, j) => {
      const p = plains[j]
      return { rid, updatedAt: p.u, device: p.dv, deleted: p.del, blob: await seal(keys!.encKey, rid, p) }
    }))
    await request('POST', `/v1/spaces/${cfg.syncId}/push`, { epoch: cursor().epoch, records }, cfg.authToken)

    // 보낸 버전 그대로인 레코드만 뺀다. 보내는 동안 다시 바뀐 레코드는 outbox에 남긴다
    const latest = loadShadow()
    const box = outbox()
    for (const r of records) {
      if (latest[r.rid]?.u === r.updatedAt) box.delete(r.rid)
    }
    saveOutbox(box)
  }
}

// ─────────────────────────────────────────── pull

function anyDirty(): boolean {
  for (const r of reloaders.values()) if (r.isDirty?.()) return true
  return false
}

interface ServerChange { rid: string; seq: number; updatedAt: number; device: string; deleted: boolean; blob: string }
interface ChangesPage { head: number; epoch: number; lastSeq: number; more: boolean; changes: ServerChange[] }
/** 복호화한 수신 레코드 (실패하면 rec = null) */
interface Received { rid: string; rec: PlainRecord | null }

/** 변경분 한 페이지를 받아 복호화한다 */
async function fetchPage(since: number, epoch: number): Promise<{ page: ChangesPage; received: Received[] }> {
  const page = await request<ChangesPage>(
    'GET', `/v1/spaces/${cfg!.syncId}/changes?since=${since}&epoch=${epoch}&limit=500`, undefined, cfg!.authToken
  )
  const encKey = keys!.encKey
  const received = await Promise.all(page.changes.map(async (c) => ({
    rid: c.rid,
    rec: await openSealed<PlainRecord>(encKey, c.rid, c.blob).catch(() => null)
  })))
  return { page, received }
}

/**
 * 받은 레코드를 shadow보다 새로운 것만 저장소에 반영한다. await 없이 한 번에 실행해
 * 그 사이 diff가 기록한 shadow·outbox를 덮어쓰지 않는다(S-2).
 */
function applyReceived(received: Received[], touched: Set<string>): void {
  const shadow = loadShadow()
  const box = outbox()
  const held = heldKeys()
  const parked = loadParked()
  let parkedChanged = false
  const groups = new Map<string, Change[]>()

  for (const { rid, rec } of received) {
    if (!rec) {
      console.warn('[sync] 복호화 실패 — 건너뜀', rid)   // 변조되었거나 다른 키로 쓰인 레코드
      updateDiag((d) => { d.decryptFailed++; d.decryptFailedRids = [...d.decryptFailedRids, rid].slice(-5) })
      continue
    }
    if (!isSyncedKey(rec.k)) {
      // 이 앱 버전이 모르는 저장 키 — 커서는 앞으로 가므로 버리지 않고 보관했다가 앱이 업데이트되면 반영한다(S-7)
      const p = parked[rid]
      if (!p || rec.u > p.u || (rec.u === p.u && rec.dv > p.dv)) { parked[rid] = rec; parkedChanged = true }
      updateDiag((d) => { d.unknownKeys[rec.k] = (d.unknownKeys[rec.k] ?? 0) + 1 })
      continue
    }
    tick(rec.u)
    const s = shadow[rid]
    const newer = !s || rec.u > s.u || (rec.u === s.u && rec.dv > s.dv)
    if (!newer) continue

    // 보류 중인 키는 저장소에 쓰지 않고 shadow만 갱신한다 → '동기화 저장' 때 이 기기 상태가 기준이 된다
    if (!held.has(rec.k)) {
      const list = groups.get(rec.k) ?? []
      list.push({ id: rec.id, data: rec.del ? null : rec.d })
      groups.set(rec.k, list)
    }
    shadow[rid] = rec.del
      ? { k: rec.k, id: rec.id, h: '', u: rec.u, dv: rec.dv, d: 1 }
      : { k: rec.k, id: rec.id, h: hashOf(rec.d), n: normalizedHashOf(rec.k, rec.id, rec.d), u: rec.u, dv: rec.dv }
    box.delete(rid)   // 원격이 더 새롭다 → 보류 중인 로컬 변경은 LWW에서 진다
  }

  if (groups.size) {
    const failed = applyingWrites(() => {
      for (const [key, changes] of groups) {
        const current = storage.getRaw(key) ?? undefined
        const next = applyChanges(configFor(key), current, changes)
        if (next === undefined) storage.remove(key)
        else if (!storage.set(key, next)) return key
        touched.add(key)
      }
      return null
    })
    if (failed) throw new SyncHttpError(0, 'QUOTA', `브라우저 저장 공간이 부족해 '${failed}'를 저장하지 못했습니다.`)
  }
  saveShadow(shadow)
  saveOutbox(box)
  if (parkedChanged) storage.set(K_PARKED, parked)
}

function finishPull(touched: Set<string>): void {
  syncStatus.lastSyncAt = Date.now()
  if (touched.size) {
    const list = [...touched]
    reloadKeys(list)
    storage.set(K_APPLIED, { keys: list, at: Date.now() })
  }
}

async function pullAll(): Promise<void> {
  if (!cfg || !keys) return
  if (anyDirty()) {
    // 저장하지 않은 거래 편집이 있다. 지금 받으면 화면 상태를 다시 읽으며 편집이 사라지므로 미룬다.
    // 저장하면 쓰기 감시 → push → pull 로 이어진다.
    syncStatus.deferred = true
    return
  }
  syncStatus.deferred = false

  const touched = new Set<string>()
  const base = cursor().seq
  beginProgress('pull', 0)
  try {
    for (;;) {
      const cur = cursor()
      const { page, received } = await fetchPage(cur.seq, cur.epoch)
      if (!cfg || !keys) return
      applyReceived(received, touched)
      storage.set(K_CURSOR, { seq: page.lastSeq, epoch: page.epoch, lastSyncAt: Date.now() } satisfies Cursor)
      updateDiag((d) => { d.serverHead = page.head })
      // 커서가 head보다 앞서 있으면(epoch가 바뀐 경우 등) 범위로 셀 수 없다 — 그때는 전체 양을 모르는 채로 둔다
      if (page.head >= base) stepProgress(page.lastSeq - base, page.head - base)
      if (!page.more) break
    }
  } finally {
    endProgress()
  }
  finishPull(touched)
}

/**
 * 서버 데이터로 이 기기를 바꾼다 ('바꾸기' 참여·전체 재동기화).
 * 서버 데이터를 끝까지 받은 뒤에야 로컬을 지우고 한 번에 채운다 — 받는 도중 실패하면 로컬은 그대로다(S-6).
 * keepPending이면 보내지 못한 변경을 교체 직전에 읽어 두었다가 교체 뒤 일반 쓰기로 되돌려 놓는다
 * (같은 동기 구간이라 그 사이 잃을 틈이 없다). 결과: 되돌려 놓은 저장 키
 */
async function replaceFromServer(epoch: number, keepPending: boolean): Promise<string[]> {
  const received: Received[] = []
  let since = 0
  let last: ChangesPage | null = null
  beginProgress('pull', 0)
  try {
    for (;;) {
      const r = await fetchPage(since, epoch)
      if (!cfg || !keys) return []
      received.push(...r.received)
      last = r.page
      since = r.page.lastSeq
      stepProgress(r.page.lastSeq, r.page.head)
      if (!r.page.more) break
    }
  } finally {
    endProgress()
  }

  const page = last!
  const saved = keepPending ? pendingValues() : []
  clearLocalSyncedData()
  const touched = new Set<string>()
  applyReceived(received, touched)
  storage.set(K_CURSOR, { seq: page.lastSeq, epoch: page.epoch, lastSyncAt: Date.now() } satisfies Cursor)
  updateDiag((d) => { d.serverHead = page.head })

  // 일반 쓰기로 되돌려 놓으면 쓰기 감시가 updatedAt을 새로 찍어 outbox에 넣는다
  const byKey = new Map<string, Change[]>()
  for (const s of saved) byKey.set(s.k, [...(byKey.get(s.k) ?? []), { id: s.id, data: s.data }])
  for (const [key, changes] of byKey) {
    const current = storage.getRaw(key) ?? undefined
    const next = applyChanges(configFor(key), current, changes)
    if (next === undefined) storage.remove(key)
    else storage.set(key, next)
  }

  syncStatus.deferred = false
  finishPull(touched)
  reloadKeys(syncedKeys())   // 서버에 없는 키도 비워진 상태로 다시 읽는다
  return [...byKey.keys()]
}

/** 보내지 못한 변경의 지금 값 (삭제는 data = null) */
function pendingValues(): Array<{ k: string; id: string | null; data: unknown | null }> {
  const shadow = loadShadow()
  const out: Array<{ k: string; id: string | null; data: unknown | null }> = []
  for (const rid of outbox()) {
    const s = shadow[rid]
    if (!s) continue
    const value = storage.getRaw(s.k) ?? undefined
    out.push({ k: s.k, id: s.id, data: s.d ? null : (extract(configFor(s.k), value).get(s.id) ?? null) })
  }
  return out
}

/** 보관해 둔 모르는 키의 레코드 중 이제 아는 키가 된 것을 반영한다 (앱 업데이트 뒤 시작할 때) */
function applyParked(): void {
  const parked = loadParked()
  const ready = Object.entries(parked).filter(([, rec]) => isSyncedKey(rec.k))
  if (ready.length === 0) return
  const touched = new Set<string>()
  applyReceived(ready.map(([rid, rec]) => ({ rid, rec })), touched)
  const rest = loadParked()
  for (const [rid] of ready) delete rest[rid]
  storage.set(K_PARKED, rest)
  finishPull(touched)
}

function reloadKeys(list: string[]): void {
  for (const key of list) {
    const r = reloaders.get(key)
    try {
      if (r) r.reload()
      else reloadRepository(key)
    } catch (e) {
      console.error('[sync] reload', key, e)
    }
  }
}

// ─────────────────────────────────────────── 전체 재동기화 (7.5)

async function startResync(reason: ResyncReason, epoch: number): Promise<void> {
  const pending = outbox().size
  if (reason === 'EPOCH_CHANGED' && pending > 0) {
    // 서버가 과거 시점으로 복원됐다. 미반영 변경을 자동으로 다시 올리면 복원 의도와 충돌할 수 있어 사용자에게 묻는다.
    syncStatus.resync = { reason, pending, epoch }
    syncStatus.phase = 'blocked'
    return
  }
  await fullResync(epoch, reason !== 'EPOCH_CHANGED')
}

/** 사용자 선택 후 재동기화 진행. 'export'는 호출 전에 화면에서 JSON 내보내기를 끝낸 상태여야 한다. */
export async function resolveResync(): Promise<void> {
  const r = syncStatus.resync
  if (!r) return
  syncStatus.resync = null
  await withLock(async () => {
    try {
      await fullResync(r.epoch, false)
    } catch (e) {
      await handleError(e)
    }
  })
}

async function fullResync(epoch: number, keepPending: boolean): Promise<void> {
  if (!cfg || !keys) return
  if (anyDirty()) {
    syncStatus.deferred = true
    setError('RESYNC_DEFERRED', '서버와 다시 맞춰야 합니다. 저장하지 않은 거래 편집을 먼저 저장하세요.', 'error')
    return
  }
  await diffQueue
  const restored = await replaceFromServer(epoch, keepPending)
  if (restored.length) {
    await enqueueDiff(restored)
    await pushAll()
  }
  syncStatus.phase = 'idle'
  syncStatus.error = null
  syncStatus.serverDownSince = null
  syncStatus.failingSince = null
}

/** 동기화 대상 데이터와 shadow/outbox를 비운다 (미러 행 등 동기화 제외 항목은 남는다) */
function clearLocalSyncedData(): void {
  const held = heldKeys()
  applyingWrites(() => {
    for (const key of syncedKeys()) {
      if (held.has(key)) continue
      const current = storage.getRaw(key) ?? undefined
      if (current === undefined) continue
      const next = clearSynced(configFor(key), current)
      if (next === undefined) storage.remove(key)
      else storage.set(key, next)
    }
  })
  storage.set(K_SHADOW, {})
  storage.set(K_OUTBOX, [])
  ridCache.clear()
}

/**
 * S-1 복구 — 예전 버전은 값이 없는 기기에서 배열 키(정기 거래·분류 규칙·저축 목표)를 doc으로 잘못 판정해
 * 받은 레코드 하나(객체)로 키 전체를 덮어썼다. 배열이어야 할 키에 배열이 아닌 값이 있으면 비우고,
 * 그 키의 shadow·outbox를 지운 뒤 커서를 처음으로 돌려 서버에서 다시 받는다.
 * 다른 키의 레코드는 shadow보다 새롭지 않아 건너뛰므로 다시 반영되지 않는다.
 */
function repairBrokenCollections(): string[] {
  const held = heldKeys()
  const broken = syncedKeys().filter((key) => {
    const conf = configFor(key)
    const value = storage.getRaw(key)
    return conf.mode === 'collection' && !conf.path && !held.has(key) && value != null && !Array.isArray(value)
  })
  if (broken.length === 0) return broken

  console.warn('[sync] 손상된 저장 키를 서버에서 다시 받습니다', broken)
  const shadow = loadShadow()
  const box = outbox()
  for (const [rid, s] of Object.entries(shadow)) {
    if (!broken.includes(s.k)) continue
    delete shadow[rid]
    box.delete(rid)
  }
  applyingWrites(() => { for (const key of broken) storage.set(key, []) })
  saveShadow(shadow)
  saveOutbox(box)
  storage.set(K_CURSOR, { ...cursor(), seq: 0 } satisfies Cursor)
  reloadKeys(broken)
  return broken
}

// ─────────────────────────────────────────── 진단 (설정 > 동기화 진단)

export interface PendingItem {
  rid: string
  key: string
  /** 항목 식별자 (doc 모드는 null) */
  id: string | null
  /** 화면 표시용 짧은 설명 */
  title: string
  deleted: boolean
  updatedAt: number
}

export interface SyncDiagnostics {
  syncId: string
  deviceId: string
  cursor: Cursor
  serverHead: number | null
  pending: PendingItem[]
  held: string[]
  /** 저장 키별 동기화된 항목 수 (삭제 표시 제외) */
  recordsByKey: Record<string, number>
  decryptFailed: number
  decryptFailedRids: string[]
  unknownKeys: Record<string, number>
  errors: DiagLog['errors']
}

/** 진단 정보를 모은다. 접속키·암호 키는 넣지 않는다. 동기화를 쓰지 않으면 null */
export function syncDiagnostics(): SyncDiagnostics | null {
  if (!cfg) return null
  const shadow = loadShadow()
  const pending: PendingItem[] = []
  // 저장 키마다 한 번만 읽어 항목 표로 만든다. 예전에는 보내지 않은 항목마다 그 키 전체(거래 수만 건)를
  // 다시 파싱해 (보내지 않은 항목 수 × 전체 거래 수) 설정 화면에 들어올 때 몇 초씩 멈췄다.
  const itemsByKey = new Map<string, Map<string | null, unknown>>()
  const itemsOf = (key: string) => {
    let m = itemsByKey.get(key)
    if (!m) { m = extract(configFor(key), storage.getRaw(key) ?? undefined); itemsByKey.set(key, m) }
    return m
  }
  for (const rid of outbox()) {
    const s = shadow[rid]
    if (!s) continue
    let data: unknown = null
    if (!s.d) data = itemsOf(s.k).get(s.id) ?? null
    pending.push({ rid, key: s.k, id: s.id, title: describeItem(s.k, s.id, data), deleted: !!s.d, updatedAt: s.u })
  }
  pending.sort((a, b) => b.updatedAt - a.updatedAt)
  const recordsByKey: Record<string, number> = {}
  for (const s of Object.values(shadow)) if (!s.d) recordsByKey[s.k] = (recordsByKey[s.k] ?? 0) + 1
  const d = loadDiag()
  return {
    syncId: cfg.syncId, deviceId: cfg.deviceId, cursor: cursor(), serverHead: d.serverHead,
    pending, held: [...heldKeys()], recordsByKey,
    decryptFailed: d.decryptFailed, decryptFailedRids: d.decryptFailedRids, unknownKeys: d.unknownKeys, errors: d.errors
  }
}

/** 항목 한 건을 사람이 알아볼 수 있게 줄인다 (거래: 날짜·내용·금액, 그 밖: 이름·제목) */
export function describeItem(key: string, id: string | null, data: unknown): string {
  if (data && typeof data === 'object') {
    const o = data as Record<string, unknown>
    if (typeof o.description === 'string' && typeof o.amount === 'number') {
      const date = typeof o.date === 'string' ? o.date.slice(0, 10) : ''
      return [date, o.description, `${o.amount.toLocaleString('ko-KR')}원`].filter(Boolean).join(' · ')
    }
    for (const f of ['name', 'title', 'label', 'keyword', 'memo']) {
      const v = o[f]
      if (typeof v === 'string' && v.trim()) return v.trim().slice(0, 60)
    }
  }
  if (id == null) return '전체'
  return id
}

/** 진단 기록(복호화 실패·모르는 키·오류 목록)을 비운다. 서버 head는 기록이 아니라 상태라 남긴다 */
export function clearDiagnostics(): void {
  updateDiag((d) => Object.assign(d, emptyDiag(), { serverHead: d.serverHead }))
}

/**
 * 서버에서 전체 다시 받기 — 커서를 처음으로 돌리고 서버 데이터로 다시 채운다.
 * 보내지 않은 이 기기의 변경은 보관했다가 다시 올린다 (재동기화 GC_PASSED와 같은 경로).
 */
export async function forceFullResync(): Promise<void> {
  if (!cfg || !keys) return
  await withLock(async () => {
    syncStatus.phase = 'syncing'
    try {
      await diffQueue
      await fullResync(cursor().epoch, true)
    } catch (e) {
      await handleError(e)
    } finally {
      syncStatus.pending = outbox().size
    }
  })
}

function emptyDiag(): DiagLog {
  return { serverHead: null, decryptFailed: 0, decryptFailedRids: [], unknownKeys: {}, errors: [] }
}
function loadDiag(): DiagLog {
  return { ...emptyDiag(), ...(storage.getRaw<Partial<DiagLog>>(K_DIAG) ?? {}) }
}
function updateDiag(fn: (d: DiagLog) => void): void {
  if (!cfg) return
  const d = loadDiag()
  fn(d)
  storage.set(K_DIAG, d)
}

// ─────────────────────────────────────────── 저장 헬퍼

function cursor(): Cursor {
  return storage.getRaw<Cursor>(K_CURSOR) ?? { seq: 0, epoch: 1, lastSyncAt: null }
}
function loadParked(): Record<string, PlainRecord> {
  return storage.getRaw<Record<string, PlainRecord>>(K_PARKED) ?? {}
}
function loadShadow(): Shadow {
  return storage.getRaw<Shadow>(K_SHADOW) ?? {}
}
function saveShadow(s: Shadow): void {
  if (!storage.set(K_SHADOW, s)) throw new SyncHttpError(0, 'QUOTA', '브라우저 저장 공간이 부족해 동기화 상태를 저장하지 못했습니다.')
}
function heldKeys(): Set<string> {
  return new Set(storage.getRaw<string[]>(K_HELD) ?? [])
}
function saveHeld(h: Set<string>): void {
  if (h.size) storage.set(K_HELD, [...h])
  else storage.remove(K_HELD)
  syncStatus.held = [...h]
}
function outbox(): Set<string> {
  return new Set(storage.getRaw<string[]>(K_OUTBOX) ?? [])
}
function saveOutbox(b: Set<string>): void {
  storage.set(K_OUTBOX, [...b])
  syncStatus.pending = b.size
}

function assertApi(): void {
  if (!apiBase) throw new Error('동기화 서버 주소(NUXT_PUBLIC_SYNC_API)가 설정되지 않았습니다.')
}

async function request<T = unknown>(method: string, path: string, body: unknown, token: string | null): Promise<T> {
  const headers: Record<string, string> = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (token) headers.Authorization = `Bearer ${token}`
  const res = await fetch(apiBase + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store',
    signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(REQUEST_TIMEOUT_MS) : undefined
  })
  if (res.status === 204) return undefined as T
  const data = await res.json().catch(() => ({})) as Record<string, any>
  if (!res.ok) {
    throw new SyncHttpError(res.status, data.code ?? 'HTTP_' + res.status, data.message ?? '요청 실패', data.reason, data.epoch, data.retryAfter)
  }
  return data as T
}

export { SyncHttpError }

/** 단위 테스트 전용 — 브라우저 키 저장소(IndexedDB) 없이 엔진 상태를 직접 채우고 내부 단계를 부른다 */
export const __testing = {
  setRuntime(api: string, c: SyncConfig, k: { encKey: CryptoKey; ridKey: CryptoKey; accessKey: string }): void {
    apiBase = api
    cfg = c
    keys = k
    ridCache.clear()
    storage.set(K_CONFIG, c)
  },
  diff: (list: string[]) => enqueueDiff(list),
  pushAll,
  pullAll,
  repairBrokenCollections,
  applyParked,
  replaceFromServer,
  fullResync,
  syncNow,
  parked: () => loadParked(),
  outbox: () => [...outbox()],
  shadow: () => loadShadow(),
  ridFor
}
