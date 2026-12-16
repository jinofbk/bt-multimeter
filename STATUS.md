# 블루투스 멀티미터 시험기

> OWON OW18E·ZOYI ZT-300AB 값을 크롬에서 받아 보기. 지금 상태와 다음 할 일은 README "## 상태" 절 한 곳에만 둠. 여기는 기능 체크 목록.

- [x] 두 기종 해석 코드 + 예제 15개 검사
- [x] 크롬 시험 페이지 (연결·큰 숫자·기록·CSV)
- [x] PC 로컬 서버 `serve.py` (8740) — 받은 값을 `frames.jsonl` 에 쌓음
- [x] 서버 → 페이지 실시간 명령 (`/events`, `/cmd`: info·say·write·reload)
- [x] 명령 통로 페이지 쪽 동작을 브라우저에서 확인 (reload·say·info)
- [x] ZT-300AB DC 전압·저항·통전·HOLD·대기 화면 대조 일치, 묶음(20+13바이트) 해석 버그 고침
- [x] ZOYI ZT-300AB 실기기 연결·수신 확인 (2026-12-16)
- [x] ZT-300AB 음수 부호 대조 일치
- [ ] ZOYI ZT-300AB AC 전압, 그 밖 기능(정전용량·주파수·온도 등) 대조
- [x] OWON OW18E 실기기 연결·수신 확인 (2026-12-16)
- [x] OWON OW18E DC 전압·음수 부호·저항·통전·HOLD·대기 화면 대조 일치, 묶음 해석·다시 연결 멈춤 고침
- [ ] OWON OW18E AC 전압, 그 밖 기능(전류·정전용량·주파수·온도 등) 대조
- [x] 통전 점검 기록 표 + 음성으로 이름 넣기 (명령으로 판정 시험까지)
- [x] 폰에서 열 주소: https://jinofbk.com/bt-multimeter/ (GitHub Pages, 저장소 jinofbk/bt-multimeter)
- [x] 통전 점검 방식 셋: 재고 나서 이름 / 목록 순서대로 / 이름 먼저
- [x] 화면 규칙 점검: 색 변수·토스트·축약어·폰 폭 360px 깨짐 수정
- [ ] 폰(S23)에서 실제로 써 보기: 연결, 재고 나서 이름 말하기(리드 뗀 뒤 마이크가 저절로 켜지는지·핀 이름 인식률), 목록 방식, 판정 기준 Ω
- [x] 아티팩트 "기판 도통 지도"를 `map.html` 로 옮기고 계기 판정 붙임. 데이터는 비공개 `jinofbk/board-data` (헤드리스 시험만)
- [x] 폰에 토큰 넣고 `map.html` 로 실제 기판 재 보기 (2026-12-16 CV-TEXT0 41건)
- [ ] 안드로이드 앱(APK)으로 감싸기 — 폰 크롬으로 부족할 때만

## 최종 목표

여러 곳을 통전 모드로 확인할 때 손으로 적지 않기. 계기가 삑/안 울림을 적고, 뭘 쟀는지는 말(또는 목록)로 알려 줌.
검사 방식의 본보기는 아티팩트 "기판 도통 지도"(기준 핀 하나 잡고 다른 핀을 훑어 쌍마다 삐/안 울림 기록).

## 이어서 작업할 때 알아둘 것

- PC 에서 `py serve.py` 로 열면(8740) 받은 값이 `frames.jsonl` 에 쌓이고 `POST /cmd` 로 페이지에 명령을 보낼 수 있음(README "원격 명령"). 폰 주소에서는 이 둘이 꺼져 있음.
- `dmm-parser.js` 나 `page-template.html` 을 고치면 README 의 명령으로 `index.html` 을 다시 만들고 `node test-parser.js`(30개) 를 돌림. 폰 주소는 main 에 올리면 1분쯤 뒤 바뀜.
- 폰 폭 확인: 이 PC 의 node 에는 Playwright 가 없지만 python 에는 있음(`from playwright.sync_api import sync_playwright`, viewport 폭 360 으로 바로 찍힘). 크롬 헤드리스를 직접 쓰면 창 폭이 500px 아래로 안 줄어 360px iframe 에 넣어 찍어야 함.
- `map.html` 시험: 정적 서버(`python -m http.server 8739`)로 열고 주소 끝에 `?feed` 를 붙이면 `window.feed("E2 F2 00 00 48 00")` 로 계기 값을 넣을 수 있음. 저장소 토큰은 localStorage `ghTok`.
