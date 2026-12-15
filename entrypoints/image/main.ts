import '~/assets/tailwind.css'
import { i18n } from '#i18n'
import App from '~/features/file-jobs/FileJob.vue'
import { localizeDocument } from '~/utils/i18n'

localizeDocument()

document.title = `${i18n.t('image.title')} · ${i18n.t('extension.name')}`

const app = createApp(App, { isImageJob: true })

app.mount('#app')
