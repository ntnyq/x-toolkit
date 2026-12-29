import '~/assets/tailwind.css'
import { i18n } from '#i18n'
import { FileJob as App } from '~/features/file-jobs'
import { initializeLocalizedDocument } from '~/utils/i18n'

await initializeLocalizedDocument(
  () => `${i18n.t('gif.title')} · ${i18n.t('extension.name')}`,
)

const app = createApp(App)

app.mount('#app')
