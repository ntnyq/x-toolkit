import '~/assets/tailwind.css'
import { localizeDocument } from '~/utils/i18n'
import App from './App.vue'

localizeDocument()

/**
 * Standalone extension view mounted outside the X document.
 */
const app = createApp(App)

app.mount('#app')
