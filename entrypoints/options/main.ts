import '~/assets/tailwind.css'
import { initializeLocalizedDocument } from '~/utils/i18n'
import App from './App.vue'

await initializeLocalizedDocument()

const app = createApp(App)

app.mount('#app')
