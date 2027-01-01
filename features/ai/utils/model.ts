import * as v from 'valibot'
import { AI_ACTIONS } from '../constants/messages'
import { ASSISTANT_MODES } from '../constants/modes'
import { PRESETS } from '../constants/presets'
import { DEFAULT_TEMPLATE, MAX_PROMPT_SIZE } from '../constants/prompts'
import type { Post, Preferences, Provider, Settings } from '../types'

/**
 * Creates a provider without credentials or active models.
 * @param index - Selected preset position.
 */
export function createProvider(index = 0) {
  const [name, url] = PRESETS[index]!

  return {
    id: crypto.randomUUID(),
    name: String(name),
    url: String(url),
    protocol: ['Anthropic', 'Gemini', 'Azure OpenAI'].includes(name)
      ? String(name)
      : 'OpenAI',
    enabled: true,
    storage: url.startsWith('http:') ? 'none' : 'session',
    models: [] as {
      id: string
      name: string
      favorite: boolean
      hidden: boolean
    }[],
    path: '',
    temperature: '0.7',
    tokens: '512',
    timeout: 30,
    stream: true,
    retry: false,
    backup: '',
  }
}
/**
 * Default writing preferences shared across accounts until overridden.
 */
export function createPreferences() {
  const regions: Record<string, string> = {}
  const bindings: Record<string, string> = {}

  return {
    language: 'auto',
    fallback: 'en',
    style: 'natural',
    context: 'post',
    model: '',
    count: 1,
    quick: false,
    meaning: '',
    region: '',
    profile: '',
    length: '',
    formality: 3,
    emoji: 'preserve',
    slang: 'moderate',
    abbreviations: 'natural',
    terms: true,
    lines: true,
    restrained: true,
    noDash: true,
    noIntro: true,
    lowercase: false,
    instruction: '',
    template: DEFAULT_TEMPLATE,
    glossary: '',
    vocabulary: [] as { term: string; translation: string; rule: string }[],
    customStyle: '',
    annotations: ['meaning', 'tone', 'idioms', 'differences'],
    regions,
    bindings,
    rememberLanguages: true,
    favorites: 'en,ja,ko,zh-CN,zh-TW',
    shortcut: 'Enter',
    shortcuts: true,
  }
}
/**
 * Persistent settings exclude drafts, generated text and credentials.
 */
export function createSettings() {
  return {
    enabled: false,
    trackUsage: true,
    confirmEach: false,
    providers: [] as Provider[],
    defaults: createPreferences(),
    accounts: [] as { account: string; preferences: Preferences }[],
    profiles: [] as { name: string; text: string }[],
  }
}
/**
 * Usage counters never include prompts or API credentials.
 */
export function createUsage() {
  return {
    calls: 0,
    tokens: 0,
    models: [] as {
      provider: string
      model: string
      calls: number
      tokens: number
    }[],
  }
}
/**
 * Fill new preferences without losing an existing account's selections.
 * @param stored - Previously saved local settings.
 */
export function resolveSettings(stored?: Settings) {
  const settings = { ...createSettings(), ...stored }

  settings.defaults = { ...createPreferences(), ...settings.defaults }
  settings.accounts = settings.accounts.map(a => ({
    ...a,
    preferences: { ...createPreferences(), ...a.preferences },
  }))

  return settings
}
/**
 * Flatten active models while retaining the provider for destination previews.
 * @param providers - Configurations in user-defined order.
 */
export function getModels(providers: Provider[]) {
  return providers
    .filter(p => p.enabled)
    .flatMap(p =>
      p.models
        .filter(m => m.id.trim() && !m.hidden)
        .map(m => ({
          provider: p,
          id: m.id,
          name: m.name || m.id,
          key: `${p.id}/${m.id}`,
          label: `${p.name} / ${m.name || m.id}`,
          favorite: m.favorite,
        })),
    )
    .sort((a, b) => Number(b.favorite) - Number(a.favorite))
}
/**
 * Only explicit loopback endpoints can use cleartext HTTP.
 * @param value - User-entered API root.
 */
