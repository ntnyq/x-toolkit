# 문서 관리

VitePress는 pnpm의 `docs` 작업 공간에서 실행합니다. 루트에서 `pnpm install`을 실행하고 공용 `pnpm-lock.yaml`을 사용합니다.

## 로컬 확인

- `pnpm docs:dev` — 변경 사항을 자동 반영하는 개발 서버
- `pnpm docs:build` — 링크 검사 후 `docs/.vitepress/dist/`에 출력
- `pnpm docs:preview` — 마지막 빌드 미리보기. 수정 후 다시 빌드하세요.

## 페이지 추가

`docs/guide/` 또는 `docs/development/`에 영어 원문을 놓고 같은 상대 경로로 `docs/zh/`, `docs/zh-TW/`, `docs/ja/`, `docs/ko/`에 번역을 추가합니다. `docs/.vitepress/config.ts`와 `labels.json`에 탐색 메뉴를 추가합니다. 본문은 상대 링크를 사용하고 각 언어의 `index.md`와 공용 `docs/PRIVACY.md`도 갱신합니다. 좁은 화면에서도 언어 전환, 검색, 이미지를 확인합니다.

## 이미지 및 동영상 갱신

`pnpm screenshots`는 Playwright Chromium을 준비하고 확장 프로그램을 빌드한 뒤 임시 프로필로 로컬 예시를 표시합니다. 처음에는 인터넷 연결이 필요하고 동영상에는 libx264 및 AAC 지원 FFmpeg와 ffprobe가 필요합니다.

- `pnpm screenshots --concurrency 2` — 동시에 처리할 언어 수를 양의 정수로 지정합니다. 기본값은 2입니다.
- `pnpm screenshots --only web` — 5개 언어의 이미지를 `screenshots/web/`에 출력
- `pnpm screenshots --only store` — 스토어 이미지 생성. 01부터 05까지는 권장, 06부터 08까지는 대체용입니다.
- `pnpm screenshots --only video --locale ko` — 이 언어만 녹화합니다. `--locale`을 생략하면 모든 언어가 대상입니다.

`scripts/screenshots/`의 `capture.ts`, `captions.json`과 HTML을 확인하세요. `music.m4a`는 녹화 시간에 맞게 페이드 처리합니다. `screenshots/chrome-store/`의 동영상은 공식 사이트에서만 복사하고 재생 시 로드합니다. 두 사이트 모두 개발 시작 및 빌드 시 이미지를 `public/screenshots/`에 복사합니다.

## Vercel

루트를 `docs`로 지정하고 외부 공용 파일에 대한 접근을 허용합니다. `docs/vercel.json`이 `pnpm build`를 실행하고 `.vitepress/dist/`를 게시합니다. `x-toolkit-docs.ntnyq.dev` DNS 설정 후 각 언어의 홈과 `/ko/guide/downloads` 등에서 새로고침을 확인하세요.
