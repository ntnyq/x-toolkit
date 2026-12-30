# 外观主题

从工具栏弹窗或悬浮面板打开 **设置 → 外观**。默认主题 Grok 使用中性色背景，主按钮根据背景切换黑白配色。可以从 12 种预设中选择强调色，也可以自定义 RGB 颜色。扩展将设置保存在本地，并同步更新已打开的扩展界面。

自定义颜色支持 `rgb(29, 155, 240)`、`rgb(29 155 240)` 或 `29, 155, 240`。每个通道的取值范围为 0 到 255 的整数，不支持透明度和其他 CSS 表达式。点击 **应用颜色** 后，按钮文字会使用与背景对比度更高的黑色或白色。点击 **Grok · 默认** 可恢复默认设置。

[Alt + K](./guide/getting-started#command-palette) · 搜索「外观」可切换浅色、深色、跟随系统或跟随 X。默认跟随 X，扩展独立页面默认跟随系统。显示模式保存在本机，仅影响扩展界面。

![深色模式下的主题色与控件预览](/screenshots/zh-CN/appearance.webp)

<span id="设置侧栏"></span>

## 设置侧栏 {#settings-sidebar}

在宽屏设置页中，点击顶栏左侧的按钮可收起或展开侧栏。「使用帮助」和「关于」固定在底部。

展开侧栏，点击「设置」右侧的「调整侧栏顺序」。拖动手柄，或用 Tab 键聚焦手柄后按 ↑ 或 ↓ 移动菜单项。拖动时按 Esc 可取消本次移动。点击「完成排序」收起手柄。顺序自动保存在本机，窄屏下拉菜单沿用该顺序。

在 **设置 → 外观 → 设置侧栏** 点击 **恢复默认顺序**，其他偏好设置保持不变。

## 自定义 CSS

在扩展页面中，可在 `:root` 上覆盖公开变量。在 X 页面中，可通过用户样式表分别设置悬浮面板（`x-toolkit`）和帖子下载按钮（`x-toolkit-download-button`）的样式。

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

| 变量                 | 用途                     |
| -------------------- | ------------------------ |
| `--xtk-accent`       | 主要操作、选中状态和进度 |
| `--xtk-on-accent`    | 强调色背景上的文字和图标 |
| `--xtk-background`   | 面板和页面背景           |
| `--xtk-surface`      | 次级区域和预览背景       |
| `--xtk-input`        | 输入框和选中主题的背景   |
| `--xtk-ink`          | 正文和图标按钮           |
| `--xtk-muted`        | 辅助文字                 |
| `--xtk-line`         | 分隔线和面板边框         |
| `--xtk-control-line` | 输入框和次要按钮边框     |
| `--xtk-hover`        | 悬停背景                 |
| `--xtk-danger`       | 错误文字                 |
| `--xtk-shadow`       | 面板和悬浮按钮阴影       |

通过 CSS 设置强调色时，请同时设置 `--xtk-on-accent` 以保证文字清晰。自动前景色仅适用于在设置页保存的颜色。扩展内部使用 `--xtk-default-*` 和 `--xtk-theme-*` 作为回退值。

## 界面实现

`assets/tailwind.css` 是共享的 Tailwind CSS v4 入口，将 shadcn 语义色映射到上述变量。`assets/theme.css` 定义三种背景的默认值。WXT 通过 `cssInjectionMode: 'ui'` 将样式注入各个 Shadow DOM，避免影响 X 页面。Chromium 不会注册 Shadow DOM 内的 `@property` 声明，因此 `assets/shadow-properties.css` 会初始化相关属性。升级 Tailwind 时需复查这些默认值。

`components/ui` 中的组件遵循 shadcn-vue 结构，`components.json` 配置新增组件，`lib/utils.ts` 合并条件类名并处理冲突。`useOverlayTarget` 提供下拉菜单的挂载容器，使菜单位于 Shadow DOM 内、面板滚动区域外。按 Escape 先关闭菜单，再关闭面板。保存位置选项使用 Switch，表单控件共用 Label。可拖动的悬浮按钮保留原生按钮以捕获指针。

设置页和欢迎页各使用一个 Sonner 通知容器，校验和存储错误显示在对应控件旁。`utils/logger.ts` 使用 `consola/browser`，生产环境记录警告和错误，开发环境还记录调试信息。禁止记录响应正文或凭据。

## 迁移验证

迁移到 shadcn 时，在独立的 Chromium 扩展环境中验证了设置持久化、弹窗方向键操作以及 320 像素宽的深色设置页。页面无横向溢出，axe 未报告 WCAG 2A/2AA 违规。双视频模拟页面覆盖了部分选中状态、切换标签后的选择保留以及独立 Shadow DOM 中的 Escape 操作和焦点恢复。Firefox 仅验证了构建。

[模拟数据下的悬浮面板](../screenshots/shadcn-shadow-panel.png)

[窄屏深色设置页](../screenshots/shadcn-settings-narrow-dark.png)

在 Chromium 中使用模拟扩展 API 验证了画质和并发数的多次切换、保存失败回退、作者筛选与清除、下载请求的画质，以及页面菜单的指针和 Escape 操作。两个菜单均适配 360 像素宽的深色界面。上述模拟检查未覆盖真实 X 下载。

[窄屏设置页中的下拉菜单](../screenshots/shadcn-select-settings-narrow.png)

[悬浮面板中的视频画质选项](../screenshots/shadcn-select-shadow-panel.png)
