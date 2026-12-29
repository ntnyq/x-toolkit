import {
  Bookmark,
  BookOpen,
  Camera,
  Check,
  Clipboard,
  Download,
  Eye,
  EyeOff,
  FolderArchive,
  History,
  Keyboard,
  Languages,
  Link,
  ListChecks,
  NotebookPen,
  Pause,
  Play,
  ScanEye,
  ScrollText,
  Settings,
  Sparkles,
  Undo,
} from '@lucide/vue'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { sendArchiveRequest } from '~/features/archive/utils/client'
import { changeHistory } from '~/features/browsing-history/utils/client'
import { PREFERENCE_SECTIONS } from '~/features/preferences/constants/sections'
import { activeLocale } from '~/utils/language'
import { openPage, openTool } from './actions'
import { COMMAND_LABELS } from './labels'
import { findMatch, normalizeQuery } from './search'
import type { ShareLinks } from '~/features/sharing/links'
import type { MediaPost } from '~/types/video'

/**
 * Actions bound to one verified post on a detail route.
 */
interface CurrentPost {
  /**
   * Canonical links generated from the outer post permalink.
   */
  links: ShareLinks
  /**
   * Best available main text without the quoted post.
   */
  text?: string
  /**
   * Captured media belonging to this post alone.
   */
  media?: MediaPost
  /**
   * Open the existing post card editor.
   */
  card: (event: Event) => void
  /**
   * Present only for a readable thread or long post.
   */
  reader?: (event: Event) => void
  /**
   * Open a configured AI action with a trusted activation.
   */
  assistant?: (event: Event, mode: 'translate' | 'summary') => void
  /**
   * Absent if the current account cannot change read status.
   */
  isRead?: boolean
  /**
   * Change the read status after rechecking the article.
   */
  toggleRead: (event: Event) => Promise<void>
}

/**
 * Available actions for one page and viewer.
 */
export interface CommandContext {
  /**
   * Current profile handle, excluding post and timeline routes.
   */
  profile?: string
  /**
   * Count of captured media items on this page.
   */
  count: number
  /**
   * Whether notes may resolve a signed-in profile.
   */
  canEditNote: boolean
  /**
   * Whether history is enabled for the active viewer.
   */
  hasHistory: boolean
  /**
   * Open the unfiltered media panel.
   */
  openMedia: (view?: 'videos' | 'history') => void
  /**
   * Hand focus to a newly opened editor or reader.
   */
  releaseFocus?: () => void
  /**
   * Current outer post, excluded on timelines.
   */
  post?: CurrentPost
  /**
   * Submit media through the existing quick download queue.
   */
  download?: () => Promise<boolean | undefined>
  /**
   * Account eligible for pausing history.
   */
  historyViewer?: string
  /**
   * Recording state of the verified viewer.
   */
  historyPaused?: boolean
  /**
   * Current page reply filter with at least one match.
   */
  replies?: { count: number; revealed: boolean; toggle: () => void }
  /**
   * Master switch for configured cleanup rules.
   */
  cleanup?: { enabled: boolean; toggle: () => Promise<void> }
}

/**
 * One executable row in a stable group.
 */
interface Command {
  /**
   * Stable identifier independent of language.
   */
  id: string
  /**
   * Localized text to search and display.
   */
  label: string
  /**
   * Additional searchable terms.
   */
  keywords: string[]
  /**
   * Include the localized settings suffix in text and pinyin searches.
   */
  isSettings?: boolean
  /**
   * Decorative leading icon.
   */
  icon: typeof Settings
  /**
   * Number of captured items when relevant.
   */
  count?: number
  /**
   * Run the existing page or background action.
   */
  run: (event: Event) => unknown
}

/**
 * Generated at build time from the same translations used for display.
 */
const indexes = import.meta.glob<Record<string, string[]>>(
  '../../locales/zh_*.yaml',
  { eager: true, import: 'default', query: '?command-pinyin' },
)

/**
 * Build post actions separately so search never promotes links above the target.
 * @param context - Live route and activation handlers.
 * @param searching - Include alternative clipboard formats on demand.
 * @returns Commands for the main post, in default order.
 */
