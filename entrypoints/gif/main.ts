import '~/assets/tailwind.css'
import { i18n } from '#i18n'
import App from '~/features/file-jobs/FileJob.vue'
import { localizeDocument } from '~/utils/i18n'

localizeDocument()

document.title = `${i18n.t('gif.title')} · ${i18n.t('extension.name')}`

const app = createApp(App)

app.mount('#app')
