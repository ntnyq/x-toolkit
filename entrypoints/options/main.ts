import '~/assets/tailwind.css'
import { initializeLocalizedDocument } from '~/utils/i18n'
import App from './App.vue'

// Give saved preferences a short head start. The reactive locale still updates
// when a slow storage read finishes after the browser-language first render.
await Promise.race([
  initializeLocalizedDocument(),
  new Promise<void>(resolve => setTimeout(resolve, 200)),
])

/**
 * Keep the independent reload control until the settings shell is present.
 */
const app = createApp(App)

app.mount('#app')

if (document.querySelector('#app main')) {
  document.querySelector('#settings-startup')?.remove()
}
