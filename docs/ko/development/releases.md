# 업데이트 내역

## 미출시 변경 사항

AI 보조 커밋에는 `AGENTS.md`에 따라 [prepare-changelog](https://github.com/ntnyq/x-toolkit/blob/main/.agents/skills/prepare-changelog/SKILL.md)를 사용합니다. 사용자에게 영향을 주는 변경과 근거를 `docs/changelog/unreleased.yaml`에 5개 언어로 작성합니다. 내부 변경은 생략할 수 있습니다. 수동 `git commit`은 AI 서비스를 호출하지 않습니다.

`$prepare-changelog`로 현재 변경, 커밋 범위 또는 태그를 지정할 수 있습니다. 과거 기록을 보완할 때 다른 버전은 유지하고 미출시 항목은 출시 시 버전을 지정합니다.

## 출시

번역을 검토하고 커밋한 뒤 변경이 없는 상태에서 `pnpm release` 또는 `pnpm release --release 0.0.10`을 실행합니다. 사전 검증 후 내장 기록과 번역에 반영하고 출시한 항목을 초안에서 제거합니다. 날짜는 UTC 기준입니다. 버전, 기록, 번역과 초안을 함께 커밋합니다. `pnpm release:check`로 버전, 키, 자리표시자를 검증하며 GitHub Release에서도 태그 일치를 확인합니다.

버전을 직접 바꾼 경우 `pnpm release:prepare`를 실행하고 변경을 검토한 뒤 `pnpm release:check`를 실행합니다.

## 확장 프로그램에서 확인

첫 설치 시 시작 화면, 업데이트 시 오프라인에서도 볼 수 있는 `changelog.html`을 엽니다. WXT 개발 중, 같은 버전 재로딩, 브라우저만 업데이트할 때는 자동으로 열지 않습니다.