function getPostCommands(context: CommandContext, searching: boolean) {
  const { post, download } = context
  const items: Command[] = []

  if (!post) {
    return items
  }

  for (const id of ['clean', 'markdown', 'fx', 'vx'] as const) {
    if (searching || id === 'clean') {
      items.push({
        id,
        label: i18n.t(COMMAND_LABELS[id]),
        keywords: [id, 'copy link'],
        icon: Link,
        run: () => navigator.clipboard.writeText(post.links[id]),
      })
    }
  }

  const { text, reader, assistant } = post

  if (text) {
    items.push({
      id: 'text',
      label: i18n.t(COMMAND_LABELS.text),
      keywords: ['copy text'],
      icon: Clipboard,
      run: () => navigator.clipboard.writeText(text),
    })
  }

  if (reader) {
    items.push({
      id: 'reader',
      label: i18n.t(COMMAND_LABELS.reader),
      keywords: ['reader'],
      icon: BookOpen,
      run: reader,
    })
  }

  items.push({
    id: 'card',
    label: i18n.t(COMMAND_LABELS.card),
    keywords: ['card', 'screenshot', '截图', '截圖'],
    icon: Camera,
    run: post.card,
  })

  if (assistant) {
    items.push(
      {
        id: 'translate',
        label: i18n.t(COMMAND_LABELS.translate),
        keywords: ['translate'],
        icon: Languages,
        run: event => assistant(event, 'translate'),
      },
      {
        id: 'summary',
        label: i18n.t(COMMAND_LABELS.summary),
        keywords: ['summary'],
        icon: Sparkles,
        run: event => assistant(event, 'summary'),
      },
    )
  }

  if (post.media && download) {
    items.push({
      id: 'download',
      label: i18n.t(COMMAND_LABELS.download),
      keywords: ['download'],
      icon: Download,
      count: post.media.media.length,
      run: download,
    })
  }

  if (post.isRead !== undefined) {
    const id = post.isRead ? 'unread' : 'read'

    items.push({
      id,
      label: i18n.t(COMMAND_LABELS[id]),
      keywords: [id],
      icon: post.isRead ? Undo : Check,
      run: post.toggleRead,
    })
  }

  return items
}

/**
 * Build actions only for concrete targets on the current page.
 * @param context - Current profile and media selection.
 * @returns Applicable actions in default order.
 */
function getPageCommands(context: CommandContext) {
  const { profile, count } = context
  const items: Command[] = []

  if (profile) {
    items.push({
      id: 'visibility',
      label: i18n.t(COMMAND_LABELS.visibility),
      keywords: ['visibility', 'shadowban', '限流'],
      icon: ScanEye,
      run: () => openTool('open-visibility'),
    })

    if (context.canEditNote) {
      items.push({
        id: 'note',
        label: i18n.t(COMMAND_LABELS.note),
        keywords: ['note', 'memo'],
        icon: NotebookPen,
        run: () => openPage({ type: 'open-profile-note', author: profile }),
      })
    }

    items.push({
      id: 'archive',
      label: i18n.t(COMMAND_LABELS.archive),
      keywords: ['archive', '账号媒体归档', '帳號媒體封存'],
      icon: FolderArchive,
      run: () => sendArchiveRequest({ type: 'open-archive' }),
    })
  }

  if (count) {
    items.push({
      id: 'media',
      label: i18n.t(COMMAND_LABELS.media),
      keywords: ['download', 'media', '下载', '下載', 'xiazai', 'xz'],
      icon: Download,
      count,
      run: () => context.openMedia(),
    })
  }

  const { replies } = context

  if (replies) {
    const id = replies.revealed ? 'hideReplies' : 'showReplies'

    items.push({
      id,
      label: i18n.t(COMMAND_LABELS[id]),
      keywords: ['replies'],
      count: replies.count,
      icon: replies.revealed ? EyeOff : Eye,
      run: replies.toggle,
    })
  }

  return items
}

/**
 * Keep secondary settings destinations hidden until the user searches.
 * @param query - Normalized input used to distinguish support from ordinary settings searches.
 * @returns Extension navigation commands.
 */
