/**
 * Wxt config
 * @see {@link https://wxt.dev/api/config.html}
 */

import tailwindcss from '@tailwindcss/vite'
import vueComponents from 'unplugin-vue-components/vite'
import { defineConfig } from 'wxt'
import { DEFAULT_PANEL_SHORTCUT } from './constants/keyboard'
import { REPLAY_HOST_PERMISSIONS, X_MATCHES } from './constants/video'
import pkg from './package.json'
import { buildLicenseAssets } from './scripts/licenses'
import { localeCatalog } from './scripts/localeCatalog'
import { stageExtension } from './scripts/publishExtension'
import { resolveProjectPath } from './scripts/utils'

export default defineConfig({
  manifestVersion: 3,
  outDir: 'dist',

  autoIcons: {
    baseIconPath: 'assets/images/toolkit.svg',
  },

  hooks: {
    'build:before': function (wxt) {
      const { config } = wxt

      if (
        config.command !== 'build'
        || config.browser !== 'chrome'
        || config.mode !== 'production'
        || config.filterEntrypoints
      ) {
        return
      }

      const destination = config.outDir
      const staging = stageExtension(destination)

      config.outDir = staging.directory
      wxt.hook('build:done', () => {
        // Keep compatibility files for open tabs out of release archives.
        config.zip.exclude.push(...staging.publish())
        config.outDir = destination
      })
    },
    'build:publicAssets': function (_wxt, files) {
      files.push(...buildLicenseAssets())
    },
    'config:resolved': function (wxt) {
      wxt.config.alias['#i18n'] = resolveProjectPath('locales/index.ts')
    },
    'vite:build:extendConfig': function (entrypoints, config) {
      // Only extension pages support shared ES modules. Keep isolated scripts self-contained.
      if (!entrypoints.some(entry => entry.inputPath.endsWith('.html'))) {
        return
      }

      const output = config.build?.rollupOptions?.output

      if (output && !Array.isArray(output)) {
        output.codeSplitting = {
          groups: [
            // Leave room below 500 kB for uneven catalog sizes when grouping whole modules.
            {
              maxSize: 360_000,
              name: 'messages',
              test: /\.yaml\?locale-catalog$/,
            },
          ],
        }
      }
    },
  },

  imports: {
    presets: ['vue'],
    addons: {
      vueTemplate: true,
    },
  },

  modules: [
    '@wxt-dev/auto-icons',
    '@wxt-dev/i18n/module',
    '@wxt-dev/module-vue',
  ],

  vue: {
    vite: {
      // Open X tabs fetch fresh CSS for each shadow root while retaining the
      // previous content script. Keep scoped selectors stable across edits.
      features: { componentIdGenerator: 'filepath' },
    },
  },

  manifest({ browser }) {
    return {
      ...(browser === 'firefox'
        ? {
            browser_specific_settings: {
              // Firefox for Android added data collection declarations in 142.
              gecko_android: { strict_min_version: '142.0' },
              gecko: {
                id: 'x-toolkit@ntnyq',
                strict_min_version: '140.0',
                data_collection_permissions: {
                  required: ['none'],
                  optional: [
                    'websiteContent',
                    'personalCommunications',
                    'authenticationInfo',
                    'personallyIdentifyingInfo',
                  ],
                },
              },
            },
          }
        : { minimum_chrome_version: '111' }),
      default_locale: 'en',
      description: '__MSG_extension_description__',
      homepage_url: pkg.homepage,
      host_permissions: [],
      name: '__MSG_extension_name__',
      commands: {
        toggleExtension: {
          description: '__MSG_panel_toggle__',
          suggested_key: {
            default: DEFAULT_PANEL_SHORTCUT,
          },
        },
      },
      optional_host_permissions: [
        // Request individual AI and sync hosts when the user configures them.
        'https://*/*',
        'http://localhost/*',
        'http://127.0.0.1/*',
        'http://[::1]/*',
        ...REPLAY_HOST_PERMISSIONS,
        'https://pbs.twimg.com/*',
        'https://api.x.com/*',
      ],
      permissions: [
        'storage',
        'alarms',
        'activeTab',
        'downloads',
        ...(browser === 'chrome' ? ['offscreen' as const] : []),
      ],
      web_accessible_resources: [
        { matches: X_MATCHES, resources: ['note.html'] },
      ],
    }
  },

  vite() {
    return {
      dev: {
        sourcemap: { css: true },
      },

      optimizeDeps: {
        // https://github.com/vitejs/vite/discussions/13306
        entries: ['**/entrypoints/**/*.html'],
        exclude: ['twitter-text'],
      },

      plugins: [
        localeCatalog(),
        {
          enforce: 'pre',
          // Firefox rejects core-js 2's Function constructor in isolated scripts.
          // Every supported browser implements the ES2017 APIs used by twitter-text.
          name: 'twitter-text-native-builtins',
          transform(code, id) {
            if (id.includes('/twitter-text/dist/esm/')) {
              return code.replace(/^import "core-js\/modules\/[^"]+";$/gm, '')
            }
          },
        },
        tailwindcss(),
        vueComponents({
          dirs: [resolveProjectPath('components')],
          dts: 'types/components.d.ts',
          resolvers: [],
        }),
      ],
    }
  },
})
