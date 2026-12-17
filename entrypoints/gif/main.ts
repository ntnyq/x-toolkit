import '~/assets/tailwind.css'
import { i18n } from '#i18n'
import App from '~/features/file-jobs/components/FileJob.vue'
import { initializeLocalizedDocument } from '~/utils/i18n'

await initializeLocalizedDocument(
  () => `${i18n.t('gif.title')} · ${i18n.t('extension.name')}`,
)

const app = createApp(App)

app.mount('#app')
