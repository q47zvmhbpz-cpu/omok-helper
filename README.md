# 오목 도우미

오목의달인 AI 대결 화면을 캡처하면, 아이폰 Safari 안에서 [Rapfi](https://github.com/dhbloo/rapfi) 엔진(렌주룰)이 최선의 수를 계산해 캡처 화면 위에 표시합니다.

- 사용: https://q47zvmhbpz-cpu.github.io/omok-helper/
- 단축어 설정: [docs/shortcut.md](docs/shortcut.md)

<img src="docs/screenshot.png" width="360" alt="실행 화면">

## 구조

| 경로 | 내용 |
|---|---|
| `web/` | 정적 페이지 (GitHub Pages로 배포) |
| `web/recognize.js` | 스크린샷 → 15×15 판 인식 |
| `web/engine.js`, `web/engine-worker.js` | Rapfi WebAssembly를 Web Worker에서 구동 |
| `web/engine/` | Rapfi 빌드 결과 (렌주 15×15 가중치 포함) |
| `engine/build.sh` | Rapfi → WebAssembly 빌드 스크립트 (emsdk 필요) |
| `tests/` | Node + Playwright 테스트 |

## 개발

```bash
npm install
npm test
```

엔진 다시 빌드: emsdk를 활성화한 뒤 `./engine/build.sh`.

## 라이선스

Rapfi와 그 가중치는 GPL-3.0입니다. 이 저장소의 코드도 GPL-3.0으로 배포합니다.