export function getEndpoint(value: string) {
  let url: URL

  try {
    url = new URL(value)
  } catch (error) {
    throw new Error('address', { cause: error })
  }

  if (
    url.hostname.includes('*')
    || /[?#]/.test(value)
    || url.username
    || url.password
    || url.search
    || url.hash
    || (url.protocol !== 'https:'
      && (url.protocol !== 'http:'
        || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
  ) {
    throw new Error('address')
  }

  return url
}
/**
 * Optional permissions scoped to the configured host and Firefox data categories.
 * @param provider - User-selected connection.
 */
export function getPermissions(provider: Provider) {
  const url = getEndpoint(provider.url)

  return {
    origins: [`${url.protocol}//${url.hostname}/*`],
    ...(import.meta.env.FIREFOX
      ? {
          data_collection: [
            'websiteContent',
            'personalCommunications',
            'authenticationInfo',
          ],
        }
      : {}),
  }
}
/**
 * Bound requests before opening a provider connection.
 */
const TextSchema = v.pipe(v.string(), v.maxLength(MAX_PROMPT_SIZE))

/**
 * Background requests never accept an endpoint or credentials from the page.
 */
export const RequestSchema = v.object({
  action: v.picklist(Object.values(AI_ACTIONS)),
  model: v.pipe(v.string(), v.maxLength(512)),
  provider: v.pipe(v.string(), v.maxLength(128)),
  prompt: TextSchema,
  confirmed: v.optional(v.boolean()),
  destination: v.pipe(v.string(), v.maxLength(2048)),
  count: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(3)),
})
/**
 * Validated port payload.
 */
export type RequestData = v.InferOutput<typeof RequestSchema>
/**
 * Local script heuristics for short text when X has no language tag.
 * @param text - Original visible text.
 */
export function detectLanguage(text: string) {
  const clean = text.replace(/https?:\/\/\S+|@\w+/g, '')

  if (!clean.trim()) {
    return ''
  }

  const kana = /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(clean)

  const counts = [
    ['ko', /\p{Script=Hangul}/gu],
    [
      kana ? 'ja' : 'zh',
      /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu,
    ],
    ['th', /\p{Script=Thai}/gu],
    ['he', /\p{Script=Hebrew}/gu],
    ['el', /\p{Script=Greek}/gu],
    ['ru', /\p{Script=Cyrillic}/gu],
    ['ar', /\p{Script=Arabic}/gu],
    ['en', /\p{Script=Latin}/gu],
    ['hi', /\p{Script=Devanagari}/gu],
  ] as const

  const best =
    counts
      .map(([lang, re]) => ({
        lang,
        count: clean.match(re)?.length ?? 0,
      }))
      .sort((a, b) => b.count - a.count)
      .find(item => item.count)?.lang ?? ''

  if (best === 'en') {
    // Short posts often fall below the browser detector's confidence threshold.
    const hints = [
      ['es', /¿|¡|\b(?:hola|gracias|buenos|estoy|también|español)\b/iu],
      ['fr', /\b(?:bonjour|merci|avec|pour|vous|cette|très)\b/iu],
      ['de', /\b(?:hallo|danke|nicht|das|ich|und|für)\b/iu],
      ['pt', /\b(?:obrigad[oa]|você|muito|não)\b|olá/iu],
      ['it', /\b(?:ciao|grazie|sono|questo)\b/iu],
    ] as const

    return hints.find(([, pattern]) => pattern.test(clean))?.[0] ?? best
  }

  return best
}
/**
 * Resolve a manual override before consulting the direct parent and ancestors.
 * @param prefs - Current writing preferences.
 * @param posts - Direct post first, followed by its ancestors.
 */
export function resolveLanguage(prefs: Preferences, posts: Post[]) {
  const detected = posts
    .filter(p => /\p{L}/u.test(p.text.replace(/https?:\/\/\S+|@\w+/g, '')))
    .map(p =>
      /^(?:und|zxx|q\w\w)?$/i.test(p.language)
        ? detectLanguage(p.text)
        : p.language,
    )
    .find(Boolean)

  return {
    target:
      prefs.language === 'auto'
        ? detected || prefs.fallback.trim() || 'en'
        : prefs.language,
    fallback: prefs.language === 'auto' && !detected,
  }
}
/**
 * Restrict a regional preference to its associated language.
 * @param prefs - Generic or language-specific variants.
 * @param target - Actual target selected in this editor.
 */
export function getRegion(prefs: Preferences, target: string) {
  const base = target.toLowerCase().split('-')[0]!
  const region = prefs.regions?.[base] ?? prefs.region

  if (target === 'keep' || target.includes('-')) {
    return ''
  }

  if (region.startsWith('日本語')) {
    return base === 'ja' ? region : ''
  }

  return /^[a-z]{2,3}-/i.test(region)
    && !region.toLowerCase().startsWith(`${base}-`)
    ? ''
    : region
}
/**
 * Text inputs selected for the current action, without account or provider IDs.
 */
type PromptData = {
  input: string
  targetLanguage: string
  post: string
  postLanguage: string
  conversation: string[]
  quotedPost: string
  profile: string
  instruction: string
  task: string
  previous: string
  locale: string
  refinement?: string
  maxLength?: number
  sourceLanguage?: string
  composition?: string
}
/**
 * Build the exact user message shown in the request preview.
 * @param prefs - Active writing rules.
 * @param data - Only the selected context and current generation task.
 */
export function buildPrompt(prefs: Preferences, data: PromptData) {
  const {
    length,
    formality,
    emoji,
    slang,
    abbreviations,
    terms,
    lines,
    restrained,
    noDash,
    noIntro,
    lowercase,
    glossary,
    style,
    count,
  } = prefs
  const variables = {
    ...data,
    sourceLanguage:
      data.sourceLanguage || detectLanguage(data.input) || 'detect',
    style,
    maxLength: data.maxLength ?? 280,
    instruction: [prefs.instruction, data.instruction]
      .filter(Boolean)
      .join('\n'),
  }
  const template = prefs.template.replace(/\{\{(\w+)\}\}/g, (_, key: string) =>
    Object.hasOwn(variables, key)
      ? JSON.stringify(variables[key as keyof typeof variables])
      : '',
  )

  return JSON.stringify({
    ...variables,
    template: prefs.template === DEFAULT_TEMPLATE ? undefined : template,
    targetLanguage:
      data.targetLanguage === 'keep' ? 'same as input' : data.targetLanguage,
    explanationLanguage: prefs.meaning || data.locale,
    count,
    contextScope:
      data.task === ASSISTANT_MODES.rewrite ? prefs.context : undefined,
    annotations: prefs.annotations,
    customStyle: style === 'custom' ? prefs.customStyle : undefined,
    vocabulary: prefs.vocabulary
      ?.filter(
        row =>
          row.term.trim()
          && [
            data.input,
            data.post,
            ...data.conversation,
            data.quotedPost,
          ].some(t => t.toLowerCase().includes(row.term.toLowerCase())),
      )
      .map(row => ({
        ...row,
        translation: row.rule === 'preserve' ? row.term : row.translation,
      })),
    region: getRegion(prefs, data.targetLanguage),
    length: length || 'match input',
    formalityOutOf5: formality,
    emoji,
    slang,
    abbreviations,
    preserveTerminology: terms,
    preserveLineBreaks: lines,
    avoidExcessiveEnthusiasm: restrained,
    avoidDashes: noDash,
    avoidFormulaicOpening: noIntro,
    lowercase,
    glossary,
  })
}
/**
 * Accept JSON lines, arrays or plain text from less capable local models.
 * @param raw - Accumulated provider response.
 */
export function parseCandidates(raw: string) {
  const clean = raw.trim().replace(/^`{3}(?:json)?\s*|\s*`{3}$/g, '')
  const AnnotationSchema = v.fallback(
    v.union([
      v.string(),
      v.pipe(
        v.array(v.string()),
        v.transform(parts => parts.join('\n')),
      ),
    ]),
    '',
  )
  const CandidateSchema = v.object({
    text: v.pipe(v.string(), v.trim(), v.nonEmpty()),
    meaning: v.optional(AnnotationSchema),
    tone: v.optional(AnnotationSchema),
    idioms: v.optional(AnnotationSchema),
    differences: v.optional(AnnotationSchema),
  })
  const parse = (line: string) => {
    try {
      return [JSON.parse(line) as unknown]
    } catch {
      return []
    }
  }
  // Accept arrays, JSON lines and comma-separated objects, without executing text.
  const values = parse(clean)
  const rows = values.length ? values : parse(`[${clean}]`)
  const entries = rows.length ? rows.flat() : clean.split('\n').flatMap(parse)
  const items: v.InferOutput<typeof CandidateSchema>[] = []

  for (const entry of entries) {
    const parsed = v.safeParse(CandidateSchema, entry)

    if (parsed.success) {
      items.push(parsed.output)
    } else if (
      items.length
      && entry
      && typeof entry === 'object'
      && !('text' in entry)
    ) {
      // Some local models send the explanation after a complete text object.
      const previous = items[items.length - 1]!

      items[items.length - 1] = v.parse(CandidateSchema, {
        ...entry,
        ...previous,
      })
    }
  }

  const distinct = items.filter(
    (item, i) => items.findIndex(other => other.text === item.text) === i,
  )

  return distinct.length
    ? distinct
    : clean && !/^[{[]/.test(clean)
      ? [v.parse(CandidateSchema, { text: clean })]
      : []
}
