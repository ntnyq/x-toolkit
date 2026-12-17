import '~/assets/tailwind.css'
import { i18n } from '#i18n'
import { initializeLocalizedDocument } from '~/utils/i18n'
import App from './App.vue'
import QueueTask from './QueueTask.vue'

await initializeLocalizedDocument(() => {
  if (location.hash.startsWith('#queue/')) {
    return i18n.t('video.downloadHls')
  }

  const title = i18n.t(
    location.hash.startsWith('#video/') ? 'video.downloadHls' : 'replay.title',
  )

  return `${title} · ${i18n.t('extension.name')}`
})

const app = createApp(location.hash.startsWith('#queue/') ? QueueTask : App)

app.mount('#app')
