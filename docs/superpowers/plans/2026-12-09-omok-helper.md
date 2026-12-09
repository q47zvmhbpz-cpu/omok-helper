# 오목의달인 AI대결 도우미 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 스크린샷 한 장을 받아 15×15 판을 인식하고, Rapfi(WASM, 렌주룰)로 최선의 수를 계산해 스크린샷 위에 표시하는 정적 웹페이지와 iOS 단축어 안내.

**Architecture:** Rapfi를 Emscripten으로 싱글 스레드 빌드해 Web Worker에서 Gomocup 프로토콜로 구동한다. 판 인식은 순수 JS(격자선 투영 + 교차점 밝기 분류)다. UI는 의존성 없는 단일 페이지이고, Service Worker로 오프라인 캐시한다. GitHub Pages로 호스팅한다.

**Tech Stack:** Emscripten(emsdk latest), Rapfi(dhbloo/rapfi HEAD) + rapfi-networks(renju bs15), vanilla JS(ES modules), Node 22 + Playwright(Chromium) 테스트.

**Spec:** `docs/design.md`

## Global Constraints
- 규칙: 렌주(Gomocup `INFO rule 4`), 판 15×15.
- 대상: iPhone 15, 최신 iOS Safari. WASM 두 벌(`rapfi-single-simd128`, `rapfi-single`)을 두고, `WebAssembly.validate`로 SIMD 지원 여부를 판별해 고른다.
- 계산 시간: 기본 3000ms, 사용자 조절 범위 1000~10000ms.
- 외부 런타임 의존성 없음(CDN 금지). 모든 파일은 같은 출처에서 제공한다.
- UI 문구는 한국어.
- 페이지에 Rapfi(GPL-3.0) 출처 링크를 표기한다.

## Review Focus
1. 흑−백 개수가 0/1이 아닌 판(인식 오류, 무르기 후) → 경고를 띄우되 계산은 차례 토글 값으로 진행해야 한다. (Task 4 테스트)
2. 판이 가득 차거나 이미 5목이 완성된 판 → 엔진이 멈추지 않고 "둘 곳 없음/종료된 판"을 표시해야 한다. (Task 2 테스트)
3. `#img=` 값이 손상되었거나 판이 없는 이미지 → 예외 없이 "판을 찾지 못함"과 붙여넣기·사진 선택 버튼을 보여야 한다. (Task 4 테스트)
4. 흑 차례에 금수 자리가 최선처럼 보이는 국면 → Rapfi가 금수를 추천하지 않아야 한다. (Task 2 테스트: 3-3 금수점이 있는 국면)
5. 같은 탭에서 해시만 바뀌어 다시 열리는 경우 → 엔진을 다시 로드하지 않고 새 판을 계산해야 한다. (Task 4 테스트)

---

### Task 1: Rapfi WASM 빌드 (렌주 가중치만 포함)

**Files:**
- Create: `engine/build.sh`, `engine/config.toml`, `engine/wasm_preloads.txt`
- Output: `web/engine/rapfi-single.{js,wasm,data}`, `web/engine/rapfi-single-simd128.{js,wasm,data}`
- Test: `tests/engine-node.test.mjs`

**Interfaces:**
- Produces: `Rapfi(moduleOverrides) → Promise<Module>` (MODULARIZE, `EXPORT_NAME=Rapfi`). `Module.sendCommand(str)`, `Module.onReceiveStdout(line)` (preamble.js 그대로).

- [ ] Step 1: `build.sh`: emsdk 설치·활성화 → rapfi를 `vendor/rapfi`에 고정 커밋으로 클론 → `Networks/wasm_preloads.txt`를 우리 목록으로 교체(`config.toml@config.toml`, `mix9svq/mix9svqrenju_bs15_black.bin.lz4@/`, `mix9svq/mix9svqrenju_bs15_white.bin.lz4@/`) → `emcmake cmake -DNO_COMMAND_MODULES=ON -DNO_MULTI_THREADING=ON [-DUSE_WASM_SIMD=ON]` 두 번 빌드 → `web/engine/`로 복사.
- [ ] Step 2: `config.toml`은 `gomocalc-mix9svq.toml`을 복사해서 `[[model.evaluator.weights]]`를 렌주 항목 하나만 남긴다.
- [ ] Step 3: 실패 테스트 작성 — `engine-node.test.mjs`:
  - `START 15`, `INFO rule 4`, `INFO timeout_turn 2000`을 보낸다.
  - 백 4개가 일렬로 열린 4(`7,7 8,7 9,7 10,7`, 흑 차례로 흑 돌 4개 임의 배치)인 BOARD를 보낸다.
  - 응답이 `6,7` 또는 `11,7`이어야 한다(막기).
