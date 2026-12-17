import { generateChromeMessages, parseMessagesText } from '@wxt-dev/i18n/build'

/**
 * Compiles locale YAML imports to message text for in-app language overrides.
 * WXT still builds the same source files for browser-managed translations.
 */
export function localeCatalog() {
  return {
    name: 'x-toolkit-locale-catalog',
    enforce: 'pre' as const,
    /**
     * Handles only YAML imports that request the application catalog format.
     * @param source - Source text of the imported YAML file.
     * @param id - Vite module ID, including the import query.
     * @returns A module exporting message text, or undefined for unrelated imports.
     */
    transform(source: string, id: string) {
      if (!id.endsWith('.yaml?locale-catalog')) {
        return
      }

      const messages = generateChromeMessages(parseMessagesText(source, 'YAML'))
      const catalog = Object.fromEntries(
        Object.entries(messages).map(([key, { message, placeholders }]) => [
          key,
          message.replace(
            /\$([a-z_]\w*)\$/gi,
            (token, name: string) =>
              Object.entries(placeholders ?? {}).find(
                ([key]) => key.toLowerCase() === name.toLowerCase(),
              )?.[1].content ?? token,
          ),
        ]),
      )

      return `export default ${JSON.stringify(catalog)}`
    },
  }
}