function getLinks(query: string) {
  const items: Command[] = []

  if (!browser.extension?.inIncognitoContext) {
    items.push({
      id: 'bookmarks',
      label: i18n.t(COMMAND_LABELS.bookmarks),
      keywords: ['bookmarks'],
      icon: Bookmark,
      run: () => openTool('open-bookmarks'),
    })
  }

  items.push(
    {
      id: 'settings',
      label: i18n.t(COMMAND_LABELS.settings),
      keywords: ['settings', 'options'],
      icon: Settings,
      run: () => openPage({ type: 'open-settings' }),
    },
    {
      id: 'shortcuts',
      label: i18n.t(COMMAND_LABELS.shortcuts),
      keywords: [
        'keyboard shortcuts',
        'shortcut settings',
        'hotkey',
        'settings',
      ],
      isSettings: true,
      icon: Keyboard,
      run: () => openPage({ type: 'open-settings', section: 'shortcuts' }),
    },
    {
      id: 'changelog',
      label: i18n.t(COMMAND_LABELS.changelog),
      keywords: ['changelog', 'updates'],
      icon: ScrollText,
      run: () => openPage({ type: 'open-settings', section: 'changelog' }),
    },
    {
      id: 'help',
      label: i18n.t(COMMAND_LABELS.help),
      keywords: ['help', 'guide'],
      icon: BookOpen,
      run: () => openPage({ type: 'open-settings', section: 'help' }),
    },
  )

  if (query) {
    // Two-letter Latin prefixes such as "pa" also match common page commands.
    const supportTerms =
      query.length < 2 || /^[a-z]{2}$/.test(query)
        ? []
        : [
            i18n.t('sponsor.title'),
            i18n.t('sponsor.short'),
            'patreon',
            'sponsor',
            'support',
            '赞助',
            '贊助',
            '支援',
            '후원',
            'zanzhu',
            'zhichixiangmu',
          ]

    for (const { id, label } of PREFERENCE_SECTIONS) {
      if (id === 'shortcuts' || id === 'help') {
        continue
      }

      // Keep the ordinary About result for general settings searches.
      const support =
        id === 'about'
        && supportTerms.some(term => normalizeQuery(term).startsWith(query))

      items.push({
        id: `settings-${id}`,
        label: support
          ? `${i18n.t('sponsor.title')} · ${i18n.t(label)}`
          : i18n.t(label),
        keywords: support
          ? supportTerms
          : [id, 'settings', `${id.replaceAll('-', ' ')} settings`],
        isSettings: true,
        icon: Settings,
        run() {
          return openPage({
            type: 'open-settings',
            section: support ? 'support' : id,
          })
        },
      })
    }
  }

  return items
}

/**
 * Search within each group without promoting a static link over a page action.
 * @param context - Current page state.
 * @param input - Raw filter text.
 * @param usage - Local command counts when frequency sorting is enabled.
 * @returns Nonempty groups with ranked results and highlight ranges.
 */
export function getCommandGroups(
  context: CommandContext,
  input: string,
  usage: Record<string, number> = {},
) {
  const query = normalizeQuery(input)
  const index =
    indexes[`../../locales/${activeLocale.value.replace('-', '_')}.yaml`]
  const settings = i18n.t(COMMAND_LABELS.settingsSuffix)
  const history: Command = {
    id: 'history',
    label: i18n.t(COMMAND_LABELS.history),
    keywords: ['history'],
    icon: History,
    run: () => changeHistory({ type: 'visits-open' }),
  }

  const features: Command[] = context.hasHistory ? [history] : []
  const { historyViewer, historyPaused, cleanup } = context

  if (context.hasHistory && historyViewer && historyPaused !== undefined) {
    const id = historyPaused ? 'resumeHistory' : 'pauseHistory'

    features.push({
      id,
      label: i18n.t(COMMAND_LABELS[id]),
      keywords: ['history', id],
      icon: historyPaused ? Play : Pause,
      run() {
        return changeHistory({
          type: 'visits-pause',
          viewerId: historyViewer,
          paused: !historyPaused,
        })
      },
    })
  }

  if (cleanup) {
    const id = cleanup.enabled ? 'pauseCleanup' : 'resumeCleanup'

    features.push({
      id,
      label: i18n.t(COMMAND_LABELS[id]),
      keywords: ['cleanup', id],
      icon: cleanup.enabled ? Pause : Play,
      run: cleanup.toggle,
    })
  }

  const links = getLinks(query)

  links.unshift({
    id: 'downloads',
    label: i18n.t(COMMAND_LABELS.downloads),
    keywords: ['download history'],
    icon: ListChecks,
    run: () => context.openMedia('history'),
  })

  return [
    {
      heading: i18n.t('commandPalette.post'),
      items: getPostCommands(context, !!query),
    },
    {
      heading:
        i18n.t('commandPalette.page')
        + (context.profile ? ` · @${context.profile}` : ''),
      items: getPageCommands(context),
    },
    {
      heading: i18n.t('commandPalette.features'),
      items: features,
    },
    { heading: i18n.t('commandPalette.links'), items: links },
  ]
    .map(({ heading, items }) => ({
      heading,
      items: items
        .flatMap(item => {
          // Preserve exact label matches before trying the qualified settings name.
          const name = item.label + settings
          const match =
            findMatch(item.label, query, item.keywords, index?.[item.label])
            ?? (item.isSettings
              ? findMatch(name, query, [], index?.[name])
              : undefined)

          return match ? [{ ...item, ...match }] : []
        })
        .sort(
          (a, b) => a.rank - b.rank || (usage[b.id] ?? 0) - (usage[a.id] ?? 0),
        ),
    }))
    .filter(group => group.items.length)
}
