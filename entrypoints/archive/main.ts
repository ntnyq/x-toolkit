import '~/assets/tailwind.css'
import './layout.css'
import { i18n } from '#i18n'
import { initializeLocalizedDocument } from '~/utils/i18n'
import App from './App.vue'

await initializeLocalizedDocument(
  () => `${i18n.t('archive.title')} · ${i18n.t('extension.name')}`,
)
createApp(App).mount('#app')
