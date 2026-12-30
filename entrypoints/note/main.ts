import '~/assets/tailwind.css'
import * as v from 'valibot'
import { browser } from '#imports'
import { useTheme } from '~/composables/useTheme'
import {
  NoteEditor,
  NoteFrameRequestSchema,
  NoteFrameSessionSchema,
} from '~/features/notes'
import { NOTE_MESSAGES } from '~/features/notes/constants'
import { initializeLocalizedDocument } from '~/utils/i18n'

/**
 * A page-created frame cannot choose a target or read storage without a pending click.
 */
async function mountEditor() {
  const token = location.hash.slice(1)
  const request = { type: NOTE_MESSAGES.claimNoteFrame, token }

  if (window === window.top || !v.is(NoteFrameRequestSchema, request)) {
    return
  }

  const session = v.safeParse(
    NoteFrameSessionSchema,
    await browser.runtime.sendMessage(request),
  )

  if (!session.success) {
    return
  }

  const { target, theme } = session.output

  document.documentElement.dataset['xtkTheme'] = theme
  await initializeLocalizedDocument()
  createApp({
    setup() {
      const { themeStyle } = useTheme()

      watchEffect(() => {
        for (const [key, value] of Object.entries(themeStyle.value)) {
          document.documentElement.style.setProperty(key, value)
        }
      })

      return () =>
        h(NoteEditor, {
          target,
          onClose() {
            browser.runtime.sendMessage({
              type: NOTE_MESSAGES.closeNoteFrame,
              token,
            })
          },
        })
    },
  }).mount('#app')
}

await mountEditor()
