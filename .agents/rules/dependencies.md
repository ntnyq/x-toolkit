# 依赖版本

根目录及各工作区（包括 `docs` 和 `site`）的 `package.json` 按以下规则维护依赖版本。

- 新增或更新 `dependencies`、`devDependencies` 和 `optionalDependencies` 时，默认使用 `^` 版本范围，例如 `^3.5.49`。
- 使用 npm 别名时保留 `npm:` 前缀和目标包名，版本部分同样默认使用 `^`，例如 `npm:@typescript/typescript6@^6.0.2`。
- 仅在已知兼容性问题、补丁适用范围等具体限制要求时，使用精确版本或其他版本范围。
- `packageManager` 中的 pnpm 版本保持精确锁定。
- 修改依赖声明后同步更新 `pnpm-lock.yaml`。仅调整版本范围时，保留满足新范围的已锁定版本。
