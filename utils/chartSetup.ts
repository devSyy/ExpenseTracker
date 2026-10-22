// Chart.js 등록 — vue-chartjs 를 쓰는 파일에서 `import '~/utils/chartSetup'` 로 불러온다.
//
// 예전에는 전역 플러그인(plugins/chartjs.client.ts)에서 등록했지만, 그러면 차트가 없는
// 페이지(설정·계약·기념일 등)까지 첫 로딩에 Chart.js(수백 KB)가 실린다.
// 차트를 그리는 컴포넌트/페이지가 이 모듈을 import 하면 Chart.js 는 그 청크에만 들어가고,
// 등록은 모듈이 처음 평가될 때 한 번만 일어난다.
import {
  Chart as ChartJS,
  Title,
  Tooltip,
  Legend,
  ArcElement,
  BarElement,
  LineElement,
  PointElement,
  CategoryScale,
  LinearScale,
  Filler
} from 'chart.js'

ChartJS.register(
  Title,
  Tooltip,
  Legend,
  ArcElement,
  BarElement,
  LineElement,
  PointElement,
  CategoryScale,
  LinearScale,
  Filler
)
// 한국어 친화 기본 설정
ChartJS.defaults.font.family =
  "Pretendard, -apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif"
ChartJS.defaults.color = '#475569'
