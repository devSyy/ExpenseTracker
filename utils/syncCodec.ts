// 접속ID / 접속키 형식 처리 (설계서 4.1)
//
// - 문자 집합: Crockford base32 (0/O, 1/I/L, U 혼동 문자 제외)
// - 접속ID: 'ET' + 8자 (40bit, 비밀값 아님). 표시 ET-XXXX-XXXX
// - 접속키: 데이터 23자(약 115bit) + 체크 문자 1자. 표시 4자 × 6그룹
//   체크 문자 = SHA-256(데이터 23자)의 첫 5bit → 오타를 서버 호출 전에 대부분 감지(약 31/32)

export const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const ID_BODY = 8
const KEY_DATA = 23

export const ID_RE = /^ET[0-9A-HJKMNP-TV-Z]{8}$/
const KEY_RE = /^[0-9A-HJKMNP-TV-Z]{24}$/

function randomChars(n: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(n))
  let s = ''
  for (const b of bytes) s += ALPHABET[b & 31] // 256 % 32 == 0 → 균등 분포
  return s
}

/** 입력 정규화: 대문자, 구분자 제거, 혼동 문자 치환(O→0, I/L→1) */
export function normalizeCode(s: string): string {
  return s
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
}

async function checkChar(data: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data))
  return ALPHABET[new Uint8Array(buf)[0] >> 3]
}

export function generateAccessId(): string {
  return 'ET' + randomChars(ID_BODY)
}

export async function generateAccessKey(): Promise<string> {
  const data = randomChars(KEY_DATA)
  return data + (await checkChar(data))
}

export function normalizeAccessId(input: string): string | null {
  let s = normalizeCode(input)
  if (!s.startsWith('ET') && s.length === ID_BODY) s = 'ET' + s
  return ID_RE.test(s) ? s : null
}

export type KeyCheck = { ok: true; key: string } | { ok: false; reason: 'length' | 'chars' | 'checksum' }

export async function validateAccessKey(input: string): Promise<KeyCheck> {
  const s = normalizeCode(input)
  if (s.length !== KEY_DATA + 1) return { ok: false, reason: 'length' }
  if (!KEY_RE.test(s)) return { ok: false, reason: 'chars' }
  const expected = await checkChar(s.slice(0, KEY_DATA))
  return expected === s[KEY_DATA] ? { ok: true, key: s } : { ok: false, reason: 'checksum' }
}

export function formatAccessId(id: string): string {
  return `${id.slice(0, 2)}-${id.slice(2, 6)}-${id.slice(6, 10)}`
}

export function formatAccessKey(key: string): string {
  return key.match(/.{1,4}/g)?.join('-') ?? key
}

/**
 * 접속 QR에 담는 링크. 비밀값은 URL fragment(#)에 넣는다 — fragment는 서버로 전송되지 않는다.
 * 폰 기본 카메라로 찍으면 브라우저가 열리고, 앱이 fragment를 읽어 참여 화면을 채운 뒤 주소에서 지운다.
 */
export function buildJoinLink(base: string, id: string, key: string): string {
  return `${base.replace(/#.*$/, '')}#join=${id}.${key}`
}

/** location.hash에서 참여 정보를 꺼낸다. 형식이 맞지 않으면 null */
export function parseJoinHash(hash: string): { id: string; key: string } | null {
  const m = /(?:^#|&)join=([^&]+)/.exec(hash)
  if (!m) return null
  const [rawId, rawKey] = decodeURIComponent(m[1]).split('.')
  if (!rawId || !rawKey) return null
  const id = normalizeAccessId(rawId)
  if (!id) return null
  return { id, key: normalizeCode(rawKey) }
}

// ─────────────────────────────────────────── 입력 중 자동 서식 (하이픈 자동 삽입)

/**
 * 입력값을 표시 형식으로.
 * - 접속ID: 항상 'ET-XXXX-XXXX'. ET를 치지 않아도 앞에 붙인다(added = 2). 'E' 한 글자는 ET를 치는 중으로 본다.
 * - 접속키: 4자 × 6묶음
 * added = 사용자가 치지 않았는데 앞에 붙인 글자 수 (커서 위치 보정용)
 */
export function formatCode(raw: string, kind: 'id' | 'key'): { value: string; added: number } {
  const s = normalizeCode(raw)
  const groups = (x: string) => (x.match(/.{1,4}/g) ?? []).join('-')
  if (kind === 'key') return { value: groups(s.slice(0, 24)), added: 0 }
  if (!s) return { value: '', added: 0 }
  if (s === 'E') return { value: 'E', added: 0 }
  const typedPrefix = s.startsWith('ET')
  const body = (typedPrefix ? s.slice(2) : s).slice(0, 8)
  return { value: body ? `ET-${groups(body)}` : 'ET', added: typedPrefix ? 0 : 2 }
}

export function formatCodeInput(raw: string, kind: 'id' | 'key'): string {
  return formatCode(raw, kind).value
}

/** 서식 적용 후 커서 위치: 커서 앞의 영숫자 개수를 유지한다 */
export function caretAfterFormat(formatted: string, alnumBefore: number): number {
  if (alnumBefore <= 0) return 0
  let seen = 0
  for (let i = 0; i < formatted.length; i++) {
    if (formatted[i] !== '-' && ++seen === alnumBefore) return i + 1
  }
  return formatted.length
}
