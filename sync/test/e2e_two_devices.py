# 두 기기(+QR 기기) E2E — 앱(localhost:3000)과 Worker(127.0.0.1:8787)를 띄운 뒤 실행
import json, re, glob, sqlite3, time
from playwright.sync_api import sync_playwright, expect

APP = 'http://localhost:3000'
results = []
def ok(name): results.append(name); print('  ok', name)

IE = [
  {"id":"ie-1","date":"2026-10-01","kind":"수입","category":"급여","description":"월급","paymentMethod":"","amount":3500000,"note":"","createdAt":"2026-10-01T00:00:00Z"},
  {"id":"ie-2","date":"2026-10-03","kind":"지출","category":"식비","description":"장보기","paymentMethod":"","amount":82000,"note":"","createdAt":"2026-10-03T00:00:00Z"}
]
TX = {"v":1,"savedAt":"2026-10-05T00:00:00Z","fileName":"card.xlsx","transactions":[
  {"id":"tx-1","date":"2026-10-04T03:00:00.000Z","description":"편의점","amount":4500,"category":"식비","paymentMethod":"삼성카드","costType":"변동비"},
  {"id":"mirror-x","date":"2026-10-03T03:00:00.000Z","description":"장보기","amount":82000,"category":"식비","paymentMethod":"","costType":"변동비","ieSourceId":"ie-2"}
]}

def ls(page, key):
    raw = page.evaluate(f"localStorage.getItem({json.dumps(key)})")
    return json.loads(raw) if raw else None

def wait_synced(page, timeout=20000):
    page.wait_for_function("() => { const o = JSON.parse(localStorage.getItem('sync:outbox:v1')||'[]'); return o.length === 0 }", timeout=timeout)

