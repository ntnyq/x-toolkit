import { initializeLocalizedDocument } from '~/utils/i18n'

/**
 * Fetch the settings UI while reading the saved language. The startup panel
 * can paint before the full component tree loads. After 200 ms the reactive
 * locale can still apply a late storage response without delaying mount.
 */
const [{ default: App }] = await Promise.all([
  import('./App.vue'),
  Promise.race([
    initializeLocalizedDocument(),
    new Promise<void>(resolve => setTimeout(resolve, 200)),
  ]),
])

/**
 * Keep the independent reload control until the settings shell is present.
 */
const app = createApp(App)

app.mount('#app')

if (document.querySelector('#app main')) {
  document.querySelector('#settings-startup')?.remove()
}
