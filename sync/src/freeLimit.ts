// D1 무료 요금제의 일일 한도 초과 판별. 한도는 매일 00:00 UTC(한국 오전 9시)에 초기화된다.
// D1 오류 예: "D1_ERROR: Your account has exceeded D1's free tier daily row read limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue."

const DAY_MS = 24 * 60 * 60 * 1000

export function isFreeLimitError(e: unknown): boolean {
  if (!(e instanceof Error)) return false
  return /exceeded\b.*\bdaily\b.*\blimit/i.test(e.message) || isFreeLimitError(e.cause)
}

/** 다음 초기화(00:00 UTC)까지 남은 초 */
export function secondsUntilReset(now: number): number {
  return Math.ceil((DAY_MS - (now % DAY_MS)) / 1000)
}
