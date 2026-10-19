// <input type="date"> 연도를 4자리까지만 허용한다.
// 크롬/엣지는 연도 칸에 최대 6자리까지 입력되므로(예: 202611-01-01) 전역에서 잘라낸다.
// document 캡처 단계에서 처리하기 때문에 각 컴포넌트의 v-model 핸들러가
// 호출되기 전에 el.value 가 이미 4자리로 보정돼 있다 → 개별 input 수정 불필요.
const OVER_YEAR = /^(\d{4})\d+(-\d{2}-\d{2})$/

function clampYear(e: Event) {
  const el = e.target
  if (!(el instanceof HTMLInputElement) || el.type !== 'date') return
  const m = OVER_YEAR.exec(el.value)
  if (m) el.value = m[1] + m[2]
}

export default defineNuxtPlugin(() => {
  document.addEventListener('input', clampYear, true)
  document.addEventListener('change', clampYear, true)
})