- [ ] Step 4: 금수 테스트 — 흑 차례이고 흑 3-3 금수점이 유일한 "공격수"처럼 보이는 국면에서 응답이 그 금수점이 아니어야 한다(국면은 빌더가 구성하고, Rapfi 내부 `isForbidden`으로 금수 여부를 교차 확인).
- [ ] Step 5: 종료된 판 테스트 — 이미 5목인 판, 가득 찬 판에서 10초 안에 응답(또는 ERROR)이 오고 프로세스가 멈추지 않아야 한다.
- [ ] Step 6: 빌드 실행 → `node --test tests/engine-node.test.mjs` 통과 → 커밋.

### Task 2: 엔진 Worker 래퍼

**Files:**
- Create: `web/engine-worker.js`, `web/engine.js`
- Test: `tests/engine.test.mjs`(Playwright, 브라우저 안에서 실행)

**Interfaces:**
- Consumes: Task 1의 `Rapfi`, `sendCommand`, `onReceiveStdout`.
- Produces (`web/engine.js`):
  - `class Engine { static async create(): Engine; analyze(board: number[][], toMove: 1|2, timeMs: number): Promise<Result>; }`
  - `board[y][x]`: 0 빈칸, 1 흑, 2 백.
  - `Result = { move: {x,y} | null, evalText: string, winRate: number|null, mateIn: number|null, status: 'ok'|'gameover'|'error' }`
- 프로토콜:
  - 매 분석마다 `START 15` → `INFO rule 4` → `INFO timeout_turn <ms>` → `INFO timeout_match 100000000` → `BOARD` → 각 돌 `x,y,f` → `DONE`.
  - `f`는 두는 쪽 돌이면 1, 상대 돌이면 2다.
  - 응답의 `x,y` 줄이 수다. `MESSAGE`/`DEBUG` 줄에서 평가값(`ev`), 승률, mate(`+M`, `-M`)를 파싱한다.
- [ ] Step 1: 실패 테스트: Task 1의 막기 국면에서 `analyze`가 `{x:6|11, y:7}`을 반환. 5목 완성판은 `status:'gameover'`. 두 번째 `analyze` 호출은 엔진을 다시 만들지 않는다(Worker 생성 횟수 1).
- [ ] Step 2: 구현 — Worker 안에서 모듈을 한 번만 로드한다. 종료된 판(5목 존재, 빈칸 없음)은 엔진에 보내기 전에 JS에서 판별한다.
- [ ] Step 3: 테스트 통과 → 커밋.

### Task 3: 판 인식

**Files:**
- Create: `web/recognize.js`
- Test: `tests/recognize.test.mjs`, `tests/fixtures/make-boards.mjs`(합성 스크린샷 생성)

**Interfaces:**
- Produces: `recognize(img: {width, height, data: Uint8ClampedArray}) → { ok: boolean, board: number[][], grid: {x0, y0, dx, dy}, warnings: string[] }`. 교차점 (i,j)의 화면 좌표는 `(x0 + i*dx, y0 + j*dy)`.
- 알고리즘:
  1. 휘도 Y를 계산한다.
  2. 행마다, 그 픽셀이 위아래 ±3px보다 25 이상 어두운 "얇은 선" 픽셀의 개수를 세어 프로파일을 만든다. 열도 같은 방법으로 만든다.
  3. 간격 `d ∈ [width/40, width/14]`, 시작 `o`를 전수 탐색해서 `Σ_{k=0..14} profile[o+k·d]`(±1px 허용)를 최대화한다. 가로·세로 각각 한다.
     돌이 선을 가리므로 프로파일 합의 상위값으로 고르고, `dx/dy` 비가 1±0.05가 아니면 실패로 본다.
  4. 각 교차점에서 반지름 `0.38·d` 원 안의 평균 휘도 m을 잰다. 판 배경 휘도 B는 칸 중심(교차점 사이) 샘플의 중앙값으로 정한다.
     `m < B−45`이면 흑, `m > B+30`이고 원 안 표준편차가 작으면 백, 아니면 빈칸이다.
     임계값은 픽스처에 맞춰 빌더가 조정한다.
  5. 흑−백 ∉ {0,1}이면 warnings에 `'count'`를 넣는다.
