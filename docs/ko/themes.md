# 테마

도구 모음이나 플로팅 패널에서 **설정 → 모양**을 여세요. 기본 Grok은 무채색으로 배경에 따라 기본 버튼을 흰색 또는 검은색으로 바꿉니다. 12개 테마 색상이나 직접 지정한 RGB를 사용할 수 있습니다. 기기에 저장하고 열린 화면에 반영합니다.

`rgb(29, 155, 240)`, `rgb(29 155 240)`, `29, 155, 240` 형식으로 각 값은 0에서 255 사이의 정수입니다. 투명도 및 다른 CSS 식은 지원하지 않습니다. 적용하면 흰색과 검은색 중 대비가 높은 글자색을 씁니다. Grok을 선택하면 초기화됩니다.

[Alt + K](./guide/getting-started#command-palette) · “모드”를 검색하여 라이트, 다크, 시스템 또는 X 모드를 선택하세요. 기본적으로 X에서는 X의 색상을, 확장 프로그램의 별도 페이지에서는 시스템 설정을 따릅니다. 이 설정은 기기에 저장되며 확장 프로그램 화면에만 적용됩니다.

![다크 모드의 테마와 미리보기](/screenshots/ko/appearance.webp)

## 설정 사이드바 {#settings-sidebar}

넓은 화면에서는 상단 표시줄 왼쪽 버튼으로 사이드바를 접거나 펼칠 수 있습니다. 도움말과 정보는 하단에 고정됩니다.

사이드바를 펼치고 설정 오른쪽의 「사이드바 순서 변경」을 누르세요. 핸들을 끌거나 Tab으로 선택하고 ↑ 또는 ↓로 이동하세요. 끄는 중에 Esc를 누르면 이동이 취소됩니다. 「완료」를 누르면 핸들이 숨겨집니다. 순서는 기기에 저장되어 좁은 화면의 메뉴에도 적용됩니다. 모양 설정에서 순서를 초기화해도 다른 설정은 유지됩니다.

## 사용자 지정 CSS

확장 페이지에서는 `:root`, X의 패널과 버튼은 사용자 스타일로 변경합니다.

```css
x-toolkit,
x-toolkit-download-button,
x-toolkit-download-icon {
  --xtk-accent: rgb(29, 155, 240);
  --xtk-on-accent: #000;
  --xtk-background: #fff;
  --xtk-input: #eff3f4;
  --xtk-ink: #0f1419;
  --xtk-line: #eff3f4;
}
```

| 변수                 | 용도                       |
| -------------------- | -------------------------- |
| `--xtk-accent`       | 기본 작업, 선택, 진행률    |
| `--xtk-on-accent`    | 강조색 위의 글자 및 아이콘 |
| `--xtk-background`   | 패널 및 페이지             |
| `--xtk-surface`      | 보조 영역 및 미리보기      |
| `--xtk-input`        | 입력란과 선택 배경         |
| `--xtk-ink`          | 본문과 아이콘              |
| `--xtk-muted`        | 보조 텍스트                |
| `--xtk-line`         | 구분선 및 테두리           |
| `--xtk-control-line` | 입력란과 보조 버튼 테두리  |
| `--xtk-hover`        | 마우스를 올린 배경         |
| `--xtk-danger`       | 오류                       |
| `--xtk-shadow`       | 패널과 버튼 그림자         |

자동 글자색은 설정에서 저장한 색상에만 적용됩니다. CSS에서는 `--xtk-on-accent`도 지정하세요. 내부 기본값은 `--xtk-default-*` 및 `--xtk-theme-*`입니다.

## 구현 및 검증

`assets/tailwind.css`에서 Tailwind CSS v4와 shadcn 색상을 연결하고 `assets/theme.css`에서 배경별 값을 정의합니다. WXT는 `cssInjectionMode: 'ui'`로 Shadow DOM에 주입합니다. Chromium에서 `@property`가 등록되지 않아 `assets/shadow-properties.css`로 초기화하며 업데이트 시 확인합니다.

`components/ui`는 shadcn-vue를 따르고 `components.json`과 `lib/utils.ts`로 추가 및 클래스 병합을 관리합니다. `useOverlayTarget`은 메뉴를 스크롤 영역 밖의 Shadow DOM 안에 둡니다. Esc로 메뉴를 닫고 다시 누르면 패널을 닫습니다. 설정과 시작 화면은 Sonner를 사용합니다. `utils/logger.ts`는 운영 환경에서 경고와 오류, 개발 시 디버그도 기록합니다. 응답 본문과 인증 정보는 기록하지 마세요.

이전 당시 Chromium 테스트 환경에서 설정 유지, 키보드 조작, 320px 다크 화면, 360px 메뉴, 선택 유지, 포커스 복구와 저장 실패 시 복원을 확인했습니다. 실제 X 다운로드는 제외했으며 Firefox는 빌드를 확인했습니다.
