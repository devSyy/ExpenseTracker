// 폴더 자동 백업 — File System Access API(Chrome·Edge)로 사용자가 고른 폴더에 JSON을 저장한다.
// 폴더 핸들은 IndexedDB에 보관한다(localStorage에는 직렬화할 수 없다).
// 브라우저는 새 세션마다 폴더 접근 권한을 다시 확인하므로, 권한이 없으면 사용자 클릭(requestPermission)이 필요하다.

const DB = 'expense-tracker-backup'
const STORE = 'handles'
const KEY = 'folder'
export const FILE_PREFIX = 'expense-tracker-auto-'

type DirHandle = any // lib.dom 타입 버전에 따라 없을 수 있어 느슨하게 둔다

export function isSupported(): boolean {
  return typeof window !== 'undefined' && typeof (window as any).showDirectoryPicker === 'function' && typeof indexedDB !== 'undefined'
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb()
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode)
    const req = fn(tx.objectStore(STORE))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
    tx.oncomplete = () => db.close()
  })
}

export async function pickFolder(): Promise<{ handle: DirHandle; name: string }> {
  const handle = await (window as any).showDirectoryPicker({ mode: 'readwrite', id: 'expense-tracker-backup' })
  await idb('readwrite', (s) => s.put(handle, KEY))
  return { handle, name: handle.name as string }
}

export async function getFolder(): Promise<DirHandle | null> {
  try { return (await idb<DirHandle | undefined>('readonly', (s) => s.get(KEY))) ?? null } catch { return null }
}

export async function forgetFolder(): Promise<void> {
  try { await idb('readwrite', (s) => s.delete(KEY)) } catch { /* ignore */ }
}

export type Perm = 'granted' | 'prompt' | 'denied'

export async function permission(handle: DirHandle): Promise<Perm> {
  try { return (await handle.queryPermission({ mode: 'readwrite' })) as Perm } catch { return 'denied' }
}

/** 반드시 사용자 클릭 핸들러 안에서 호출해야 한다 */
export async function askPermission(handle: DirHandle): Promise<boolean> {
  try { return (await handle.requestPermission({ mode: 'readwrite' })) === 'granted' } catch { return false }
}

const stamp = (d = new Date()) =>
  `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`

/** 백업 JSON을 쓰고, 자동 백업 파일이 keep개를 넘으면 오래된 것부터 지운다. 쓴 파일명을 돌려준다 */
export async function writeBackup(handle: DirHandle, json: string, keep: number): Promise<string> {
  const name = `${FILE_PREFIX}${stamp()}.json`
  const fh = await handle.getFileHandle(name, { create: true })
  const w = await fh.createWritable()
  await w.write(json)
  await w.close()
  try {
    const names: string[] = []
    for await (const [n, h] of handle.entries()) if (h.kind === 'file' && n.startsWith(FILE_PREFIX) && n.endsWith('.json')) names.push(n)
    names.sort()
    const extra = names.length - Math.max(1, keep)
    for (let i = 0; i < extra; i++) await handle.removeEntry(names[i])
  } catch { /* 정리 실패는 백업 성공에 영향 없음 */ }
  return name
}
