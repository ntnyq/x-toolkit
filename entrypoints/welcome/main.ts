import '~/assets/tailwind.css'
import { initializeLocalizedDocument } from '~/utils/i18n'
import App from './App.vue'

await initializeLocalizedDocument()

createApp(App).mount('#app')
