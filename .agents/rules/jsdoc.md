# JSDoc Comment Formatting

Use multiline JSDoc comments even for a single sentence. Never write an entire JSDoc comment on one line or place it at the end of a line of code.

Put the opening and closing delimiters on separate lines. Start each line of the comment body with an asterisk followed by a space. Indent the comment to match the declaration it documents.

```ts
/**
 * Maximum number of simultaneous downloads.
 */
export const MAX_CONCURRENCY = 6
```
