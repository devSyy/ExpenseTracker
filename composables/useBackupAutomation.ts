// 백업 자동화 — 리마인더 상태 + 폴더 자동 백업.
// 상태는 모듈 단위로 공유한다(레이아웃 배너와 설정 패널이 같은 값을 본다).
import { computed, ref, watch } from 'vue'
import { useExpenses } from '~/composables/useExpenses'
import { exportAll } from '~/utils/backup'
import { readBackupMeta, writeBackupMeta, reminderState, daysSince, type BackupMeta } from '~/utils/backupMeta'
import * as ab from '~/utils/autoBackup'
import { onStorageWrite, APP_STORAGE_KEYS } from '~/utils/storage'
import { BACKUP_META_KEY } from '~/utils/backupMeta'

const meta = ref<BackupMeta>(readBackupMeta())
const supported = ref(false)
const perm = ref<ab.Perm | 'none'>('none') // none = 폴더 미연결
const busy = ref(false)
const message = ref<{ kind: 'ok' | 'err'; text: string } | null>(null)
const tick = ref(0) // 날짜가 바뀌어도 reminder가 다시 계산되게

// ── 데이터 변경 감지 → 백업 알림창 ──
// 마지막 백업 이후 데이터가 바뀌면 changedAt(ms)이 찍히고, 알림창은 닫기 전까지 노출된다.
// 닫으면 다음 변경이 생길 때까지 숨긴다. 백업(수동·자동)이 끝나면 자동으로 해제된다.
// 보기 설정(컬럼 표시)은 백업이 필요한 데이터가 아니라서 제외한다.
const VIEW_ONLY_KEYS = new Set(['expense:txTableView:v1', 'expense:menuVisibility:v1'])
const DATA_KEYS = new Set<string>((APP_STORAGE_KEYS as readonly string[]).filter((k) => !VIEW_ONLY_KEYS.has(k)))
const changedAt = ref(0)
const changeDismissed = ref(false)
let trackingStarted = false

function markChanged() { changedAt.value = Date.now(); changeDismissed.value = false }

function setMsg(kind: 'ok' | 'err', text: string) { message.value = { kind, text } }

export function useBackupAutomation() {
  const { transactions, exportSnapshot, saveToStorage, unsavedChanges } = useExpenses()

  function reload() { meta.value = readBackupMeta(); tick.value++ }
  function update(patch: Partial<BackupMeta>) { meta.value = writeBackupMeta(patch) }

  const hasData = computed(() => transactions.value.length > 0)
  const reminder = computed(() => { tick.value; return reminderState(meta.value, hasData.value) })
  const lastBackupDays = computed(() => { tick.value; return daysSince(meta.value.lastBackupAt) })
  const needsPermission = computed(() => meta.value.autoEnabled && perm.value === 'prompt')

  /** 레이아웃 마운트 시 한 번 호출 — 초기 로딩 쓰기는 지나간 뒤에 구독하므로 시작하자마자 알림이 뜨지 않는다 */
  function startChangeTracking() {
    if (trackingStarted || typeof window === 'undefined') return
    trackingStarted = true
    onStorageWrite((key) => {
      if (DATA_KEYS.has(key)) { markChanged(); return }
      if (key === BACKUP_META_KEY) {
        // 백업이 기록되면(수동 내려받기·폴더 백업) 그 시각 이후의 변경만 남긴다
        reload()
        const t = new Date(meta.value.lastBackupAt).getTime()
        if (changedAt.value > 0 && Number.isFinite(t) && t >= changedAt.value) changedAt.value = 0
      }
    })
    // 거래는 명시 저장이라 저장 전 편집은 저장소에 안 닿는다 — 미저장 변경 시작 시점에도 알린다
    watch(unsavedChanges, (v) => { if (v) markChanged() })
  }
  const changeAlert = computed(() => changedAt.value > 0 && !changeDismissed.value)
  function dismissChangeAlert() { changeDismissed.value = true }

  function snoozeToday() { update({ snoozedAt: new Date().toISOString() }) }

  async function refreshPermission() {
    supported.value = ab.isSupported()
    if (!supported.value) { perm.value = 'none'; return }
    const h = await ab.getFolder()
    perm.value = h ? await ab.permission(h) : 'none'
  }

  function buildJson(): string {
    if (unsavedChanges.value) saveToStorage()
    return JSON.stringify(exportAll(exportSnapshot()))
  }

  /** 폴더에 지금 백업. 권한이 없으면 실패(자동 호출) — 사용자 클릭에서 부르면 권한을 다시 묻는다 */
  async function backupNow(opts: { interactive?: boolean } = {}): Promise<boolean> {
    if (busy.value) return false
    const h = await ab.getFolder()
    if (!h) { if (opts.interactive) setMsg('err', '연결된 폴더가 없습니다'); return false }
    let p = await ab.permission(h)
    if (p !== 'granted' && opts.interactive) p = (await ab.askPermission(h)) ? 'granted' : 'denied'
    perm.value = p
    if (p !== 'granted') { if (opts.interactive) setMsg('err', '폴더 접근 권한이 거부되었습니다'); return false }
    busy.value = true
    try {
      const name = await ab.writeBackup(h, buildJson(), meta.value.keepFiles)
      const now = new Date().toISOString()
      update({ lastBackupAt: now, lastAutoAt: now, snoozedAt: '' })
      setMsg('ok', `${meta.value.folderName}/${name} 저장 완료`)
      return true
    } catch (e) {
      setMsg('err', `자동 백업 실패: ${(e as Error).message}`)
      return false
    } finally { busy.value = false }
  }

  async function connectFolder(): Promise<void> {
    try {
      const { name } = await ab.pickFolder()
      update({ folderName: name, autoEnabled: true })
      perm.value = 'granted'
      setMsg('ok', `"${name}" 폴더를 연결했습니다`)
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setMsg('err', `폴더 연결 실패: ${(e as Error).message}`)
    }
  }

  async function disconnectFolder() {
    await ab.forgetFolder()
    update({ folderName: '', autoEnabled: false })
    perm.value = 'none'
    setMsg('ok', '폴더 연결을 해제했습니다')
  }

  async function grantPermission() {
    const h = await ab.getFolder()
    if (!h) return
    perm.value = (await ab.askPermission(h)) ? 'granted' : 'denied'
    if (perm.value === 'granted') await backupNow()
  }

  /** 앱 시작·탭 복귀 시 호출 — 간격이 지났고 권한이 살아 있으면 조용히 백업 */
  async function maybeAutoBackup() {
    reload()
    await refreshPermission()
    const m = meta.value
    if (!m.autoEnabled || !hasData.value || perm.value !== 'granted') return
    const d = daysSince(m.lastAutoAt)
    if (d === null || d >= Math.max(1, m.autoIntervalDays)) await backupNow()
  }

  return {
    changeAlert, startChangeTracking, dismissChangeAlert,
    meta, supported, perm, busy, message, reminder, lastBackupDays, needsPermission, hasData,
    update, reload, snoozeToday, refreshPermission, backupNow, connectFolder, disconnectFolder, grantPermission, maybeAutoBackup
  }
}
