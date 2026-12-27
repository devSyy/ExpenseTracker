import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isFreeLimitError, secondsUntilReset } from '../sync/src/freeLimit.ts'
import { SYNC_ISSUE_GRACE_MS, freeLimitResetText, syncIssue, type SyncIssueInput } from '../utils/syncIssue.ts'

const T = 1_000_000
const LATER = T + SYNC_ISSUE_GRACE_MS
const base: SyncIssueInput = { configured: true, error: null, resync: null, serverDownSince: null, failingSince: null }
const err = (code: string) => ({ error: { code, message: `${code} 설명` }, failingSince: T })

test('정상이거나 동기화를 쓰지 않으면 알리지 않는다', () => {
  assert.equal(syncIssue(base, LATER), null)
  assert.equal(syncIssue({ ...base, ...err('UNAUTHORIZED'), configured: false }, LATER), null)
})

test('서버 무응답은 유예 시간이 지나야 알리고, 오프라인이면 문구가 다르다', () => {
  const s = { ...base, ...err('NETWORK'), serverDownSince: T }
  assert.equal(syncIssue(s, LATER - 1), null)
  assert.match(syncIssue(s, LATER)!.title, /서버가 응답하지 않아/)
  assert.match(syncIssue(s, LATER, false)!.title, /인터넷 연결이 끊겨/)
})

test('사용자가 조치해야 하는 오류는 바로 알리고 설정으로 안내한다', () => {
  for (const code of ['UNAUTHORIZED', 'KEYS_MISSING', 'CLOCK_SKEW']) {
    assert.equal(syncIssue({ ...base, ...err(code) }, T)?.needsSettings, true, code)
  }
})

test('서버 복원으로 멈추면 사라질 변경 건수를 바로 알린다', () => {
  assert.match(syncIssue({ ...base, resync: { pending: 3, epoch: 2 } }, T)!.guide, /3건/)
})

test('그 밖의 오류는 유예 후 엔진의 설명을 보여 준다', () => {
  const s = { ...base, ...err('QUOTA') }
  assert.equal(syncIssue(s, LATER - 1), null)
  assert.equal(syncIssue(s, LATER)!.guide, 'QUOTA 설명')
})

test('원인이 바뀌면 식별자가 달라져 닫은 알림이 다시 뜬다', () => {
  const down = syncIssue({ ...base, ...err('NETWORK'), serverDownSince: T }, LATER)!
  const revoked = syncIssue({ ...base, ...err('UNAUTHORIZED') }, LATER)!
  assert.notEqual(down.id, revoked.id)
})

test('무료 사용량 소진은 바로 알리고, 초기화 시각을 기기 시간대로 안내한다', () => {
  const issue = syncIssue({ ...base, ...err('FREE_LIMIT') }, T)!
  assert.match(issue.title, /무료 사용량이 소진/)
  assert.match(issue.guide, /부터 자동으로 다시 동기화/)
  // 00:00 UTC = 한국 오전 9시
  assert.equal(freeLimitResetText(Date.parse('2026-12-27T22:00:00+09:00'), 'Asia/Seoul'), '내일 오전 9시')
  assert.equal(freeLimitResetText(Date.parse('2026-12-28T08:00:00+09:00'), 'Asia/Seoul'), '오늘 오전 9시')
  assert.equal(freeLimitResetText(Date.parse('2026-12-28T00:00:00Z'), 'Asia/Kolkata'), '내일 오전 5시 30분')
})

test('서버: D1 일일 한도 오류만 무료 사용량 소진으로 본다', () => {
  const msg = "D1_ERROR: Your account has exceeded D1's free tier daily row read limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue."
  assert.equal(isFreeLimitError(new Error(msg)), true)
  assert.equal(isFreeLimitError(new Error('D1_ERROR', { cause: new Error(msg) })), true)
  assert.equal(isFreeLimitError(new Error('D1_ERROR: no such table: spaces')), false)
  assert.equal(secondsUntilReset(Date.parse('2026-12-27T23:59:00Z')), 60)
})
