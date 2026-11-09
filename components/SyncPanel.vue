<script setup lang="ts">
// 설정 > 기기 동기화
// 접속ID·접속키(또는 접속 QR)로 여러 기기와 가족이 같은 가계부를 쓴다.
// 서버에는 암호문만 저장된다 — 접속키를 잃으면 서버 데이터는 되살릴 수 없다.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import QRCode from 'qrcode'
import {
  commitHeld, createSpace, destroySpace, discardHeld, hasLocalSyncedData, joinSpace, leaveSpace, pendingJoin, resolveResync,
  revealAccess, syncNow, syncProgress, syncStatus, SyncHttpError
} from '~/utils/syncEngine'
import { keyLabel } from '~/utils/syncSchema'
import {
  caretAfterFormat, formatAccessId, formatAccessKey, formatCode, formatCodeInput, normalizeAccessId, normalizeCode,
  parseJoinHash, validateAccessKey
} from '~/utils/syncCodec'
import { downloadBackup } from '~/utils/backup'
import { useExpenses } from '~/composables/useExpenses'

const emit = defineEmits<{ notify: [kind: 'ok' | 'err', msg: string] }>()

const config = useRuntimeConfig()
const apiReady = computed(() => !!config.public.syncApi)
const busy = ref(false)

// ── 접속 정보 표시 (생성 직후 / 재표시) ──
const access = ref<{ id: string; key: string; link: string; qr: string } | null>(null)
const revealLeft = ref(0)
let revealTimer: ReturnType<typeof setInterval> | null = null

function joinBaseUrl(): string {
  return `${window.location.origin}${config.app.baseURL.replace(/\/?$/, '/')}settings`
}

async function showAccess(autoHide: boolean) {
  const a = await revealAccess(joinBaseUrl())
  if (!a) return
  const qr = await QRCode.toString(a.link, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' })
  access.value = { ...a, qr }
  if (revealTimer) clearInterval(revealTimer)
  revealLeft.value = autoHide ? 60 : 0
  if (autoHide) {
    revealTimer = setInterval(() => {
      if (--revealLeft.value <= 0) hideAccess()
    }, 1000)
  }
}

function hideAccess() {
  access.value = null
  if (revealTimer) clearInterval(revealTimer)
  revealTimer = null
}
onBeforeUnmount(hideAccess)

async function copy(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text)
    emit('notify', 'ok', `${label}를 복사했습니다`)
  } catch {
    emit('notify', 'err', '복사하지 못했습니다. 직접 선택해 복사하세요.')
  }
}

// 휴대폰 공유 창(카카오톡 등). ID와 키를 한 메시지에 담지 않도록 값마다 따로 보낸다.
const canShare = ref(false)
onMounted(() => { canShare.value = typeof navigator.share === 'function' })

async function share(text: string, label: string) {
  try {
    await navigator.share({ text: `${label}: ${text}` })
  } catch (e) {
    if ((e as DOMException)?.name === 'AbortError') return
    await copy(text, label)
  }
}

// ── 시작 ──
async function onCreate() {
  busy.value = true
  try {
    await createSpace()
    await showAccess(false)
    emit('notify', 'ok', '동기화를 시작했습니다. 다른 기기에서 접속 정보로 참여하세요.')
  } catch (e) {
    emit('notify', 'err', errorText(e))
  } finally {
    busy.value = false
  }
}

// ── 참여 ──
const joinOpen = ref(false)
const joinId = ref('')
const joinKey = ref('')
const joinMode = ref<'replace' | 'merge'>('replace')
const joinError = ref('')
// 참여 중에는 화면 전체를 덮어 다른 조작을 막는다 (받은 데이터를 반영하는 동안 편집이 끼어들지 않도록)
const joining = ref(false)

watch(pendingJoin, (v) => {
  if (!v) return
  joinOpen.value = true
  joinId.value = formatAccessId(v.id)
  joinKey.value = formatAccessKey(v.key)
  pendingJoin.value = null
}, { immediate: true })

