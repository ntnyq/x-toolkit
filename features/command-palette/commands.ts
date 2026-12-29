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
  Eye,
  EyeOff,
  FolderArchive,
  Gauge,
  Globe,
  Hash,
  History,
  ImageDown,
  ImagePlus,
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
import { AD_REVIEW_KEY, AD_REVIEW_MS } from '~/features/ad-stats/model'
import { sendArchiveRequest } from '~/features/archive/utils/client'
import { changeHistory } from '~/features/browsing-history/utils/client'
import { PREFERENCE_SECTIONS } from '~/features/preferences/constants/sections'
import { AuthorSchema } from '~/schemas/shared/identity'
import { activeLocale } from '~/utils/language'
import { extractPostIdFromUrl } from '~/utils/video/identity'
import { openPage, openTool } from './actions'
import { COMMAND_LABELS } from './labels'
import { findMatch, normalizeQuery } from './search'
import type { SurfaceMode } from '~/composables/useSurfaceMode'
import type { PlayerActions } from '~/features/player/commands'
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
   * Actions for the player selected before opening the palette.
   */
  player?: PlayerActions
  /**
   * Public reply editor bound to this account.
   */
  reply?: () => void
  /**
   * Save the original photo after rechecking its permalink.
   */
  collectPhoto?: (event: Event) => Promise<void>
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
   * Open media or filter the download history by an exact author.
   */
  openMedia: (view?: 'videos' | 'history', author?: string) => void
  /**
   * Verified viewer for selecting the local bookmark account.
   */
  bookmarkViewer?: string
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
  /**
   * Eligible posts in the verified account and current reading surface.
   */
  reading?: {
    count: number
    revealed: boolean
    mark: () => Promise<void>
    toggle: () => void
  }
  /**
   * Ad review availability follows the same master and observation switches as settings.
   */
  ads?: { reviewing: boolean; canReview: boolean }
  /**
   * Local extension surface mode, independent of the site's own appearance.
   */
  appearance?: { mode: SurfaceMode; save: (mode: SurfaceMode) => Promise<void> }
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

  const postId = searching && extractPostIdFromUrl(post.links.clean)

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
  const { player, reply, collectPhoto } = context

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
            + (id === 'rate' ? ` → ${player.rate}×` : ''),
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

  if (collectPhoto && !browser.extension?.inIncognitoContext) {
    items.push({
      id: 'collectPhoto',
      label: i18n.t(COMMAND_LABELS.collectPhoto),
      keywords: ['meme', 'photo'],
      icon: ImagePlus,
      run: collectPhoto,
    })
  }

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

  const { reading } = context

  if (reading?.count) {
    const id = reading.revealed ? 'restoreReading' : 'revealReading'

    items.push(
      {
        id: 'markAll',
        label: i18n.t(COMMAND_LABELS.markAll),
        keywords: ['mark all read', '全部已读', '全部已讀'],
        icon: ListCheck,
        count: reading.count,
        run: reading.mark,
      },
      {
        id,
        label: i18n.t(COMMAND_LABELS[id]),
        keywords: reading.revealed
          ? ['restore', '恢复折叠', '恢復摺疊']
          : ['reveal', 'show all'],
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
          type: 'visits-author',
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
    run: () => context.openMedia('history', author),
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
        return openTool('open-bookmarks', { author, viewerId: bookmarkViewer })
      },
    })
  }

  return items
}

/**
 * Keep secondary settings destinations hidden until the user searches.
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
          return openPage({ type: 'open-settings', section: 'relationships' })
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
            type: 'open-settings',
            section: 'relationships/activity',
          })
        },
      },
    )
  }

  if (query) {
    // Two-letter Latin prefixes such as "pa" also match common page commands.
    for (const [id, icon, url, terms] of [
      [
        'website',
        Globe,
        getSiteUrl(activeLocale.value),
        ['homepage', '官网', '官網'],
      ],
      [
        'repository',
        CodeXml,
        REPOSITORY_URL,
        ['github', 'source', '源码', '原始碼'],
      ],
      [
        'feedback',
        MessageSquareWarning,
        `${REPOSITORY_URL}/issues/new`,
        ['issue', 'bug', '反馈', '回報'],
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
          '项目',
          '專案',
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
  const author = query && getCommandAuthor(context)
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

  const { ads, appearance } = context

  if (ads) {
    if (ads.reviewing || ads.canReview) {
      const id = ads.reviewing ? 'hideAds' : 'showAds'

      features.push({
        id,
        label: i18n.t(COMMAND_LABELS[id]),
        keywords: ['ads', id],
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
          type: 'open-settings',
          section: 'interface-cleanup/statistics',
        })
      },
    })
  }

  const links = getLinks(
    query,
    context.canEditNote && !browser.extension?.inIncognitoContext,
  )

  if (appearance && query) {
    for (const [id, icon] of [
      ['lightMode', Sun],
      ['darkMode', Moon],
      ['systemMode', Monitor],
      ['pageMode', PanelsTopLeft],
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
    run: () => context.openMedia('history'),
  })

  return [
    {
      heading: i18n.t('commandPalette.post'),
      items: getPostCommands(context, !!query),
    },
    {
      heading: `@${author}`,
      items: author ? getAuthorCommands(context, author) : [],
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
