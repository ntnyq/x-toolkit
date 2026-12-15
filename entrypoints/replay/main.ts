import '~/assets/tailwind.css'
import { localizeDocument } from '~/utils/i18n'
import App from './App.vue'
import QueueTask from './QueueTask.vue'

localizeDocument()

const app = createApp(location.hash.startsWith('#queue/') ? QueueTask : App)

app.mount('#app')
