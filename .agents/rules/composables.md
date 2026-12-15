# Vue Composable Parameters

Follow these guidelines when adding or refactoring `useXxx` composables in this project.

- Use an object parameter if the composable has three or more parameters, multiple parameters of the same type, multiple function parameters (including getters and callbacks), or multiple optional parameters.
- You may use positional parameters when the composable has only one or two parameters with clear, distinct roles.
- If the composable takes a single primary data source and all other parameters are configuration options, you may use `useXxx(source, options)` and group all options in one object.

Declare the `UseXxxOptions` interface in the same module as the composable. Name each property to describe its purpose. Mark optional properties with `?` and omit unused ones when calling the composable. If the composable needs to read the latest value over time, pass a ref or getter. Avoid reading `.value` when constructing the options object.

```ts
useReplayDownload({
  getSource: () => source.value,
  quality,
  getPreferences: () => (isReady.value ? preferences.value : undefined),
})
```
