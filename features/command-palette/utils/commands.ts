import {
  AtSign,
  Bookmark,
  BookOpen,
  Camera,
  ChartColumn,
  Check,
  Clipboard,
  CodeXml,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FolderArchive,
  Gauge,
  Globe,
  Hash,
  History,
  ImageDown,
  Keyboard,
  Languages,
  Link,
  ListCheck,
  ListChecks,
  MessageSquareText,
  MessageSquareWarning,
  Monitor,
  Moon,
  NotebookPen,
  PanelsTopLeft,
  Pause,
  PictureInPicture2,
  Play,
  ScanEye,
  ScrollText,
  Search,
  Settings,
  Sparkles,
  Sun,
  Undo,
  UserRoundCheck,
  Users,
} from '@lucide/vue'
import * as v from 'valibot'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { getSiteUrl } from '~/constants/languages'
import { REPOSITORY_URL } from '~/constants/project'
import { SURFACE_MODE_IDS, SURFACE_MODES } from '~/constants/theme'
import {
  AD_REVIEW_KEY,
  AD_REVIEW_MS,
} from '~/features/ad-stats/constants/counters'
import { ASSISTANT_MODES } from '~/features/ai/constants/modes'
import { sendArchiveRequest } from '~/features/archive/utils/client'
import { changeHistory } from '~/features/browsing-history/utils/client'
import { MEDIA_VIEWS } from '~/features/media-selection/constants'
import { NOTE_MESSAGES } from '~/features/notes/constants'
import {
  PREFERENCE_SECTIONS,
  PREFERENCE_SUBPATHS,
} from '~/features/preferences/constants/sections'
import { VISIBILITY_MESSAGES } from '~/features/visibility/constants/checks'
import { ARCHIVE_MESSAGES } from '~/schemas/archive/messageTypes'
import { BOOKMARK_MESSAGES } from '~/schemas/bookmarks/messageTypes'
import { HISTORY_MESSAGES } from '~/schemas/browsing-history/messageTypes'
import { PREFERENCE_MESSAGES } from '~/schemas/preference/messageTypes'
import { AuthorSchema } from '~/schemas/shared/identity'
import { activeLocale } from '~/utils/language'
import { extractPostIdFromUrl } from '~/utils/video/identity'
import { COMMAND_ALIASES, COMMAND_LABELS } from '../constants/catalog'
import { SEARCH_RANK } from '../constants/search'
import { openPage, openTool } from './actions'
import { getCommandCategory } from './bindings'
import { getCategorySearch, getSuggestions, getUnavailable } from './discovery'
import { getCommandScope, getRecentCommands } from './frequency'
import { findCommandMatch, getCommandIndex, normalizeQuery } from './search'
import { getCommandKey, getPartner } from './toggles'
import type { CommandContext } from '../types'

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
   * Context lost when a pinned command moves out of its original group.
   */
  target?: string
  /**
   * Localized state before the command is run.
   */
  status?: string
  /**
   * Run the existing page or background action.
   */
  run: (event: Event) => unknown
}

/**
 * Build post actions separately so search never promotes links above the target.
 * @param context - Live route and activation handlers.
 * @returns Commands for the verified post, in default order.
 */
