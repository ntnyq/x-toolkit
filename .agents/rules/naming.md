# Function and Value Names

Use `camelCase` for functions, methods, and variables. Choose a verb that describes what the caller can expect. Use noun phrases for values, including stored fields, refs, and computed values. Use singular names for one value and plural names for collections.

```ts
const fileKey = await getFileKey(request)
const gifKeys = getGifKeys(request)
```

| Intent                                                  | Naming pattern               | Examples                                                           |
| ------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------ |
| Return a value or derive a key                          | `get`                        | `getFileKey`, `getMediaCount`                                      |
| Search with a possible missing result                   | `find`                       | `findRetrySource`                                                  |
| Read storage or live state                              | `read`                       | `readDownloadPreferences`                                          |
| Create an instance or request                           | `create`                     | `createDownloadManager`, `createImageDownloadRequest`              |
| Construct a string from parts or rules                  | `build`                      | `buildFilename`, `buildArchiveDirectory`                           |
| Format a value for display or a specific representation | `format`                     | `formatBytes`, `formatLocalDate`                                   |
| Convert to a destination type                           | `to`                         | `toTaskUpdate`                                                     |
| Test state, presence, ability, or a decision            | `is`, `has`, `can`, `should` | `isTaskActive`, `hasLegacyDownload`, `canRetryGif`, `shouldToggle` |

Name operations with side effects after the change they make, even when they return a boolean. For example, `markGifReady` updates the queue and `canRetryGif` checks eligibility. Keep the `useXxx` convention for Vue composables. For algorithm helpers, use the established algorithm name and include the output encoding when relevant, as in `sha256Hex`.

When renaming a function, update its imports, callers, Vue templates, type references, and test doubles. Preserve stored field names, message types, and serialized key formats unless the task explicitly changes those contracts.