with sync_playwright() as p:
    browser = p.chromium.launch()
    A = browser.new_context().new_page(); B = browser.new_context().new_page(); C = browser.new_context().new_page()
    for pg in (A, B, C): pg.on('dialog', lambda d: d.accept('삭제') if d.type == 'prompt' else d.accept())
    for n, pg in (('A',A),('B',B),('C',C)): pg.on('console', lambda m, n=n: m.type in ('error','warning') and print(f'  [{n} console]', m.text[:200]))

    # ── A: 데이터 준비 후 동기화 시작
    A.goto(APP + '/settings'); A.wait_for_load_state('networkidle')
    A.evaluate(f"""() => {{
      localStorage.setItem('transactions:income-expense:v1', {json.dumps(json.dumps(IE))});
      localStorage.setItem('expense:transactions:v1', {json.dumps(json.dumps(TX))});
    }}""")
    A.reload(); A.wait_for_load_state('networkidle')
    A.get_by_role('button', name='동기화 시작').click()
    A.locator('.access .codes').wait_for(timeout=20000)
    codes = A.locator('.codes .code').all_inner_texts()
    acc_id, acc_key = codes[0].strip(), codes[1].strip()
    assert re.fullmatch(r'ET-[0-9A-Z]{4}-[0-9A-Z]{4}', acc_id), acc_id
    assert re.fullmatch(r'([0-9A-Z]{4}-){5}[0-9A-Z]{4}', acc_key), acc_key
    assert A.locator('.access-qr svg').count() == 1
    wait_synced(A)
    ok(f'A 공간 생성, 접속 정보·QR 표시, 전체 업로드 ({acc_id})')

    # ── B: 수동 입력 참여 (교체)
    B.goto(APP + '/settings'); B.wait_for_load_state('networkidle')
    B.get_by_role('button', name='접속 정보 입력').click()
    B.get_by_placeholder('ET-0000-0000').fill(acc_id.lower())          # 소문자 입력도 정규화
    bad = acc_key[:-1] + ('0' if acc_key[-1] != '0' else '1')
    B.get_by_placeholder('24자, 4자씩 끊어 입력').fill(bad)
    B.get_by_role('button', name='참여하기').click()
    expect(B.locator('.error-line')).to_contain_text('오타')
    ok('B 체크 문자 오타 → 서버 호출 전 차단')
    B.get_by_placeholder('24자, 4자씩 끊어 입력').fill(acc_key)
    B.get_by_role('button', name='참여하기').click()
    B.locator('.connected').wait_for(timeout=20000)
    try:
        B.wait_for_function("() => !!localStorage.getItem('transactions:income-expense:v1')", timeout=15000)
    except Exception:
        print('B status:', B.locator('.sync-status').inner_text(), ls(B, 'sync:cursor:v1'), B.evaluate("Object.keys(localStorage)"))
        raise
    ie_b = ls(B, 'transactions:income-expense:v1')
    assert sorted(x['id'] for x in ie_b) == ['ie-1', 'ie-2'], ie_b
    tx_b = ls(B, 'expense:transactions:v1')['transactions']
    assert [t['id'] for t in tx_b if not t.get('ieSourceId')] == ['tx-1'], tx_b
    assert not any(t['id'] == 'mirror-x' for t in tx_b), '미러 행이 동기화되면 안 됨'
    cats_a = sorted(c['name'] for c in ls(A, 'expense:categories:v1'))
    cats_b = sorted(c['name'] for c in ls(B, 'expense:categories:v1'))
    assert cats_a == cats_b
    ok('B 참여(교체): 수입/지출·거래·카테고리 일치, 미러 행 제외')

    # ── A에서 카테고리 추가 → B 지금 동기화
    A.get_by_role('button', name='숨기기').click()
    A.get_by_placeholder('새 지출 카테고리 이름').fill('동기화테스트')
    A.get_by_role('button', name='추가', exact=True).click()
    A.wait_for_timeout(500); wait_synced(A)
    B.get_by_role('button', name='지금 동기화').click()
    B.wait_for_function("() => (JSON.parse(localStorage.getItem('expense:categories:v1'))||[]).some(c => c.name === '동기화테스트')", timeout=15000)
    expect(B.locator('li', has_text='동기화테스트').first).to_be_visible()
    ok('A 카테고리 추가 → B 화면까지 반영')

    # ── B에서 삭제 → A 반영
    B.locator('li', has_text='동기화테스트').first.get_by_role('button', name='삭제').click()
    B.wait_for_timeout(500); wait_synced(B)
    A.get_by_role('button', name='지금 동기화').click()
    A.wait_for_function("() => !(JSON.parse(localStorage.getItem('expense:categories:v1'))||[]).some(c => c.name === '동기화테스트')", timeout=15000)
    ok('B 카테고리 삭제 → A 반영 (tombstone)')

    # ── 서버에는 평문이 없어야 함
    dbs = glob.glob('/home/claude/ExpenseTracker/sync/.wrangler/state/v3/d1/**/*.sqlite', recursive=True)
    blob_text = ''
    for f in dbs:
        try:
            con = sqlite3.connect(f); blob_text += ' '.join(r[0] for r in con.execute('select blob from records')); con.close()
        except Exception: pass
    assert blob_text and '편의점' not in blob_text and '동기화테스트' not in blob_text and 'ie-1' not in blob_text
    ok('서버 D1에 거래·카테고리 평문 없음')

    # ── C: 접속 QR 링크로 진입 (합치기)
    raw_id = acc_id.replace('-', ''); raw_key = acc_key.replace('-', '')
    C.goto(f'{APP}/#join={raw_id}.{raw_key}'); C.wait_for_load_state('networkidle')
    C.wait_for_url(re.compile(r'/settings/?$'), timeout=10000)
    assert '#join' not in C.url
    assert '#join' not in C.evaluate('history.length > 1 ? "" : location.href'), 'history 확인'
    expect(C.get_by_placeholder('ET-0000-0000')).to_have_value(acc_id)
    C.get_by_label('합치기').check() if C.get_by_label('합치기').count() else C.locator('input[value=merge]').check()
    C.get_by_role('button', name='참여하기').click()
    C.locator('.connected').wait_for(timeout=20000)
    C.wait_for_function("() => !!localStorage.getItem('transactions:income-expense:v1') && JSON.parse(localStorage.getItem('sync:cursor:v1')).seq > 0", timeout=15000)
    assert sorted(x['id'] for x in ls(C, 'transactions:income-expense:v1')) == ['ie-1', 'ie-2']
    ok('C 접속 QR 링크 → 주소에서 비밀값 제거, 자동 입력, 합치기 참여')

    # ── 접속 정보 재표시 60초 자동 숨김
    A.get_by_role('button', name='접속 정보 보기').click()
    expect(A.locator('.access')).to_be_visible()
    expect(A.locator('.access')).to_contain_text('초 후 자동으로 숨깁니다')
    ok('A 접속 정보 재표시 (확인 후, 자동 숨김 카운트다운)')

    # ── 기기 해제: 로컬 데이터 유지
    C.get_by_role('button', name='이 기기 해제').click()
    C.get_by_role('button', name='동기화 시작').wait_for()
    assert ls(C, 'sync:config:v1') is None and len(ls(C, 'transactions:income-expense:v1')) == 2
    ok('C 기기 해제: 키·설정 삭제, 로컬 데이터 유지')

    # ── 초기화는 이 기기에만, '동기화 저장'으로 전파
    def has_cat(pg, name):
        return any(c['name'] == name for c in (ls(pg, 'expense:categories:v1') or []))
    def add_cat(pg, name):
        pg.get_by_placeholder('새 지출 카테고리 이름').fill(name)
        pg.get_by_role('button', name='추가', exact=True).click()
        pg.wait_for_timeout(500); wait_synced(pg)
    def sync(pg):
        pg.get_by_role('button', name='지금 동기화').click(); pg.wait_for_timeout(1500)

    add_cat(A, '보류테스트'); sync(B)
    assert has_cat(B, '보류테스트')
    A.get_by_role('button', name='기본값으로 초기화').click()
    A.wait_for_timeout(1500)
    assert not has_cat(A, '보류테스트')
    assert 'expense:categories:v1' in (ls(A, 'sync:held:v1') or [])
    sync(B)
    assert has_cat(B, '보류테스트'), '초기화가 다른 기기로 전파되면 안 됨'
    expect(A.locator('.held')).to_contain_text('이 기기에서만 초기화')
    ok('A 카테고리 초기화 → 이 기기에만 적용, B 유지, 보류 안내 표시')

    A.goto(APP + '/guide'); A.wait_for_load_state('networkidle')
    expect(A.locator('.held-notice')).to_contain_text('이 기기에만 적용')
    A.goto(APP + '/settings'); A.wait_for_load_state('networkidle')
    expect(A.locator('.held-notice')).to_have_count(0)
    ok('다른 화면 하단 안내 표시, 설정 화면에서는 숨김')

    add_cat(B, '원격추가'); sync(A)
    assert not has_cat(A, '원격추가'), '보류 중인 키는 원격 변경을 받지 않음'
    A.get_by_role('button', name='동기화 저장').click()
    A.wait_for_function("() => !localStorage.getItem('sync:held:v1')", timeout=10000)
    wait_synced(A); sync(B)
    assert not has_cat(B, '보류테스트') and not has_cat(B, '원격추가')
    assert sorted(c['name'] for c in ls(A, 'expense:categories:v1')) == sorted(c['name'] for c in ls(B, 'expense:categories:v1'))
    ok('동기화 저장 → A의 초기화 상태가 B에 반영, 두 기기 일치')

    add_cat(A, '되돌림테스트'); sync(B)
    A.get_by_role('button', name='기본값으로 초기화').click(); A.wait_for_timeout(1500)
    assert not has_cat(A, '되돌림테스트')
    A.get_by_role('button', name='서버 데이터로 되돌리기').click()
    A.wait_for_function("() => !localStorage.getItem('sync:held:v1') && (JSON.parse(localStorage.getItem('expense:categories:v1'))||[]).some(c => c.name === '되돌림테스트')", timeout=15000)
    expect(A.locator('li', has_text='되돌림테스트').first).to_be_visible()
    sync(B); assert has_cat(B, '되돌림테스트')
    ok('서버 데이터로 되돌리기 → A 복원, B 영향 없음')

    # ── 공간 삭제 → B는 401로 차단 안내
    A.get_by_role('button', name='공간 삭제').click()
    A.get_by_role('button', name='동기화 시작').wait_for(timeout=10000)
    B.get_by_role('button', name='지금 동기화').click()
    expect(B.locator('.sync-status')).to_contain_text('공간이 폐기', timeout=10000)
    ok('A 공간 삭제 → B 401, 재참여 안내')

    browser.close()
print(f'\n{len(results)} passed')
