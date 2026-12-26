# 로컬 개발

WXT, Vue 3, TypeScript, Tailwind CSS, shadcn-vue를 사용합니다. Node.js LTS와 `package.json`에 지정된 pnpm으로 저장소 루트에서 실행하세요.

```sh
git clone https://github.com/ntnyq/x-toolkit.git
cd x-toolkit
pnpm install
```

`pnpm dev`는 Chrome, `pnpm dev:firefox`는 Firefox를 실행하고 WXT가 변경을 감지합니다. [문서](./docs.md)는 별도 작업 공간입니다.

## 소스에서 빌드 {#build}

- Chrome / Edge는 `pnpm build` 후 확장 프로그램 개발자 모드에서 `dist/chrome-mv3`를 압축 해제된 확장 프로그램으로 로드합니다.
- Firefox 140 이상은 `pnpm build:firefox` 후 `about:debugging#/runtime/this-firefox`에서 `dist/firefox-mv3/manifest.json`을 임시 로드합니다. 재시작 시 제거되며 영구 설치에는 Mozilla 서명이 필요합니다.

변경 후 다시 빌드하고 확장 프로그램과 X를 새로고침합니다. 버튼이 중복되면 다른 버전을 끄세요. `pnpm zip`과 `pnpm zip:firefox`는 `dist/`에 배포 파일을 만듭니다.

## 커밋 전 확인

```sh
pnpm test
pnpm format:check
pnpm lint
pnpm typecheck
pnpm build
pnpm build:firefox
pnpm docs:build
pnpm site:typecheck
pnpm site:build
```

`tests/`의 Vitest로 파싱, URL과 메시지, 대기열, 복구, 일괄 저장, 중복, 기록, 파일명, 번역을 검증합니다. 좁은 화면의 조작도 확인하고 모의 환경, 실제 X, Firefox 검증을 구분해 기록합니다.

## 번역과 공용 리소스

`locales/`의 `en`, `zh_CN`, `zh_TW`, `ja`, `ko`에서 YAML 구조, `$1`과 파일명 변수를 일치시킵니다. 자동은 브라우저 언어를 따르며 미지원 시 영어를 사용합니다. 변경 후 화면을 다시 여세요. `i18n.t('theme.title')`처럼 참조합니다. WXT는 타입이 있는 키와 `__MSG_extension_name__` 등의 참조를 생성합니다. 아이콘은 `assets/images/toolkit.svg`, 공용 처리는 `@ntnyq/utils`, URL 검증은 프로젝트 함수를 사용합니다.