// 입력 중 하이픈 자동 삽입. 커서 위치를 지키고, 하이픈 바로 뒤 백스페이스는 앞 글자를 지운다.
// 모바일 키보드(Gboard·iOS)는 영문도 자동완성용으로 '조합 중' 상태로 입력한다. 조합 중에 값을 바꾸면
// 조합이 끝날 때 키보드가 덮어쓰므로, 그동안은 원문만 반영하고 compositionend·blur에서 서식을 입힌다.
function setCode(kind: 'id' | 'key', v: string) {
  if (kind === 'id') joinId.value = v
  else joinKey.value = v
}

function applyFormat(el: HTMLInputElement, kind: 'id' | 'key', dashDeleted = false) {
  let raw = el.value
  let caret = el.selectionStart ?? raw.length

  // 참여 링크(#join=…)를 붙여 넣으면 두 칸을 한 번에 채운다
  if (raw.includes('join=')) {
    const j = parseJoinHash('#' + raw.slice(raw.indexOf('join=')))
    if (j) {
      joinId.value = formatAccessId(j.id)
      joinKey.value = formatCodeInput(j.key, 'key')
      el.value = kind === 'id' ? joinId.value : joinKey.value
      joinError.value = ''
      return
    }
  }
  // 하이픈만 지워진 경우 → 그 앞 영숫자 한 글자를 지운다
  if (dashDeleted && caret > 0) {
    raw = raw.slice(0, caret - 1) + raw.slice(caret)
    caret -= 1
  }
  const { value: formatted, added } = formatCode(raw, kind)
  const alnumBefore = normalizeCode(raw.slice(0, caret)).length + added
  setCode(kind, formatted)
  if (el.value !== formatted) el.value = formatted
  if (document.activeElement === el) {
    const pos = caretAfterFormat(formatted, alnumBefore)
    el.setSelectionRange(pos, pos)
  }
}

function onCodeInput(e: Event, kind: 'id' | 'key') {
  const el = e.target as HTMLInputElement
  const ie = e as InputEvent
  if (ie.isComposing) { setCode(kind, el.value); return }
  const prev = kind === 'id' ? joinId.value : joinKey.value
  const dashDeleted = ie.inputType === 'deleteContentBackward' && normalizeCode(el.value) === normalizeCode(prev)
  applyFormat(el, kind, dashDeleted)
  joinError.value = ''
}

function onCodeSettle(e: Event, kind: 'id' | 'key') {
  applyFormat(e.target as HTMLInputElement, kind)
}

async function onJoin() {
  joinError.value = ''
  const id = normalizeAccessId(joinId.value)
  if (!id) { joinError.value = '접속ID 형식이 맞지 않습니다. ET로 시작하는 10자리를 확인하세요.'; return }
  const check = await validateAccessKey(joinKey.value)
  if (!check.ok) {
    joinError.value = check.reason === 'checksum'
      ? '접속키에 오타가 있습니다. 한 글자씩 다시 확인하세요.'
      : '접속키는 24자입니다. 빠진 글자가 없는지 확인하세요.'
    return
  }
  if (joinMode.value === 'replace' && hasLocalData() &&
      !window.confirm('이 기기의 거래·카테고리·자산 등 동기화 대상 데이터가 모두 서버 데이터로 바뀝니다. 계속할까요?')) return

  busy.value = true
  joining.value = true
  try {
    await joinSpace(id, check.key, joinMode.value)
    joinOpen.value = false
    joinId.value = ''
    joinKey.value = ''
    emit('notify', 'ok', '공간에 참여했습니다')
  } catch (e) {
    joinError.value = errorText(e)
  } finally {
    busy.value = false
    joining.value = false
  }
}

// 거래뿐 아니라 자산·카드·대출 등 동기화 대상 키 중 하나라도 데이터가 있으면 확인한다(S-6)
function hasLocalData(): boolean {
  return useExpenses().transactions.value.length > 0 || hasLocalSyncedData()
}

// ── 연결된 상태 ──
// 동기화 버튼 하나로 받기(pull) → 반영 → 보내기(outbox flush)를 모두 한다
async function onSync() {
  await syncNow({ manual: true })
  if (!syncStatus.error) emit('notify', 'ok', '동기화했습니다')
}

async function onReveal() {
  if (!window.confirm('접속ID와 접속키를 화면에 표시합니다. 주변에 보는 사람이 없는지 확인하세요.')) return
  await showAccess(true)
}

