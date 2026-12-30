# Function and Value Names

Use `camelCase` for functions, methods, and ordinary variables. Choose a verb that describes what the caller can expect. Use noun phrases for values, including stored fields, refs, and computed values. Use singular names for one value and plural names for collections.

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

## Constants

Use `UPPER_SNAKE_CASE` for module-level constants that define fixed values, defaults, or lists of options. This applies to both exported and private constants. Use plural names for collections.

Use `camelCase` for local variables, runtime results, and reactive state (including refs and computed values), even when declared with `const`.

```ts
const DEFAULT_THEME = 'grok'
const DEMO_MODES = ['quality', 'batch', 'layout'] as const

const includeVideos = process.argv.includes('--videos')
const activeMode = ref(DEMO_MODES[0])
```

Use `DEFAULT_XXX` for defaults and a domain noun for shared option lists, such as `ARCHIVE_SOURCES`. Keep runtime instances and service objects in `camelCase`. A fixed lookup may use a singular noun when its name describes one mapping.

### Shared string values

When multiple callers select, compare, or store the same fixed set of modes, statuses, or command IDs, define one `as const` object in the owning constants module. Use a plural `UPPER_SNAKE_CASE` name and `camelCase` keys. Preserve the existing string values, including serialized IDs.

```ts
export const SURFACE_MODES = {
  darkMode: 'darkMode',
  lightMode: 'lightMode',
  pageMode: 'pageMode',
  systemMode: 'systemMode',
} as const

export type SurfaceMode = (typeof SURFACE_MODES)[keyof typeof SURFACE_MODES]
```

Derive the union from the values. Reference members such as `SURFACE_MODES.pageMode` in defaults, comparisons, mapping keys, Vue templates, and tests. Use `Object.values(SURFACE_MODES)` for the complete set when order is irrelevant. For ordered lists or subsets, list the members explicitly. Keep raw strings in compatibility tests that independently verify serialized values.

Reuse an existing schema or option table when it already defines the domain. Keep one-off local unions inline.

## Values and State

- Distinguish an entity, its ID, a collection and a count, as in `selectedTask`, `selectedTaskId`, `selectedTaskIds` and `selectedTaskCount`. Prefer `valueByKey` for lookups when the direction matters, as in `abortControllerByTaskId`.
- Name booleans after the condition that makes them true. Use `is` for state, `has` for presence, `can` for ability, `should` for decisions, `needs` for requirements and `supports` for capabilities. Keep clear configuration flags such as `includeLegacy` and `options.enabled`.
- Give dialogs and panels explicit state names such as `isHelpDialogOpen` and `isSidebarCollapsed`. Reserve plural nouns such as `newVisits` for collections. Use `hasNewVisits` for a flag.
- Include units when the scale could be ambiguous, as in `timeoutMs`, `durationSeconds`, `maxFileBytes`, `offsetPx`, `progressPercent` and `SEARCH_WINDOW_MS`. Use `createdAt` for a creation timestamp. Distinguish binary units such as MiB from decimal units such as MB.

## Operations and Parameters

Use `set` when the caller supplies the target state, `toggle` when each call inverts it, and `enable` or `disable` for one-way operations. Name a callback factory after the handler it creates. Use `parse` for syntax, `normalize` for a canonical representation and `resolve` for applying rules or defaults.

Prefer named options for multiple boolean parameters or when a literal flag obscures intent. Use a string union for mutually exclusive directions or modes. Preserve the original defaults when changing a signature.

```ts
await loadVisits({ append: true })
await loadVisits({ retainLoadedCount: true })
const rate = findNextRate(currentRate, 'increase')
```

## Types and Schemas

Use `PascalCase` for types and interfaces. Include the domain when a shared name would be ambiguous, as in `ArchiveTask` or `VisitFilters`. Keep local names such as `Props` and conventional type parameters such as `T`. Avoid redundant interface and type markers such as `I`, `T` and `Type`. Treat abbreviations as words in mixed-case names, as in `GifDownloadFormat`, `HlsDownloadRequest`, `fetchSourceMp4`, `videoUrl` and `taskId`.

Name Valibot validators with a `Schema` suffix. Derive the corresponding domain type from the schema when available. Use the domain type for both default values and function parameters. Distinguish database definitions from open connections, as in `ArchiveDatabaseSchema` and `ArchiveDatabase`.

```ts
export const ARCHIVE_SOURCES = ['page', 'timeline', 'search', 'local'] as const
export const ArchiveSourceSchema = v.picklist(ARCHIVE_SOURCES)
export type ArchiveSource = v.InferOutput<typeof ArchiveSourceSchema>
```

## Vue Components and Composables

- Follow the [composable parameter guidelines](composables.md). Pair `useXxx` with `UseXxxOptions` when a composable accepts options.
- Choose names that remain clear after destructuring, such as `isLoadingVisits`, `hasActiveFilters` and `openVisit`. Avoid `Ref` and `Computed` suffixes on reactive values. Keep element refs distinguishable from data when needed.
- Use `handleXxx` for component event handlers, `onXxx` for native listeners and callback parameters, and domain verbs for operations. Bind an operation directly when it already matches the event signature.
- Declare component events in `camelCase` and listen in `kebab-case` in templates. Preserve existing event names, props, CSS classes, message fields, storage keys and external API fields when renaming local bindings. Expand shorthand bindings where the keys must stay unchanged.
