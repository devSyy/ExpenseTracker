// 동기화 암호 모듈 (설계서 4.1~4.2)
//
// 접속키(데이터 23자) → HKDF-SHA256(salt = 접속ID) → encKey(AES-GCM 256) / authToken / ridKey(HMAC)
// 서버로 나가는 것은 SHA-256(authToken) 해시(공간 생성 시)와 authToken(요청 헤더), 암호문뿐이다.

const te = new TextEncoder()
const td = new TextDecoder()

export interface DerivedKeys {
  syncId: string
  encKey: CryptoKey
  ridKey: CryptoKey
  authToken: string
}

export async function deriveAll(syncId: string, accessKey: string): Promise<DerivedKeys> {
  // 체크 문자(마지막 1자)는 키 재료에서 뺀다
  const ikm = te.encode(accessKey.slice(0, 23))
  const master = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveKey', 'deriveBits'])
  const p = (info: string): HkdfParams => ({ name: 'HKDF', hash: 'SHA-256', salt: te.encode(syncId), info: te.encode(info) })

  const encKey = await crypto.subtle.deriveKey(
    p('et-enc-v1'), master, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
  )
  const ridKey = await crypto.subtle.deriveKey(
    p('et-rid-v1'), master, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign']
  )
  const authToken = toB64u(new Uint8Array(await crypto.subtle.deriveBits(p('et-auth-v1'), master, 256)))
  return { syncId, encKey, ridKey, authToken }
}

export async function sha256Hex(s: string): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(s))))
}

/** 레코드 ID = HMAC(ridKey, 저장키 \0 항목ID) 앞 128bit. 카테고리 이름 같은 항목ID가 서버에 드러나지 않는다. */
export async function recordId(ridKey: CryptoKey, storageKey: string, itemId: string | null): Promise<string> {
  const sig = await crypto.subtle.sign('HMAC', ridKey, te.encode(`${storageKey}\u0000${itemId ?? ''}`))
  return toHex(new Uint8Array(sig).slice(0, 16))
}

/** AES-GCM 암호화. AAD = rid → 암호문을 다른 레코드 자리로 옮기면 복호화가 실패한다. */
export async function seal(encKey: CryptoKey, rid: string, value: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: te.encode(rid) }, encKey, te.encode(JSON.stringify(value))
  ))
  const out = new Uint8Array(iv.length + ct.length)
  out.set(iv)
  out.set(ct, iv.length)
  return toB64u(out)
}

export async function openSealed<T = unknown>(encKey: CryptoKey, rid: string, blob: string): Promise<T> {
  const buf = fromB64u(blob)
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: buf.slice(0, 12), additionalData: te.encode(rid) }, encKey, buf.slice(12)
  )
  return JSON.parse(td.decode(pt)) as T
}

// ─────────────────────────────────────────── IndexedDB 키 저장소
// CryptoKey는 구조화 복제가 되므로 extractable:false 상태 그대로 저장된다.

const DB_NAME = 'et-sync'
const STORE = 'keys'
const SLOT = 'current'

export interface StoredKeys {
  encKey: CryptoKey
  ridKey: CryptoKey
  /** 접속 정보 재표시용 (FR-14) */
  accessKey: string
}

function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await idb()
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = fn(db.transaction(STORE, mode).objectStore(STORE))
      req.onsuccess = () => resolve(req.result as T)
      req.onerror = () => reject(req.error)
    })
  } finally {
    db.close()
  }
}

export const keyStore = {
  load: () => tx<StoredKeys | undefined>('readonly', (s) => s.get(SLOT)).then((v) => v ?? null),
  save: (k: StoredKeys) => tx<IDBValidKey>('readwrite', (s) => s.put(k, SLOT)).then(() => undefined),
  clear: () => tx<undefined>('readwrite', (s) => s.delete(SLOT))
}

// ─────────────────────────────────────────── encoding

export function toHex(b: Uint8Array): string {
  let s = ''
  for (const x of b) s += x.toString(16).padStart(2, '0')
  return s
}

export function toB64u(b: Uint8Array): string {
  let bin = ''
  for (const x of b) bin += String.fromCharCode(x)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromB64u(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}
