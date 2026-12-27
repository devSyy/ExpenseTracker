// 기기 동기화가 안 되고 있는 이유 → 상단 백업 경고(SyncServerAlert)에 보여 줄 내용.
// 저절로 풀릴 수 있는 문제는 GRACE_MS 넘게 이어질 때만, 사용자가 조치해야 풀리는 문제는 바로 알린다.

export const SYNC_ISSUE_GRACE_MS = 30_000

/**
 * 서버 무료 사용량이 다시 채워지는 시각(다음 00:00 UTC)을 이 기기의 시간대로 — 한국이면 '오늘/내일 오전 9시'
 */
export function freeLimitResetText(now: number, timeZone?: string): string {
  const DAY = 24 * 60 * 60 * 1000
  const reset = (Math.floor(now / DAY) + 1) * DAY
  // '오전/오후' 표기는 브라우저 언어 데이터에 따라 'AM'으로 나오기도 해서 직접 붙인다
  const parts = (t: number) => Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone, day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' })
      .formatToParts(t).map((x) => [x.type, Number(x.value)])
  )
  const r = parts(reset)
  const time = `${r.hour < 12 ? '오전' : '오후'} ${r.hour % 12 || 12}시${r.minute ? ` ${r.minute}분` : ''}`
  return `${r.day === parts(now).day ? '오늘' : '내일'} ${time}`
}

export interface SyncIssueInput {
  configured: boolean
  error: null | { code: string; message: string }
  resync: null | { pending: number; epoch: number }
  serverDownSince: number | null
  failingSince: number | null
}

export interface SyncIssue {
  /** '닫기'를 이번 문제에만 적용하기 위한 식별자 — 원인이 바뀌거나 복구 후 다시 막히면 달라진다 */
  id: string
  title: string
  /** 다시 동기화하려면 무엇을 해야 하는지 */
  guide: string
  /** 설정 › 기기 동기화에서 조치해야 하는가 */
  needsSettings: boolean
}

/** 저절로 풀리지 않는 오류 */
const ACTION_REQUIRED: Record<string, { title: string; guide: string }> = {
  UNAUTHORIZED: {
    title: '접속 정보가 더 이상 맞지 않아 동기화할 수 없습니다.',
    guide: '백업한 뒤 설정에서 이 기기를 해제하고 다시 참여하세요.'
  },
  KEYS_MISSING: {
    title: '이 기기의 접속 정보가 지워져 동기화할 수 없습니다.',
    guide: '백업한 뒤 설정에서 접속ID와 접속키로 다시 참여하세요.'
  },
  CLOCK_SKEW: {
    title: '기기 시계가 실제 시각과 크게 달라 동기화할 수 없습니다.',
    guide: '시계를 맞춘 뒤 설정에서 [동기화]를 누르세요.'
  }
}

export function syncIssue(s: SyncIssueInput, now: number, online = true): SyncIssue | null {
  if (!s.configured) return null

  if (s.resync) {
    return {
      id: `resync:${s.resync.epoch}`,
      title: '서버 데이터가 이전 시점으로 복원되어 동기화가 멈췄습니다.',
      guide: `다시 맞추면 이 기기에서 보내지 않은 변경 ${s.resync.pending}건이 사라지므로, 먼저 백업한 뒤 설정에서 진행하세요.`,
      needsSettings: true
    }
  }

  const code = s.error?.code ?? ''
  if (Object.hasOwn(ACTION_REQUIRED, code)) {
    return { id: `${code}:${s.failingSince}`, ...ACTION_REQUIRED[code], needsSettings: true }
  }

  if (code === 'FREE_LIMIT') {
    return {
      id: `${code}:${s.failingSince}`,
      title: '동기화 서버의 오늘 무료 사용량이 소진되어 동기화할 수 없습니다.',
      guide: `${freeLimitResetText(now)}부터 자동으로 다시 동기화합니다.`,
      needsSettings: false
    }
  }

  if (s.serverDownSince !== null) {
    if (now - s.serverDownSince < SYNC_ISSUE_GRACE_MS) return null
    return {
      id: `server:${s.serverDownSince}`,
      title: online
        ? '동기화 서버가 응답하지 않아 다른 기기와 동기화되지 않고 있습니다.'
        : '인터넷 연결이 끊겨 다른 기기와 동기화되지 않고 있습니다.',
      guide: '연결되면 자동으로 다시 동기화합니다.',
      needsSettings: false
    }
  }

  // 그 밖의 오류(요청 제한·저장 공간 부족·저장하지 않은 편집 등)는 엔진이 만든 설명을 그대로 보여 준다
  if (!s.error || s.failingSince === null || now - s.failingSince < SYNC_ISSUE_GRACE_MS) return null
  return {
    id: `${code}:${s.failingSince}`,
    title: '다른 기기와 동기화되지 않고 있습니다.',
    guide: s.error.message,
    needsSettings: true
  }
}
