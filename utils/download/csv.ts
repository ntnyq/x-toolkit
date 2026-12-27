/**
 * Quotes one CSV record and prefixes formula-like values for spreadsheet readers.
 *
 * @param values - Columns in output order, with nullish values written as empty cells.
 * @returns A comma-separated row terminated by CRLF.
 */
export function formatCsvRow(values: unknown[]) {
  return `${values
    .map(value => {
      const text = String(value ?? '')

      return `"${/^\s*[=+@-]/.test(text) ? "'" : ''}${text.replaceAll(
        '"',
        '""',
      )}"`
    })
    .join(',')}\r\n`
}
