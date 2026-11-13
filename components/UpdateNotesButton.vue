<script setup lang="ts">
// 우측 상단 '업데이트' 버튼 + 업데이트 내역 팝업.
// 마지막으로 본 항목보다 새 항목이 있으면 버튼에 빨간 점을 띄운다(브라우저별 localStorage).
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { CHANGELOG, LATEST_CHANGELOG_ID } from '~/utils/changelog'

const SEEN_KEY = 'et:changelog:seen'
const open = ref(false)
const hasNew = ref(false)

onMounted(() => {
  let seen = ''
  try { seen = localStorage.getItem(SEEN_KEY) ?? '' } catch { /* ignore */ }
  hasNew.value = !!LATEST_CHANGELOG_ID && seen < LATEST_CHANGELOG_ID
  window.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && open.value) open.value = false
}

function show() {
  open.value = true
  hasNew.value = false
  try { localStorage.setItem(SEEN_KEY, LATEST_CHANGELOG_ID) } catch { /* ignore */ }
}

// 팝업이 열려 있는 동안 뒤 화면 스크롤을 막는다
watch(open, (v) => {
  if (typeof document !== 'undefined') document.body.style.overflow = v ? 'hidden' : ''
})

function fmtDate(d: string) {
  const [y, m, day] = d.split('-').map(Number)
  return `${y}.${m}.${day}`
}
</script>

<template>
  <button type="button" class="un-btn" aria-haspopup="dialog" @click="show">
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.8L20 9.6l-4.8 3.6 1.7 5.9L12 15.6l-4.9 3.5 1.7-5.9L4 9.6l6.1-.8z"/></svg>
    <span class="un-label">업데이트</span>
    <span v-if="hasNew" class="un-dot" aria-label="새 업데이트 있음"></span>
  </button>

  <Teleport to="body">
    <transition name="un-fade">
      <div v-if="open" class="un-backdrop" @click.self="open = false">
        <div class="un-panel" role="dialog" aria-modal="true" aria-labelledby="un-title">
          <div class="un-head">
            <h2 id="un-title" class="un-title">업데이트 내역</h2>
            <button type="button" class="un-close" aria-label="닫기" @click="open = false">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>
            </button>
          </div>
          <ol class="un-list">
            <li v-for="(e, i) in CHANGELOG" :key="e.id" class="un-entry">
              <div class="un-meta">
                <span class="un-date">{{ fmtDate(e.date) }}</span>
                <span v-if="i === 0" class="un-new">NEW</span>
              </div>
              <h3 class="un-entry-title">{{ e.title }}</h3>
              <ul class="un-items">
                <li v-for="it in e.items" :key="it">{{ it }}</li>
              </ul>
            </li>
          </ol>
        </div>
      </div>
    </transition>
  </Teleport>
</template>

<style scoped>
.un-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 12px;
  border: 1px solid rgb(203 213 225);
  border-radius: 999px;
  background: #fff;
  color: rgb(51 65 85);
  font-size: 13px;
  font-weight: 700;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color .15s;
}
.un-btn:hover { background: rgb(248 250 252); }
.un-dot {
  position: absolute;
  top: 3px;
  right: 3px;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: rgb(244 63 94);
  box-shadow: 0 0 0 2px #fff;
}
/* 아주 좁은 화면에서는 아이콘만 */
@media (max-width: 400px) {
  .un-label { display: none; }
  .un-btn { width: 34px; padding: 0; justify-content: center; }
}

.un-backdrop {
  position: fixed;
  inset: 0;
  z-index: 60;
  background: rgba(15, 23, 42, .35);
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 64px 16px 16px;
}
.un-panel {
  width: 100%;
  max-width: 460px;
  max-height: calc(100vh - 96px);
  display: flex;
  flex-direction: column;
  background: #fff;
  border-radius: 14px;
  box-shadow: 0 20px 50px rgba(15, 23, 42, .2);
  overflow: hidden;
}
.un-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 16px 12px 20px;
  border-bottom: 1px solid rgb(226 232 240);
}
.un-title { font-size: 16px; font-weight: 800; color: rgb(15 23 42); }
.un-close {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 8px;
  color: rgb(100 116 139);
}
.un-close:hover { background: rgb(241 245 249); }
.un-list { overflow-y: auto; padding: 6px 20px 16px; }
.un-entry { padding: 14px 0; border-bottom: 1px solid rgb(241 245 249); }
.un-entry:last-child { border-bottom: 0; }
.un-meta { display: flex; align-items: center; gap: 6px; }
.un-date { font-size: 12px; color: rgb(100 116 139); font-variant-numeric: tabular-nums; }
.un-new {
  font-size: 10px;
  font-weight: 800;
  color: rgb(37 99 235);
  background: rgb(239 246 255);
  border-radius: 4px;
  padding: 1px 5px;
}
.un-entry-title { margin-top: 2px; font-size: 14px; font-weight: 700; color: rgb(15 23 42); }
.un-items { margin-top: 6px; padding-left: 16px; list-style: disc; font-size: 13px; line-height: 1.6; color: rgb(51 65 85); }

.un-fade-enter-active, .un-fade-leave-active { transition: opacity .15s; }
.un-fade-enter-from, .un-fade-leave-to { opacity: 0; }
</style>
