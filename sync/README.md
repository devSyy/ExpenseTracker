# expense-sync — ExpenseTracker 동기화 API

Cloudflare Workers + D1. 서버는 암호문만 저장한다. 설계: "ExpenseTracker 데이터 동기화·백업 시스템 설계서".

## 최초 셋업 (Windows, sync 폴더에서)

```bat
npm install
npx wrangler login
npx wrangler d1 create expense-sync
:: 출력된 database_id 를 wrangler.toml 에 붙여 넣는다
npm run db:init
npm run deploy
:: → https://expense-sync.<계정>.workers.dev
```

앱 빌드 시 API 주소를 넘긴다 (gh-pages-deploy.bat / Docker 빌드 모두):

```bat
set NUXT_PUBLIC_SYNC_API=https://expense-sync.<계정>.workers.dev
```

커스텀 도메인으로 옮기면 `wrangler.toml`의 `ALLOWED_ORIGINS`에 새 origin을 추가하고 다시 배포한다.

## 서버 복원 (설계서 7.7)

```bat
npx wrangler d1 time-travel restore expense-sync --timestamp=<UNIX초>
npx wrangler d1 execute expense-sync --remote --command "UPDATE spaces SET epoch = epoch + 1"
```

두 번째 줄을 빠뜨리면 일부 기기가 레코드를 영구히 건너뛴다. 반드시 함께 실행한다 (`sync-restore.bat`).

## 테스트

```bat
npm run db:init:local
npx wrangler dev --local --test-scheduled
node test/api.test.mjs http://127.0.0.1:8787
```

두 기기 E2E (Python Playwright): 앱을 `NUXT_PUBLIC_SYNC_API=http://127.0.0.1:8787`로 generate 해서 localhost:3000에 띄운 뒤
`python test/e2e_two_devices.py`.