async function onLeave() {
  if (!window.confirm('이 기기의 동기화를 해제합니다. 이 기기의 데이터는 그대로 남고, 다른 기기와 더 이상 맞춰지지 않습니다.')) return
  hideAccess()
  await leaveSpace()
  emit('notify', 'ok', '이 기기의 동기화를 해제했습니다')
}

async function onDestroy() {
  const ok = window.prompt('서버에 저장된 동기화 데이터를 모두 지웁니다. 다른 기기도 동기화가 끊깁니다.\n계속하려면 "삭제"를 입력하세요.')
  if (ok !== '삭제') return
  busy.value = true
  try {
    hideAccess()
    await destroySpace()
    emit('notify', 'ok', '공간을 삭제했습니다. 각 기기의 데이터는 그대로 남아 있습니다.')
  } catch (e) {
    emit('notify', 'err', errorText(e))
  } finally {
    busy.value = false
  }
}

// ── 서버 복원 후 재동기화 ──
async function onResync(exportFirst: boolean) {
  if (exportFirst) downloadBackup(undefined, useExpenses().exportSnapshot())
  await resolveResync()
  emit('notify', 'ok', '서버 데이터로 다시 맞췄습니다')
}

// ── 이 기기에서만 초기화한 항목 ──
const heldLabels = computed(() => syncStatus.held.map(keyLabel).join(', '))

async function onCommitHeld() {
  if (!window.confirm(`${heldLabels.value}을(를) 이 기기 상태 그대로 모든 기기에 반영합니다.\n다른 기기에서 그사이 추가한 항목도 지워집니다. 계속할까요?`)) return
  busy.value = true
  try {
    await commitHeld()
    if (!syncStatus.error) emit('notify', 'ok', '모든 기기에 반영했습니다')
  } finally {
    busy.value = false
  }
}

async function onDiscardHeld() {
  if (!window.confirm('이 기기의 초기화를 취소하고 공간의 데이터로 다시 채웁니다. 계속할까요?')) return
  busy.value = true
  try {
    await discardHeld()
    if (!syncStatus.error) emit('notify', 'ok', '서버 데이터로 되돌렸습니다')
  } finally {
    busy.value = false
  }
}

// ── 진행률 · 남은 시간 ──
// 짧은 동기화(대부분 1초 안팎)는 숫자가 의미 없으니, 한 단계가 이만큼 넘게 걸릴 때만 보여 준다
const PROGRESS_SHOW_AFTER_MS = 1500
const nowTick = ref(Date.now())
let progressTimer: ReturnType<typeof setInterval> | null = null
watch(() => syncProgress.stage, (stage) => {
  if (stage && !progressTimer) {
    nowTick.value = Date.now()
    progressTimer = setInterval(() => { nowTick.value = Date.now() }, 500)
  } else if (!stage && progressTimer) {
    clearInterval(progressTimer)
    progressTimer = null
  }
}, { immediate: true })
onBeforeUnmount(() => { if (progressTimer) clearInterval(progressTimer) })

const showProgress = computed(() =>
  !!syncProgress.stage && nowTick.value - syncProgress.startedAt >= PROGRESS_SHOW_AFTER_MS)
const progressPct = computed(() =>
  syncProgress.total > 0 ? Math.round((syncProgress.done / syncProgress.total) * 100) : null)
const progressText = computed(() => {
  const label = syncProgress.stage === 'pull' ? '받는 중' : '보내는 중'
  const pct = progressPct.value
  const head = pct == null ? label : `${label} ${pct}%`
  if (syncProgress.etaAt == null) return `${head} · 남은 시간 계산 중…`
  const left = Math.ceil((syncProgress.etaAt - nowTick.value) / 1000)
  if (left <= 1) return `${head} · 곧 끝납니다`
  if (left < 60) return `${head} · 약 ${left}초 남음`
  const m = Math.floor(left / 60)
  const s = left % 60
  return `${head} · 약 ${m}분${s ? ` ${s}초` : ''} 남음`
})