- [ ] Step 1: 픽스처 생성기 — Playwright 캔버스로 합성 판을 그린다. 조건 4종: 나무색·회색 배경, 마지막 수 빨간 점, 좌표 글자, 상하단 UI 막대. 각각 정답 board JSON과 함께 PNG로 저장한다.
- [ ] Step 2: 실패 테스트 — 각 픽스처에서 `board`가 정답과 225칸 모두 일치하고, 격자 좌표 오차가 2px 이내여야 한다. 판이 없는 사진(단색·잡음)은 `ok:false`.
- [ ] Step 3: 구현 → 통과 → 커밋.
- [ ] Step 4 (실제 화면 확보 시): 오목의달인 실제 스크린샷을 `tests/fixtures/real/`에 넣고 정답을 수작업으로 만들어 같은 테스트를 돌린다. 실패하면 임계값을 조정한다.

### Task 4: 페이지 UI와 흐름

**Files:**
- Create: `web/index.html`, `web/app.js`, `web/style.css`
- Test: `tests/app.test.mjs`(Playwright, iPhone 15 에뮬레이션)

**Interfaces:**
- Consumes: `Engine`(Task 2), `recognize`(Task 3).
- 입력 경로: `location.hash`의 `#img=<base64 JPEG/PNG>`, `hashchange` 이벤트, "붙여넣기"(`navigator.clipboard.read`), "사진 선택"(`<input type=file accept=image/*>`).
- 화면(세로, 위에서 아래):
  - 스크린샷 + 추천 위치 빨간 원(반지름 0.45·d, 두께 4px)
  - 상태 줄: "흑 차례 · 승률 62% · 필승 7수"
  - 인식된 미니 판: 칸을 탭하면 빈칸→흑→백→빈칸 순으로 바뀌고 다시 계산
  - 흑/백 차례 토글
  - 계산 시간 슬라이더(1~10초, `localStorage` 저장)
  - Rapfi 출처 링크
- [ ] Step 1: 실패 테스트:
  - (a) 합성 픽스처를 `#img=`로 열면 10초 안에 원이 정답 수 위치(±0.3d)에 그려진다.
  - (b) 손상된 base64 → "판을 찾지 못했어요" 문구와 두 버튼이 보인다.
  - (c) 흑3·백0 판 → 경고 문구가 보이고, 토글 값으로 계산한다.
  - (d) 같은 탭에서 해시만 바꿔도 다시 계산하고, Worker는 1개다.
  - (e) 미니 판 탭 → 다시 계산한다.
- [ ] Step 2: 구현 → 통과 → 커밋.

### Task 5: 오프라인 캐시, 단축어 안내, 배포

**Files:**
- Create: `web/sw.js`, `web/manifest.webmanifest`, `docs/shortcut.md`, `.github/workflows/pages.yml`
- [ ] Step 1: `sw.js` — 설치 시 `index.html`, JS, `engine/*`를 캐시하고 cache-first로 응답한다. 버전 문자열을 바꾸면 갱신된다. 테스트: Playwright에서 한 번 로드 → 오프라인 전환 → 새로고침 → 엔진 분석 성공.
- [ ] Step 2: `docs/shortcut.md`(한국어) 단축어 동작 순서:
  1. 스크린샷 찍기
  2. 이미지 크기 조절(너비 720)
  3. 이미지 변환(JPEG, 품질 0.7)
  4. Base64로 인코딩(줄바꿈 없음)
  5. 텍스트 `https://<주소>/#img=` + Base64
  6. URL 열기

  대체 단축어(클립보드 복사 → URL 열기)와 뒷면 탭 연결 방법(설정 › 손쉬운 사용 › 터치 › 뒷면 탭)도 쓴다.
- [ ] Step 3: GitHub Actions로 `web/`를 Pages에 배포한다. 엔진 산출물은 빌드 시간이 길어서 저장소에 커밋한다(약 25MB, 파일당 100MB 제한 이하).
- [ ] Step 4: 배포 URL에서 Playwright 스모크 테스트 → 사용자에게 URL과 단축어 안내를 전달한다.
