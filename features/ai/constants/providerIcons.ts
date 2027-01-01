import anthropic from '@lobehub/icons-static-svg/icons/anthropic.svg'
import azure from '@lobehub/icons-static-svg/icons/azure-color.svg'
import deepseek from '@lobehub/icons-static-svg/icons/deepseek-color.svg'
import gemini from '@lobehub/icons-static-svg/icons/gemini-color.svg'
import lmStudio from '@lobehub/icons-static-svg/icons/lmstudio.svg'
import ollama from '@lobehub/icons-static-svg/icons/ollama.svg'
import openai from '@lobehub/icons-static-svg/icons/openai.svg'
import openRouter from '@lobehub/icons-static-svg/icons/openrouter-color.svg'
import siliconFlow from '@lobehub/icons-static-svg/icons/siliconcloud-color.svg'
import { Settings2 } from '@lucide/vue'
import { h } from 'vue'
import { PRESETS } from './presets'
import type { Component } from 'vue'
import type { Provider } from '../types'

/**
 * Render monochrome logos in the current text color for both themes.
 * @param url - Bundled SVG asset.
 * @returns A decorative icon component for the provider picker.
 */
function createMonochromeIcon(url: string): Component {
  return () =>
    h('span', {
      'aria-hidden': 'true',
      class: 'bg-current mask-contain mask-center mask-no-repeat',
      style: { maskImage: `url("${url}")` },
    })
}

/**
 * Preserve the logo's original colors and gradients.
 * @param src - Bundled color SVG asset.
 * @param background - Optional contrast treatment for light logos.
 * @returns A decorative image beside the provider name.
 */
function createColorIcon(src: string, background?: string): Component {
  return () => h('img', { alt: '', class: background, src })
}

/**
 * Keep visual assets out of the connection presets used by background tasks.
 */
export const PROVIDER_ICONS = {
  Anthropic: createMonochromeIcon(anthropic),
  'Azure OpenAI': createColorIcon(azure),
  Custom: Settings2,
  DeepSeek: createColorIcon(deepseek),
  Gemini: createColorIcon(gemini),
  'LM Studio': createMonochromeIcon(lmStudio),
  Ollama: createMonochromeIcon(ollama),
  OpenAI: createMonochromeIcon(openai),
  OpenRouter: createColorIcon(openRouter, 'rounded-[3px] bg-zinc-950 p-0.5'),
  SiliconFlow: createColorIcon(siliconFlow),
} satisfies Record<(typeof PRESETS)[number][0], Component>

/**
 * Include the port to distinguish local services sharing the same hostname.
 */
const ICON_BY_HOST = new Map(
  PRESETS.flatMap(([name, url]) =>
    url ? [[new URL(url).host, PROVIDER_ICONS[name]] as const] : [],
  ),
)

/**
 * Resolve renamed connections by endpoint and custom endpoints by preset name.
 * @param provider - Saved connection or an incomplete settings draft.
 * @returns The matching logo or the generic custom connection icon.
 */
function getProviderIcon(provider: Provider) {
  let host = ''

  try {
    host = new URL(provider.url).host
  } catch {
    // The address may be incomplete while editing the connection.
  }

  if (host.endsWith('.openai.azure.com')) {
    return PROVIDER_ICONS['Azure OpenAI']
  }

  const icon = ICON_BY_HOST.get(host)

  if (icon) {
    return icon
  }

  const name = provider.name.trim().toLowerCase()
  const preset = PRESETS.find(([key]) => key.toLowerCase() === name)

  return PROVIDER_ICONS[preset?.[0] ?? 'Custom']
}

/**
 * Resolve each connection once, even for large model catalogs.
 * @param providers - Connections configured in the current settings.
 * @returns Icons keyed by connection ID so duplicate model names stay distinct.
 */
export function getProviderIcons(providers: Provider[]) {
  return new Map(
    providers.map(provider => [provider.id, getProviderIcon(provider)]),
  )
}
