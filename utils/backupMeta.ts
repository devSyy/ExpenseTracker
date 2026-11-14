// 백업 메타 — 마지막 백업 시각과 리마인더/자동 백업 설정.
// APP_STORAGE_KEYS에 넣지 않는다: 백업 파일에 들어갈 데이터가 아니라 "이 브라우저의" 설정이기 때문이다.
import { storage } from './storage'
import { formatDate } from './format'

export const BACKUP_META_KEY = 'backup:meta:v1'

export interface BackupMeta {
  /** 마지막 백업(수동 내려받기 또는 자동 백업) 시각 ISO */
  lastBackupAt: string
  /** 마지막 자동(폴더) 백업 시각 ISO */
  lastAutoAt: string
  /** N일 넘게 백업이 없으면 알림. 0이면 알림 끔 */
  remindDays: number
  /** 폴더 자동 백업 사용 여부 */
  autoEnabled: boolean
  /** 자동 백업 간격(일) */
  autoIntervalDays: number
  /** 폴더에 남겨 둘 자동 백업 파일 수 */
  keepFiles: number
  /** 연결된 폴더 이름(표시용) — 핸들 자체는 IndexedDB에 있다 */
  folderName: string
  /** 사용자가 알림을 닫은 시각(같은 날 다시 띄우지 않는다) */
  snoozedAt: string
}

export const defaultBackupMeta = (): BackupMeta => ({
  lastBackupAt: '', lastAutoAt: '', remindDays: 7, autoEnabled: false, autoIntervalDays: 1, keepFiles: 14, folderName: '', snoozedAt: ''
})

export function readBackupMeta(): BackupMeta {
  const raw = storage.getRaw<Partial<BackupMeta>>(BACKUP_META_KEY)
  return { ...defaultBackupMeta(), ...(raw && typeof raw === 'object' ? raw : {}) }
}

export function writeBackupMeta(patch: Partial<BackupMeta>): BackupMeta {
  const next = { ...readBackupMeta(), ...patch }
  storage.set(BACKUP_META_KEY, next)
  return next
}

export function daysSince(iso: string, now = new Date()): number | null {
  if (!iso) return null
  const t = new Date(iso).getTime()
  if (!Number.isFinite(t)) return null
  return Math.floor((now.getTime() - t) / 86_400_000)
}

/** ISO 시각이 now와 같은 로컬 날짜인지 — toISOString(UTC)로 비교하면 한국에서는 오전 9시에 날짜가 바뀐다 */
export function sameLocalDay(iso: string, now = new Date()): boolean {
  const d = new Date(iso)
  return Number.isFinite(d.getTime()) && formatDate(d) === formatDate(now)
}

export type ReminderState = 'none' | 'never' | 'stale'
/** 알림을 띄워야 하는지 — 데이터가 있고, 백업이 없거나 오래됐고, 오늘 닫지 않았을 때 */
export function reminderState(meta: BackupMeta, hasData: boolean, now = new Date()): ReminderState {
  if (!hasData || meta.remindDays <= 0) return 'none'
  if (meta.snoozedAt && sameLocalDay(meta.snoozedAt, now)) return 'none'
  const d = daysSince(meta.lastBackupAt, now)
  if (d === null) return 'never'
  return d >= meta.remindDays ? 'stale' : 'none'
}
