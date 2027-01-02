import { generateChromeMessages, parseMessagesText } from '@wxt-dev/i18n/build'
import { pinyin } from 'pinyin-pro'
import {
  COMMAND_ALIASES,
  COMMAND_LABELS,
} from '../features/command-palette/constants/catalog.ts'
import { PREFERENCE_SECTIONS } from '../features/preferences/constants/sections.ts'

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
      const isCommandIndex = id.endsWith('.yaml?command-pinyin')

      if (!isCommandIndex && !id.endsWith('.yaml?locale-catalog')) {
        return
      }

      const messages = generateChromeMessages(parseMessagesText(source, 'YAML'))

      // Only ship syllables for searchable labels and Chinese aliases. Keep the dictionary in Node.
      if (isCommandIndex) {
        // Use the same labels as the registry, including complete settings names.
        const readLabel = (key: string) => {
          const text = messages[key.replaceAll('.', '_')]?.message

          if (!text) {
            throw new Error(`Missing command label: ${key} in ${id}`)
          }

          return text
        }
        const labels = new Set(Object.values(COMMAND_LABELS).map(readLabel))
        const suffix = readLabel(COMMAND_LABELS.settingsSuffix)

        for (const section of PREFERENCE_SECTIONS) {
          const label = readLabel(section.label)

          labels.add(label)
          labels.add(label + suffix)
        }

        for (const alias of Object.values(COMMAND_ALIASES).flat()) {
          if (/\p{Script=Han}/u.test(alias)) {
            labels.add(alias)
          }
        }

        const index = Object.fromEntries(
          Array.from(labels, message => [
            message,
            pinyin(message, {
              type: 'array',
              toneType: 'none',
              nonZh: 'spaced',
            }),
          ]),
        )

        return `export default ${JSON.stringify(index)}`
      }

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

      // Let each extension context construct only the catalogs it displays.
      return `export default () => (${JSON.stringify(catalog)})`
    },
  }
}