function getPostCommands(context: CommandContext) {
  const { post, download } = context
  const items: Command[] = []

  if (!post) {
    return items
  }

  for (const id of ['clean', 'markdown', 'fx', 'vx'] as const) {
    items.push({
      id,
      label: i18n.t(COMMAND_LABELS[id]),
      keywords: [id, 'copy link'],
      icon: Link,
      run: () => navigator.clipboard.writeText(post.links[id]),
    })
  }

  if (post.focused) {
    items.push({
      id: 'openPost',
      label: i18n.t(COMMAND_LABELS.openPost),
      keywords: ['open post', 'permalink', 'original'],
      icon: ExternalLink,
      run() {
        window.open(post.links.clean, '_blank', 'noopener,noreferrer')
      },
    })
  }

  const postId = extractPostIdFromUrl(post.links.clean)

  if (postId) {
    items.push({
      id: 'postId',
      label: i18n.t(COMMAND_LABELS.postId),
      keywords: ['copy post id', 'tweet id', postId],
      icon: Hash,
      run: () => navigator.clipboard.writeText(postId),
    })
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
    keywords: ['card', 'screenshot'],
    icon: Camera,
    run: post.card,
  })

  if (assistant) {
    items.push(
      {
        id: ASSISTANT_MODES.translate,
        label: i18n.t(COMMAND_LABELS[ASSISTANT_MODES.translate]),
        keywords: [ASSISTANT_MODES.translate],
        icon: Languages,
        run: event => assistant(event, ASSISTANT_MODES.translate),
      },
      {
        id: ASSISTANT_MODES.summary,
        label: i18n.t(COMMAND_LABELS[ASSISTANT_MODES.summary]),
        keywords: [ASSISTANT_MODES.summary],
        icon: Sparkles,
        run: event => assistant(event, ASSISTANT_MODES.summary),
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
      status: i18n.t(
        post.isRead ? 'commandPalette.stateRead' : 'commandPalette.stateUnread',
      ),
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
  const { player, reply } = context

  if (player) {
    const pip = player.floating ? 'exitPip' : 'pip'
    const terms = ['video', 'player', i18n.t('player.title')]
    const sameVideo =
      context.download
      && context.post?.media?.media.length === 1
      && context.post.media.id === player.postId

    for (const [id, icon, run, alias] of [
      [pip, PictureInPicture2, player.pip, 'picture in picture'],
      ['frame', Camera, player.frame, 'screenshot'],
      ['video', Download, sameVideo ? undefined : player.video, 'download'],
      ['poster', ImageDown, player.poster, 'cover'],
      ['rate', Gauge, player.rate ? player.changeRate : undefined, 'speed'],
    ] as const) {
      if (run) {
        items.push({
          id,
          label:
            i18n.t(COMMAND_LABELS[id])
            + (id === 'rate'
              ? `${player.currentRate ? ` ${player.currentRate}×` : ''} → ${player.rate}×`
              : ''),
          target: player.postId ? `#${player.postId}` : undefined,
          keywords: [...terms, id, alias, i18n.t(COMMAND_LABELS[id])],
          icon,
          run,
        })
      }
    }
  }

  if (reply) {
    items.push({
      id: 'reply',
      label: i18n.t(COMMAND_LABELS.reply),
      keywords: ['reply', 'assistant'],
      icon: MessageSquareText,
      run: reply,
    })
  }

  if (profile) {
    items.push({
      id: 'visibility',
      label: i18n.t(COMMAND_LABELS.visibility),
      keywords: ['visibility'],
      icon: ScanEye,
      run: () => openTool(VISIBILITY_MESSAGES.open),
    })

    if (context.canEditNote) {
      items.push({
        id: 'note',
        label: i18n.t(COMMAND_LABELS.note),
        keywords: ['note', 'memo'],
        icon: NotebookPen,
        run() {
          return openPage({
            type: NOTE_MESSAGES.openProfileNote,
            author: profile,
          })
        },
      })
    }

    items.push({
      id: 'archive',
      label: i18n.t(COMMAND_LABELS.archive),
      keywords: ['archive'],
      icon: FolderArchive,
      run: () => sendArchiveRequest({ type: ARCHIVE_MESSAGES.open }),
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

  const { reading } = context

  if (reading?.count) {
    const id = reading.revealed ? 'restoreReading' : 'revealReading'

    items.push(
      {
        id: 'markAll',
        label: i18n.t(COMMAND_LABELS.markAll),
        keywords: ['mark all read'],
        icon: ListCheck,
        count: reading.count,
        run: reading.mark,
      },
      {
        id,
        label: i18n.t(COMMAND_LABELS[id]),
        keywords: reading.revealed ? ['restore'] : ['reveal', 'show all'],
        icon: reading.revealed ? EyeOff : Eye,
        run: reading.toggle,
      },
    )
  }

  const { replies } = context

  if (replies) {
    const id = replies.revealed ? 'hideReplies' : 'showReplies'

    items.push({
      id,
      label: i18n.t(COMMAND_LABELS[id]),
      keywords: ['replies'],
      count: replies.count,
      status: i18n.t(
        replies.revealed
          ? 'commandPalette.stateVisible'
          : 'commandPalette.stateHidden',
      ),
      icon: replies.revealed ? EyeOff : Eye,
      run: replies.toggle,
    })
  }

  return items
}

/**
 * Resolve only the canonical outer permalink or the current profile.
 * @param context - Verified page targets before or during execution.
 * @returns Screen name without the @ prefix, excluding X's anonymous route.
 */
export function getCommandAuthor(context: CommandContext) {
  const handle = context.post
    ? /^https:\/\/x\.com\/(\w+)\/status\/\d{1,25}$/.exec(
        context.post.links.clean,
      )?.[1]
    : context.profile

  return v.is(AuthorSchema, handle) && handle.toLowerCase() !== 'i'
    ? handle
    : undefined
}

/**
 * Keep author lookups separate from unfiltered library commands.
 * @param context - Account and download controls for this page.
 * @param author - Validated handle of the main post or profile.
 * @returns Search-only actions that share one explicit author.
 */
function getAuthorCommands(context: CommandContext, author: string): Command[] {
  const handle = `@${author}`
  const terms = [handle, 'author', '作者', '投稿者', '작성자']
  const items: Command[] = [
    {
      id: 'authorHandle',
      label: i18n.t(COMMAND_LABELS.authorHandle),
      keywords: [...terms, 'username', 'copy handle'],
      icon: AtSign,
      run: () => navigator.clipboard.writeText(handle),
    },
    {
      id: 'authorProfile',
      label: i18n.t(COMMAND_LABELS.authorProfile),
      keywords: [...terms, 'copy profile link'],
      icon: Link,
      run: () => navigator.clipboard.writeText(`https://x.com/${author}`),
    },
    {
      id: 'authorPosts',
      label: i18n.t(COMMAND_LABELS.authorPosts),
      keywords: [...terms, 'from:', 'search posts'],
      icon: Search,
      /**
       * Open an X search for the validated handle without sending the current URL.
       */
      run() {
        return window.open(
          `https://x.com/search?q=${encodeURIComponent(`from:${author}`)}`,
          '_blank',
          'noopener,noreferrer',
        )
      },
    },
  ]

  if (context.post && author.toLowerCase() !== context.profile?.toLowerCase()) {
    items.push({
      id: 'openAuthor',
      label: i18n.t(COMMAND_LABELS.openAuthor),
      keywords: [...terms, 'open profile'],
      icon: ExternalLink,
      run() {
        window.open(`https://x.com/${author}`, '_blank', 'noopener,noreferrer')
      },
    })
  }

  const { historyViewer, bookmarkViewer } = context
  const isPrivate = browser.extension?.inIncognitoContext

  if (!isPrivate && context.hasHistory && historyViewer) {
    items.push({
      id: 'authorHistory',
      label: i18n.t(COMMAND_LABELS.authorHistory),
      keywords: [...terms, 'history'],
      icon: History,
      /**
       * Ask the background to recheck the viewer before opening their history.
       */
      run() {
        return changeHistory({
          type: HISTORY_MESSAGES.author,
          viewerId: historyViewer,
          author,
        })
      },
    })
  }

  items.push({
    id: 'authorDownloads',
    label: i18n.t(COMMAND_LABELS.authorDownloads),
    keywords: [...terms, 'downloads'],
    icon: Download,
    run: () => context.openMedia(MEDIA_VIEWS.history, author),
  })

  if (!isPrivate) {
    items.push({
      id: 'authorBookmarks',
      label: i18n.t(COMMAND_LABELS.authorBookmarks),
      keywords: [...terms, 'bookmarks'],
      icon: Bookmark,
      /**
       * Keep the author filter separate from the account owning the bookmarks.
       */
      run() {
        return openTool(BOOKMARK_MESSAGES.openBookmarks, {
          author,
          viewerId: bookmarkViewer,
        })
      },
    })
  }

  return items
}

/**
 * Keep a pinned support shortcut distinct from the general About destination.
 * @param keywords - Localized aliases recognized by the search input.
 * @returns A direct link to the support section of About.
 */
function getSupportCommand(keywords: string[] = []): Command {
  return {
    id: 'settings-support',
    label: `${i18n.t('sponsor.title')} · ${i18n.t('about.title')}`,
    keywords,
    isSettings: true,
    icon: Settings,
    run() {
      return openPage({
        type: PREFERENCE_MESSAGES.openSettings,
        section: 'support',
      })
    },
  }
}

/**
 * Include all destinations so the available count also covers search-only commands.
 * @param query - Normalized input used to distinguish support from ordinary settings searches.
 * @param following - Promote the existing relationship link for signed-in viewers.
 * @returns Extension navigation commands.
 */
function getLinks(query: string, following: boolean) {
  const items: Command[] = []

  if (!browser.extension?.inIncognitoContext) {
    items.push({
      id: 'bookmarks',
      label: i18n.t(COMMAND_LABELS.bookmarks),
      keywords: ['bookmarks'],
      icon: Bookmark,
      run: () => openTool(BOOKMARK_MESSAGES.openBookmarks),
    })
  }

  items.push(
    {
      id: 'settings',
      label: i18n.t(COMMAND_LABELS.settings),
      keywords: ['settings', 'options'],
      icon: Settings,
      run: () => openPage({ type: PREFERENCE_MESSAGES.openSettings }),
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
      run() {
        return openPage({
          type: PREFERENCE_MESSAGES.openSettings,
          section: 'shortcuts',
        })
      },
    },
    {
      id: 'changelog',
      label: i18n.t(COMMAND_LABELS.changelog),
      keywords: ['changelog', 'updates'],
      icon: ScrollText,
      run() {
        return openPage({
          type: PREFERENCE_MESSAGES.openSettings,
          section: 'changelog',
        })
      },
    },
    {
      id: 'help',
      label: i18n.t(COMMAND_LABELS.help),
      keywords: ['help', 'guide'],
      icon: BookOpen,
      run() {
        return openPage({
          type: PREFERENCE_MESSAGES.openSettings,
          section: 'help',
        })
      },
    },
  )

  if (following) {
    items.splice(
      1,
      0,
      {
        id: 'settings-relationships',
        label: i18n.t(COMMAND_LABELS.following),
        keywords: [
          'following',
          'relationships',
          i18n.t('relationships.title'),
          i18n.t('relationships.title') + i18n.t('common.settings'),
          'settings',
          i18n.t('common.settings'),
        ],
        icon: Users,
        run() {
          return openPage({
            type: PREFERENCE_MESSAGES.openSettings,
            section: 'relationships',
          })
        },
      },
      {
        id: 'relationshipChanges',
        label: i18n.t(COMMAND_LABELS.changes),
        keywords: [
          'activity',
          'relationship changes',
          i18n.t('relationships.activity'),
        ],
        icon: UserRoundCheck,
        run() {
          return openPage({
            type: PREFERENCE_MESSAGES.openSettings,
            section: PREFERENCE_SUBPATHS.relationshipActivity,
          })
        },
      },
    )
  }

  for (const [id, icon, url, terms] of [
    ['website', Globe, getSiteUrl(activeLocale.value), ['homepage']],
    ['repository', CodeXml, REPOSITORY_URL, ['github', 'source']],
    [
      'feedback',
      MessageSquareWarning,
      `${REPOSITORY_URL}/issues/new`,
      ['issue', 'bug'],
    ],
  ] as const) {
    items.push({
      id,
      label: i18n.t(COMMAND_LABELS[id]),
      keywords: [
        id,
        ...terms,
        'project',
        'X Toolkit',
        'プロジェクト',
        '프로젝트',
      ],
      icon,
      /**
       * Open only predefined project URLs without sharing the current X page.
       */
      run() {
        window.open(url, '_blank', 'noopener,noreferrer')
      },
    })
  }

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
    if (
      id === 'shortcuts'
      || id === 'help'
      || (following && id === 'relationships')
    ) {
      continue
    }

    // Keep the ordinary About result for general settings searches.
    const support =
      id === 'about'
      && supportTerms.some(term => normalizeQuery(term).startsWith(query))

    if (support) {
      items.push(getSupportCommand(supportTerms))
      continue
    }

    items.push({
      id: `settings-${id}`,
      label: i18n.t(label),
      keywords: [id, 'settings', `${id.replaceAll('-', ' ')} settings`],
      isSettings: true,
      icon: Settings,
      run() {
        return openPage({ type: PREFERENCE_MESSAGES.openSettings, section: id })
      },
    })
  }

  return items
}

/**
 * Keep three groups within the desktop list height at the default text size.
 */
const DEFAULT_COMMAND_LIMIT = 12

/**
 * Resolve the entire command registry before applying search or display limits.
 * @param context - Verified targets and account state at invocation.
 * @param query - Normalized search text for the support destination.
 * @returns All actions available on this page, grouped by target.
 */
function getCommandGroups(context: CommandContext, query: string) {
  const author = getCommandAuthor(context)
  const history: Command = {
    id: 'history',
    label: i18n.t(COMMAND_LABELS.history),
    keywords: ['history'],
    icon: History,
    run: () => changeHistory({ type: HISTORY_MESSAGES.open }),
  }

  const features: Command[] = context.hasHistory ? [history] : []
  const { historyViewer, historyPaused, cleanup } = context

  if (context.hasHistory && historyViewer && historyPaused !== undefined) {
    const id = historyPaused ? 'resumeHistory' : 'pauseHistory'

    features.push({
      id,
      label: i18n.t(COMMAND_LABELS[id]),
      keywords: ['history', id],
      status: i18n.t(
        historyPaused ? 'commandPalette.statePaused' : 'browsingHistory.active',
      ),
      icon: historyPaused ? Play : Pause,
      run() {
        return changeHistory({
          type: HISTORY_MESSAGES.pause,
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
      status: i18n.t(
        cleanup.enabled
          ? 'commandPalette.stateEnabled'
          : 'commandPalette.statePaused',
      ),
      icon: cleanup.enabled ? Pause : Play,
      run: cleanup.toggle,
    })
  }

  const { ads, appearance } = context

  if (ads) {
    if (ads.reviewing || ads.canReview) {
      const id = ads.reviewing ? 'hideAds' : 'showAds'

      features.push({
        id,
        label: i18n.t(COMMAND_LABELS[id]),
        keywords: ['ads', id],
        status: i18n.t(
          ads.reviewing
            ? 'commandPalette.stateVisible'
            : 'commandPalette.stateHidden',
        ),
        icon: ads.reviewing ? EyeOff : Eye,
        run() {
          return ads.reviewing
            ? browser.storage.local.remove(AD_REVIEW_KEY)
            : browser.storage.local.set({
                [AD_REVIEW_KEY]: Date.now() + AD_REVIEW_MS,
              })
        },
      })
    }

    features.push({
      id: 'adStatistics',
      label: i18n.t(COMMAND_LABELS.adStatistics),
      keywords: ['ad stats', 'ads', 'diagnostics', i18n.t('adStats.review')],
      icon: ChartColumn,
      run() {
        return openPage({
          type: PREFERENCE_MESSAGES.openSettings,
          section: PREFERENCE_SUBPATHS.cleanupStatistics,
        })
      },
    })
  }

  const links = getLinks(
    query,
    context.canEditNote && !browser.extension?.inIncognitoContext,
  )

  if (appearance) {
    for (const [id, icon] of [
      [SURFACE_MODES.lightMode, Sun],
      [SURFACE_MODES.darkMode, Moon],
      [SURFACE_MODES.systemMode, Monitor],
      [SURFACE_MODES.pageMode, PanelsTopLeft],
    ] as const) {
      if (id !== appearance.mode) {
        links.push({
          id,
          label: i18n.t(COMMAND_LABELS[id]),
          keywords: [
            id,
            'theme',
            'appearance',
            'mode',
            '外观',
            '外觀',
            '外観',
            '모드',
            '主题',
            '主題',
            i18n.t('theme.title'),
          ],
          icon,
          run: () => appearance.save(id),
        })
      }
    }
  }

  links.unshift({
    id: 'downloads',
    label: i18n.t(COMMAND_LABELS.downloads),
    keywords: ['download history'],
    icon: ListChecks,
    run: () => context.openMedia(MEDIA_VIEWS.history),
  })

  const post = getPostCommands(context)
  const page = getPageCommands(context)
  const authors = author ? getAuthorCommands(context, author) : []

  return {
    author,
    post,
    authors,
    page,
    features,
    links,
  }
}

/**
 * Limit continuous execution to actions that leave the original page in place.
 * @param id - Live command identifier, including either direction of a toggle.
 * @returns Whether the palette can retain focus after a successful action.
 */
export function canKeepOpen(id: string) {
  return [
    'clean',
    'markdown',
    'fx',
    'vx',
    'postId',
    'text',
    'authorHandle',
    'authorProfile',
    'read',
    'markAll',
    ...SURFACE_MODE_IDS,
    'pauseHistory',
    'pauseCleanup',
    'showAds',
    'showReplies',
    'revealReading',
  ].includes(getCommandKey(id))
}

/**
 * Look up a direct shortcut independently of pins, usage and the default limit.
 * @param context - Current page state captured on the trusted keydown.
 * @param id - Validated executable identifier.
 * @param bindings - Existing paired assignments retain their original directions.
 * @returns The action when its target is still available.
 */
export function findBoundCommand(
  context: CommandContext,
  id: string,
  bindings: Record<string, string> = {},
) {
  if (id === 'settings-support') {
    return getSupportCommand()
  }

  const { post, authors, page, features, links } = getCommandGroups(context, '')

  const partner = getPartner(id)

  return [...post, ...authors, ...page, ...features, ...links].find(
    item =>
      item.id === id
      || (item.id === partner && (!bindings[id] || !bindings[partner])),
  )
}

/**
 * Search within each group without promoting a static link over a page action.
 * @param context - Current page state.
 * @param input - Raw filter text.
 * @param usage - Local command counts when frequency sorting is enabled.
 * @param pinnedIds - Saved display order, including temporarily unavailable commands.
 * @param hiddenIds - Commands excluded from browsing, searching and counts.
 * @param recentIds - Recent successful commands, newest first.
 * @param browse - Include every available action without the default limit.
 * @param aliases - Local search names keyed by shared command ID.
 * @returns Visible groups and the number of available commands before filtering.
 */
export function getCommandPalette(
  context: CommandContext,
  input: string,
  usage: Record<string, number> = {},
  pinnedIds: readonly string[] = [],
  hiddenIds: readonly string[] = [],
  recentIds: readonly string[] = [],
  browse = false,
  aliases: Record<string, string[]> = {},
) {
  const scope = getCommandScope(context)
  const { categories, category, terms, token } = getCategorySearch(input)
  const query = normalizeQuery(terms)
  const tokens = terms.trim().split(/\s+/).map(normalizeQuery)
  const { author, ...sections } = getCommandGroups(context, query)
  const hidden = new Set(hiddenIds.map(getCommandKey))
  const visible = (item: Command) => !hidden.has(getCommandKey(item.id))
  const post = sections.post.filter(visible)
  const authors = sections.authors.filter(visible)
  const page = sections.page.filter(visible)
  const features = sections.features.filter(visible)
  const links = sections.links.filter(visible)

  // Support normally replaces About only for built-in support terms.
  if (
    query
    && aliases['settings-support']?.some(name =>
      normalizeQuery(name).includes(query),
    )
    && !hidden.has('settings-support')
    && !links.some(item => item.id === 'settings-support')
  ) {
    links.push(getSupportCommand())
  }

  const index = getCommandIndex(activeLocale.value)
  const settings = i18n.t(COMMAND_LABELS.settingsSuffix)
  const total =
    post.length + authors.length + page.length + features.length + links.length
  const postTarget = context.post
    ? [
        i18n.t(
          context.post.focused
            ? 'commandPalette.focusedPost'
            : 'commandPalette.post',
        ),
        author ? `@${author}` : extractPostIdFromUrl(context.post.links.clean),
      ]
        .filter(Boolean)
        .join(' · ')
    : undefined
  const pinned = new Set(pinnedIds.map(getCommandKey))
  const recent = getRecentCommands(recentIds).filter(id => !pinned.has(id))
  const all = [...post, ...authors, ...page, ...features, ...links]
  const shouldShowAll = !!query || !!category || browse
  const groups = [
    {
      heading: postTarget ?? i18n.t('commandPalette.post'),
      items: shouldShowAll
        ? post
        : post.filter(
            item => !['markdown', 'fx', 'vx', 'postId'].includes(item.id),
          ),
    },
    {
      heading: `@${author}`,
      items: shouldShowAll ? authors : [],
    },
    {
      heading:
        i18n.t('commandPalette.page')
        + (context.profile ? ` · @${context.profile}` : ''),
      items: page,
    },
    {
      heading: i18n.t('commandPalette.features'),
      items: shouldShowAll ? features : [],
    },
    {
      heading: i18n.t('commandPalette.links'),
      items: shouldShowAll
        ? links
        : [...features, ...links].filter(item =>
            ['history', 'downloads', 'bookmarks', 'settings'].includes(item.id),
          ),
    },
  ].map(({ heading, items }) => ({
    heading,
    items: items
      .flatMap(item => {
        const key = getCommandKey(item.id)

        if (category && getCommandCategory(item.id) !== category) {
          return []
        }

        if (!shouldShowAll && (pinned.has(key) || recent.includes(key))) {
          return []
        }

        const match = findCommandMatch(
          item.label,
          query,
          tokens,
          [
            ...(aliases[key] ?? []),
            ...item.keywords,
            ...(COMMAND_ALIASES[item.id] ?? []),
          ],
          index,
          item.isSettings ? settings : '',
          true,
        )

        return match ? [{ ...item, ...match, isPinned: pinned.has(key) }] : []
      })
      .sort(
        // Global totals also cover installations without per-category counts.
        (a, b) =>
          a.rank - b.rank
          || Number(b.isPinned) - Number(a.isPinned)
          || (usage[`${scope}:${getCommandKey(b.id)}`] ?? 0)
            - (usage[`${scope}:${getCommandKey(a.id)}`] ?? 0)
          || (usage[getCommandKey(b.id)] ?? 0)
            - (usage[getCommandKey(a.id)] ?? 0),
      ),
  }))

  if (!shouldShowAll) {
    // Only resolve stored identifiers against current, verified actions. A pin
    // may surface a search-only command but cannot make an absent target valid.
    const available = new Map(all.map(item => [getCommandKey(item.id), item]))

    if (
      (pinned.has('settings-support') || recent.includes('settings-support'))
      && !hidden.has('settings-support')
    ) {
      available.set('settings-support', getSupportCommand())
    }

    const resolve = (id: string) => {
      const item = available.get(id)

      if (!item) {
        return []
      }

      // A focused post can belong to someone other than the profile owner.
      let target = item.target

      if (post.includes(item)) {
        target = postTarget
      } else if (authors.includes(item)) {
        target = `@${author}`
      } else if (
        ['visibility', 'note', 'archive'].includes(id)
        && context.profile
      ) {
        target = `@${context.profile}`
      } else if (page.includes(item) && !target) {
        target = i18n.t('commandPalette.page')
      }

      return [
        {
          ...item,
          target,
          rank: SEARCH_RANK.exact,
          hint: undefined,
          start: 0,
          end: 0,
          isPinned: pinned.has(id),
        },
      ]
    }
    const items = [...pinned].flatMap(resolve)
    const recentItems = recent
      .flatMap(resolve)
      .slice(0, Math.max(0, DEFAULT_COMMAND_LIMIT - items.length))

    // Fill remaining slots after ranking. Explicit pins are never truncated.
    let remaining = Math.max(
      0,
      DEFAULT_COMMAND_LIMIT - items.length - recentItems.length,
    )

    for (const group of groups) {
      group.items = group.items.slice(0, remaining)
      remaining -= group.items.length
    }

    groups.unshift(
      { heading: i18n.t('commandPalette.pinned'), items },
      { heading: i18n.t('commandPalette.recent'), items: recentItems },
    )
  }

  const unavailable =
    query || category
      ? getUnavailable(
          context,
          terms,
          category,
          aliases,
          new Set([...hidden, ...all.map(item => getCommandKey(item.id))]),
        )
      : []

  // Never let an approximate result in an earlier group displace a literal hit.
  const exact =
    groups.some(group =>
      group.items.some(item => item.rank < SEARCH_RANK.correction),
    ) || unavailable.some(item => item.rank < SEARCH_RANK.correction)

  if (exact) {
    for (const group of groups) {
      group.items = group.items.filter(
        item => item.rank < SEARCH_RANK.correction,
      )
    }
  }

  const visibleGroups = groups.filter(group => group.items.length)

  return {
    categories,
    token,
    category,
    terms,
    scope,
    unavailable: exact
      ? unavailable.filter(item => item.rank < SEARCH_RANK.correction)
      : unavailable,
    suggestions:
      query && !visibleGroups.length && !unavailable.length
        ? getSuggestions(
            terms,
            all
              .filter(
                item => !category || getCommandCategory(item.id) === category,
              )
              .map(item => item.label),
          )
        : [],
    matched:
      query || category
        ? groups.reduce((sum, group) => sum + group.items.length, 0)
        : undefined,
    groups: visibleGroups,
    total,
  } as const
}
