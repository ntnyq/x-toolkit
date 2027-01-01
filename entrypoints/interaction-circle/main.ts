import '~/assets/tailwind.css'
import { i18n } from '#i18n'
import { initializeLocalizedDocument } from '~/utils/i18n'
import App from './App.vue'

await initializeLocalizedDocument(
  () => `${i18n.t('circle.title')} · ${i18n.t('extension.name')}`,
)

/**
 * Standalone extension view mounted outside the X document.
 */
const app = createApp(App)

app.mount('#app')