// ── 표시 ──
const statusText = computed(() => {
  if (syncStatus.phase === 'syncing') return showProgress.value ? progressText.value : '동기화 중'
  if (syncStatus.error) return syncStatus.error.message
  if (syncStatus.held.length) return '이 기기에서만 초기화한 항목이 있습니다'
  if (syncStatus.deferred) return '저장하지 않은 거래 편집이 있어 다른 기기의 변경을 받지 않았습니다. 저장하면 이어서 받습니다.'
  if (syncStatus.pending > 0) return `보내지 않은 변경 ${syncStatus.pending}건`
  return syncStatus.lastSyncAt ? `${relative(syncStatus.lastSyncAt)} 동기화됨` : '아직 동기화하지 않았습니다'
})

const statusTone = computed(() => {
  if (syncStatus.phase === 'blocked') return 'bad'
  if (syncStatus.error || syncStatus.deferred || syncStatus.held.length) return 'warn'
  if (syncStatus.phase === 'syncing' || syncStatus.pending > 0) return 'busy'
  return 'ok'
})

const needsRejoin = computed(() => ['KEYS_MISSING', 'UNAUTHORIZED'].includes(syncStatus.error?.code ?? ''))

function relative(t: number): string {
  const s = Math.round((Date.now() - t) / 1000)
  if (s < 60) return '방금'
  if (s < 3600) return `${Math.floor(s / 60)}분 전`
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`
  return new Date(t).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function errorText(e: unknown): string {
  if (e instanceof SyncHttpError) {
    if (e.status === 401) return '접속ID 또는 접속키가 맞지 않습니다.'
    if (e.code === 'TOO_MANY_ATTEMPTS') {
      return `잘못된 입력이 반복되어 ${Math.ceil((e.retryAfter ?? 900) / 60)}분 동안 참여할 수 없습니다.`
    }
    return e.message
  }
  if (e instanceof TypeError) return '서버에 연결할 수 없습니다. 네트워크를 확인하세요.'
  return (e as Error)?.message ?? '알 수 없는 오류'
}
</script>

<template>
  <section class="card sync">
    <header class="sync-head">
      <div>
        <h3 class="font-semibold text-slate-900">기기 동기화</h3>
        <p class="text-xs text-slate-500 mt-0.5">
          PC·휴대폰, 가족 기기가 같은 가계부를 씁니다. 회원가입 없이 접속ID와 접속키로 연결하며,
          서버에는 이 기기에서 암호화한 데이터만 저장됩니다.
        </p>
      </div>
      <div v-if="syncStatus.configured" class="sync-status" :data-tone="statusTone" role="status">
        <span class="dot" aria-hidden="true" />
        <span>{{ statusText }}</span>
      </div>
    </header>

    <div
      v-if="syncStatus.configured && syncStatus.phase === 'syncing' && showProgress"
      class="sync-progress"
      role="progressbar"
      aria-label="동기화 진행률"
      aria-valuemin="0"
      aria-valuemax="100"
      :aria-valuenow="progressPct ?? undefined"
      :aria-valuetext="progressText"
    >
      <div class="bar" :class="{ indeterminate: progressPct == null }" :style="progressPct == null ? undefined : { width: progressPct + '%' }" />
    </div>

    <p v-if="!apiReady" class="notice">
      동기화 서버 주소가 설정되지 않아 이 빌드에서는 동기화를 쓸 수 없습니다.
      <code>NUXT_PUBLIC_SYNC_API</code>를 지정해 다시 빌드하세요.
    </p>

    <!-- 접속 정보 (생성 직후 또는 재표시) -->
    <div v-if="access" class="access" aria-live="polite">
      <div class="access-qr" v-html="access.qr" />
      <div class="access-body">
        <p class="text-sm text-slate-700">
          다른 기기의 카메라로 QR을 찍거나, 아래 두 값을 입력해 참여합니다.
        </p>
        <dl class="codes">
          <div>
            <dt>접속ID</dt>
            <dd>
              <span class="code">{{ formatAccessId(access.id) }}</span>
              <button type="button" class="btn-mini" @click="copy(formatAccessId(access.id), '접속ID')">복사</button>
              <button v-if="canShare" type="button" class="btn-mini" @click="share(formatAccessId(access.id), '접속ID')">공유</button>
            </dd>
          </div>
          <div>
            <dt>접속키</dt>
            <dd>
              <span class="code code-key">{{ formatAccessKey(access.key) }}</span>
              <button type="button" class="btn-mini" @click="copy(formatAccessKey(access.key), '접속키')">복사</button>
              <button v-if="canShare" type="button" class="btn-mini" @click="share(formatAccessKey(access.key), '접속키')">공유</button>
            </dd>
          </div>
        </dl>
        <p class="warn-line">
          접속키를 잃으면 서버의 데이터를 되살릴 수 없습니다. 안전한 곳에 적어 두세요.
          원격으로 전달할 때는 접속ID와 접속키를 따로, 가능하면 서로 다른 방법(예: 카카오톡과 전화)으로 보내세요.
        </p>
        <div class="flex items-center gap-2">
          <button type="button" class="btn-secondary" @click="hideAccess">숨기기</button>
          <span v-if="revealLeft > 0" class="text-xs text-slate-400">{{ revealLeft }}초 후 자동으로 숨깁니다</span>
        </div>
      </div>
    </div>

    <!-- 서버 복원으로 다시 맞춰야 함 -->
    <div v-if="syncStatus.resync" class="resync" role="alert">
      <p class="text-sm text-slate-800">
        서버 데이터가 이전 시점으로 복원되었습니다. 이 기기에서 아직 보내지 않은 변경
        {{ syncStatus.resync.pending }}건은 복원된 데이터와 맞지 않을 수 있어 버리고 서버 데이터로 다시 맞춥니다.
      </p>
      <div class="flex flex-wrap gap-2 mt-2">
        <button type="button" class="btn-primary" @click="onResync(true)">JSON으로 내보낸 뒤 다시 맞추기</button>
        <button type="button" class="btn-secondary" @click="onResync(false)">버리고 다시 맞추기</button>
      </div>
    </div>

    <!-- 이 기기에서만 초기화 → 전파 보류 -->
    <div v-if="syncStatus.configured && syncStatus.held.length" class="held" role="status">
      <p class="text-sm text-slate-800">
        <b>{{ heldLabels }}</b>을(를) 이 기기에서만 초기화했습니다. 다른 기기에는 반영되지 않았고,
        이 항목은 다른 기기의 변경도 받지 않습니다.
      </p>
      <p class="text-xs text-slate-600 mt-1">
        동기화 저장을 누르면 이 기기의 현재 상태(초기화 이후 편집 포함)가 모든 기기에 반영됩니다.
      </p>
      <div class="flex flex-wrap gap-2 mt-2">
        <button type="button" class="btn-primary" :disabled="busy || syncStatus.phase === 'syncing'" @click="onCommitHeld">동기화 저장</button>
        <button type="button" class="btn-secondary" :disabled="busy || syncStatus.phase === 'syncing'" @click="onDiscardHeld">서버 데이터로 되돌리기</button>
      </div>
    </div>

    <!-- 연결 안 됨 -->
    <template v-if="!syncStatus.configured">
      <div class="choices">
        <div class="choice">
          <h4>이 기기에서 시작</h4>
          <p>이 기기의 데이터를 서버에 올리고 접속 정보를 만듭니다. 처음 한 번, 데이터가 가장 많은 기기에서 하세요.</p>
          <button type="button" class="btn-primary" :disabled="busy || !apiReady" @click="onCreate">동기화 시작</button>
        </div>
        <div class="choice">
          <h4>다른 기기의 공간에 참여</h4>
          <p>이미 동기화 중인 기기의 접속 QR을 이 기기 카메라로 찍거나, 접속ID와 접속키를 입력합니다.</p>
          <button v-if="!joinOpen" type="button" class="btn-secondary" :disabled="busy || !apiReady" @click="joinOpen = true">
            접속 정보 입력
          </button>
        </div>
      </div>

      <form v-if="joinOpen" class="join" @submit.prevent="onJoin">
        <label>
          <span>접속ID</span>
          <input :value="joinId" class="field code" placeholder="ET-0000-0000" autocomplete="off" autocapitalize="characters" spellcheck="false" autocorrect="off" @input="onCodeInput($event, 'id')" @compositionend="onCodeSettle($event, 'id')" @blur="onCodeSettle($event, 'id')" />
        </label>
        <label>
          <span>접속키</span>
          <input :value="joinKey" class="field code" placeholder="하이픈은 자동으로 들어갑니다" autocomplete="off" autocapitalize="characters" spellcheck="false" autocorrect="off" @input="onCodeInput($event, 'key')" @compositionend="onCodeSettle($event, 'key')" @blur="onCodeSettle($event, 'key')" />
        </label>
        <fieldset class="modes">
          <legend class="sr-only">이 기기 데이터 처리</legend>
          <label>
            <input v-model="joinMode" type="radio" value="replace" />
            <span><b>서버 데이터로 바꾸기</b> — 이 기기의 거래·설정을 지우고 공간의 데이터를 받습니다 (권장)</span>
          </label>
          <label>
            <input v-model="joinMode" type="radio" value="merge" />
            <span><b>합치기</b> — 이 기기에만 있는 데이터도 올립니다. 같은 파일을 양쪽에서 올렸다면 거래가 중복될 수 있습니다</span>
          </label>
        </fieldset>
        <p v-if="joinError" class="error-line" role="alert">{{ joinError }}</p>
        <div class="flex gap-2">
          <button type="submit" class="btn-primary" :disabled="busy">{{ busy ? '참여하는 중' : '참여하기' }}</button>
          <button type="button" class="btn-secondary" :disabled="busy" @click="joinOpen = false; joinError = ''">취소</button>
        </div>
      </form>
    </template>

    <!-- 연결됨 -->
    <template v-else>
      <div class="connected">
        <div class="text-xs text-slate-500">
          공간 <span class="code text-slate-700">{{ formatAccessId(syncStatus.syncId) }}</span>
        </div>
        <div class="flex flex-wrap gap-2">
          <button
            type="button" class="btn-primary"
            :disabled="syncStatus.phase === 'syncing' || !!syncStatus.resync || needsRejoin"
            @click="onSync"
          >동기화</button>
          <button v-if="!access && !needsRejoin" type="button" class="btn-secondary" @click="onReveal">접속 정보 보기</button>
          <button type="button" class="btn-secondary" @click="onLeave">{{ needsRejoin ? '해제하고 다시 참여' : '이 기기 해제' }}</button>
          <button v-if="!needsRejoin" type="button" class="btn-danger" :disabled="busy" @click="onDestroy">공간 삭제</button>
        </div>
      </div>
    </template>

    <!-- 참여 진행 중 — 화면 전체 DIM + 로딩 서클 -->
    <Teleport to="body">
      <div v-if="joining" class="join-dim" role="status" aria-live="assertive">
        <div class="join-spinner" aria-hidden="true" />
        <p class="join-dim-title">공간에 참여하는 중…</p>
        <p class="join-dim-sub">서버 데이터를 받아 이 기기에 반영하고 있습니다. 창을 닫지 마세요.</p>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.sync-head { @apply flex items-start justify-between gap-3 flex-wrap mb-3; }

.sync-status { @apply flex items-center gap-2 text-xs text-slate-600 max-w-md; }
.sync-status .dot { @apply inline-block w-2 h-2 rounded-full shrink-0 bg-emerald-500; }
.sync-status[data-tone='busy'] .dot { @apply bg-brand-500; }
.sync-status[data-tone='warn'] .dot { @apply bg-amber-500; }
.sync-status[data-tone='bad'] .dot { @apply bg-rose-500; }
.sync-status[data-tone='bad'] { @apply text-rose-700; }
.sync-progress { @apply mt-3 h-1.5 w-full rounded-full bg-slate-100 overflow-hidden; }
.sync-progress .bar { @apply h-full rounded-full bg-brand-500 transition-[width] duration-500 ease-out; }
.sync-progress .bar.indeterminate { @apply w-1/3; animation: sync-progress-slide 1.2s ease-in-out infinite; }
@keyframes sync-progress-slide { from { transform: translateX(-100%); } to { transform: translateX(300%); } }
@media (prefers-reduced-motion: reduce) {
  .sync-progress .bar { transition: none; }
  .sync-progress .bar.indeterminate { animation: none; @apply w-full opacity-40; }
}

.notice { @apply text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2 mb-3; }
.notice code { @apply font-semibold; }

.choices { @apply grid gap-3 sm:grid-cols-2; }
.choice { @apply border border-slate-200 rounded-lg p-3 flex flex-col gap-2 items-start; }
.choice h4 { @apply text-sm font-semibold text-slate-800; }
.choice p { @apply text-xs text-slate-500 leading-relaxed; }

.join { @apply mt-3 border border-slate-200 rounded-lg p-3 flex flex-col gap-3; }
.join > label { @apply flex flex-col gap-1 text-xs text-slate-600; }
.field { @apply w-full max-w-md px-3 py-2 rounded-md border border-slate-300 bg-white text-slate-900 text-base; }
.field:focus { @apply outline-none ring-2 ring-brand-500 border-brand-500; }
.modes { @apply flex flex-col gap-1.5 text-xs text-slate-700; }
.modes label { @apply flex items-start gap-2 cursor-pointer; }
.modes input { @apply mt-0.5; }

/* 접속 정보 — 이 패널의 중심. 코드 글자가 한눈에 읽히도록 크게, 4자 묶음 간격을 넉넉히 */
.access { @apply flex gap-4 flex-wrap items-start rounded-lg border-2 border-brand-200 bg-brand-50/60 p-4 mb-3; }
.access-qr { @apply w-40 h-40 shrink-0 bg-white rounded-md p-1.5 border border-slate-200; }
.access-qr :deep(svg) { width: 100%; height: 100%; display: block; }
.access-body { @apply flex-1 min-w-[16rem] flex flex-col gap-3; }
.codes { @apply flex flex-col gap-2; }
.codes > div { @apply flex flex-col gap-0.5; }
.codes dt { @apply text-xs text-slate-500; }
.codes dd { @apply flex items-center gap-2 flex-wrap; }
.code { font-variant-numeric: tabular-nums; letter-spacing: 0.06em; @apply font-semibold; }
.codes .code { @apply text-lg text-slate-900; }
.codes .code-key { @apply text-base sm:text-lg break-all; }
.warn-line { @apply text-xs text-slate-600 leading-relaxed; }

.resync { @apply rounded-lg border border-amber-300 bg-amber-50 p-3 mb-3; }
.held { @apply rounded-lg border border-amber-300 bg-amber-50 p-3 mb-3; }
.connected { @apply flex items-center justify-between gap-3 flex-wrap; }
.error-line { @apply text-xs text-rose-700; }

/* 참여 진행 중 오버레이 — 사이드바(30)·스크롤 버튼(40)·토스트(50)보다 위 */
.join-dim {
  position: fixed; inset: 0; z-index: 60;
  @apply flex flex-col items-center justify-center gap-3.5 px-4 text-center;
  background: rgb(15 23 42 / 0.55);
  cursor: progress;
}
.join-spinner {
  @apply w-12 h-12 rounded-full;
  border: 5px solid theme('colors.brand.200');
  border-top-color: theme('colors.brand.600');
  animation: join-spin 0.8s linear infinite;
}
.join-dim-title { @apply bg-white text-brand-800 text-sm font-semibold px-3.5 py-1.5 rounded-full; }
.join-dim-sub { @apply text-white text-xs; }
@keyframes join-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .join-spinner { animation-duration: 2.4s; } }

.btn-primary { @apply px-3 py-1.5 rounded-md bg-brand-600 text-white text-sm font-medium hover:bg-brand-700 disabled:opacity-50; }
.btn-secondary { @apply px-3 py-1.5 rounded-md border border-slate-300 bg-white text-slate-700 text-sm font-medium hover:bg-slate-50 disabled:opacity-50; }
.btn-danger { @apply px-3 py-1.5 rounded-md border border-rose-200 bg-white text-rose-700 text-sm font-medium hover:bg-rose-50 disabled:opacity-50; }
.btn-mini { @apply px-2 py-0.5 rounded border border-slate-300 bg-white text-slate-600 text-xs hover:bg-slate-50; }
:is(.btn-primary, .btn-secondary, .btn-danger, .btn-mini):focus-visible { @apply outline-none ring-2 ring-brand-500 ring-offset-1; }
</style>
