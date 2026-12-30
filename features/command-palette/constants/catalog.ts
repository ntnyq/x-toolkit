import { SURFACE_MODES } from '../../../constants/theme.ts'
import { ASSISTANT_MODES } from '../../ai/constants/modes.ts'

/**
 * Translation keys shared by the command registry and the build-time pinyin index.
 */
export const COMMAND_LABELS = {
  /**
   * View ad statistics.
   */
  adStatistics: 'commandPalette.adStatistics',
  /**
   * Label for the archive command.
   */
  archive: 'archive.title',
  /**
   * Summarize conversation with AI.
   */
  [ASSISTANT_MODES.summary]: 'commandPalette.summary',
  /**
   * Translate post with AI.
   */
  [ASSISTANT_MODES.translate]: 'commandPalette.translate',
  /**
   * View bookmarks from this author.
   */
  authorBookmarks: 'commandPalette.authorBookmarks',
  /**
   * View downloads from this author.
   */
  authorDownloads: 'commandPalette.authorDownloads',
  /**
   * Copy author handle.
   */
  authorHandle: 'commandPalette.authorHandle',
  /**
   * View browsing history for this author.
   */
  authorHistory: 'commandPalette.authorHistory',
  /**
   * Search posts by this author.
   */
  authorPosts: 'commandPalette.authorPosts',
  /**
   * Copy author profile link.
   */
  authorProfile: 'commandPalette.authorProfile',
  /**
   * Label for the bookmarks command.
   */
  bookmarks: 'bookmarks.title',
  /**
   * Create share card.
   */
  card: 'commandPalette.card',
  /**
   * Label for the changelog command.
   */
  changelog: 'changelog.title',
  /**
   * View relationship changes.
   */
  changes: 'commandPalette.changes',
  /**
   * Copy post link.
   */
  clean: 'commandPalette.clean',
  /**
   * Download media from this post.
   */
  download: 'commandPalette.download',
  /**
   * View download history.
   */
  downloads: 'commandPalette.downloads',
  /**
   * Exit picture-in-picture.
   */
  exitPip: 'player.exitPip',
  /**
   * Report an issue.
   */
  feedback: 'commandPalette.feedback',
  /**
   * View following list.
   */
  following: 'commandPalette.following',
  /**
   * Capture a video frame.
   */
  frame: 'player.frame',
  /**
   * Copy FXTwitter link.
   */
  fx: 'commandPalette.fx',
  /**
   * Label for the help command.
   */
  help: 'guide.title',
  /**
   * Resume hiding ads.
   */
  hideAds: 'commandPalette.hideAds',
  /**
   * Collapse filtered replies again.
   */
  hideReplies: 'commandPalette.hideReplies',
  /**
   * Label for the history command.
   */
  history: 'browsingHistory.title',
  /**
   * Mark loaded posts as read.
   */
  markAll: 'reading.all',
  /**
   * Copy Markdown link.
   */
  markdown: 'commandPalette.markdown',
  /**
   * Label for the media command.
   */
  media: 'commandPalette.media',
  /**
   * Label for the note command.
   */
  note: 'commandPalette.notes',
  /**
   * Navigate to the author of the current post.
   */
  openAuthor: 'commandPalette.openAuthor',

  /**
   * Open the focused timeline post in a separate tab.
   */
  openPost: 'archive.openPost',
  /**
   * Pause interface cleanup.
   */
  pauseCleanup: 'commandPalette.pauseCleanup',
  /**
   * Pause browsing history recording.
   */
  pauseHistory: 'commandPalette.pauseHistory',
  /**
   * Enter picture-in-picture.
   */
  pip: 'player.pip',
  /**
   * Save the video cover.
   */
  poster: 'image.poster',
  /**
   * Copy post ID.
   */
  postId: 'commandPalette.postId',
  /**
   * Cycle playback speed.
   */
  rate: 'player.rate',
  /**
   * Mark as read.
   */
  read: 'commandPalette.read',
  /**
   * Open reader mode.
   */
  reader: 'commandPalette.reader',
  /**
   * Open the reply assistant.
   */
  reply: 'commandPalette.replyAssistant',
  /**
   * Open the source repository.
   */
  repository: 'about.repository',
  /**
   * Restore read post display rules.
   */
  restoreReading: 'commandPalette.restoreReading',
  /**
   * Resume interface cleanup.
   */
  resumeCleanup: 'commandPalette.resumeCleanup',
  /**
   * Resume browsing history recording.
   */
  resumeHistory: 'commandPalette.resumeHistory',
  /**
   * Temporarily show all posts.
   */
  revealReading: 'commandPalette.revealReading',
  /**
   * Label for the settings command.
   */
  settings: 'commandPalette.settings',
  /**
   * Localized qualifier for settings destinations.
   */
  settingsSuffix: 'common.settings',
  /**
   * Label for the shortcuts command.
   */
  shortcuts: 'commandPalette.shortcuts',
  /**
   * Temporarily show ads.
   */
  showAds: 'adStats.start',

  /**
   * Show filtered replies.
   */
  showReplies: 'commandPalette.showReplies',
  /**
   * Switch to dark mode.
   */
  [SURFACE_MODES.darkMode]: 'commandPalette.darkMode',
  /**
   * Switch to light mode.
   */
  [SURFACE_MODES.lightMode]: 'commandPalette.lightMode',
  /**
   * Match X appearance.
   */
  [SURFACE_MODES.pageMode]: 'commandPalette.pageMode',
  /**
   * Use system appearance.
   */
  [SURFACE_MODES.systemMode]: 'commandPalette.systemMode',
  /**
   * Copy post text.
   */
  text: 'commandPalette.text',
  /**
   * Mark as unread.
   */
  unread: 'commandPalette.unread',
  /**
   * Download the active video.
   */
  video: 'player.download',
  /**
   * Label for the visibility command.
   */
  visibility: 'visibility.title',
  /**
   * Copy VXTwitter link.
   */
  vx: 'commandPalette.vx',
  /**
   * Visit the localized website.
   */
  website: 'about.website',
} as const

/**
 * Alternate names keyed by executable command ID. The locale compiler indexes
 * Chinese synonyms alongside labels so both use the same pronunciation rules.
 */
export const COMMAND_ALIASES: Record<string, string[]> = {
  adStatistics: ['广告数据', '廣告數據', 'ad report'],
  archive: ['账号媒体归档', '帳號媒體封存', '打包下载', '打包下載'],
  [ASSISTANT_MODES.summary]: ['摘要', '概括', 'summarize', 'tldr'],
  [ASSISTANT_MODES.translate]: ['译文', '譯文', 'translation'],
  authorBookmarks: ['作者收藏', '作者書籤', 'author bookmarks'],
  authorDownloads: ['作者下载', '作者下載', 'author downloads'],
  authorHandle: ['作者账号', '作者帳號', 'handle'],
  authorHistory: ['作者历史', '作者歷史', 'author history'],
  authorPosts: ['作者帖子', '作者貼文', 'author posts'],
  card: ['截图', '截圖', '分享图片', '分享圖片', 'share card'],
  changelog: ['更新日志', '更新日誌', 'release notes'],
  clean: ['复制链接', '複製連結', '原链接', '原連結', 'url', 'permalink'],
  downloads: ['下载历史', '下載歷史', '下载列表', '下載清單', 'downloads'],
  exitPip: ['关闭小窗', '關閉小窗', 'exit pip'],
  feedback: ['反馈', '回報', 'report problem', '项目', '專案'],
  frame: ['视频截图', '影片截圖', '截帧', '擷取畫面', 'snapshot'],
  help: ['教程', '教學', '文档', '文件', 'docs', 'tutorial'],
  history: ['浏览记录', '瀏覽紀錄', '足迹', '足跡', 'recent posts'],
  markAll: ['全部已读', '全部已讀', '一键已读', '全部標為已讀'],
  markdown: ['md', 'md link'],
  media: ['批量下载', '批次下載', 'batch download', 'bulk download'],
  note: ['昵称', '暱稱', '别名', '別名', 'nickname'],
  pip: ['小窗播放', '浮动窗口', '浮動視窗', 'mini player'],
  poster: ['缩略图', '縮圖', 'thumbnail'],
  rate: ['播放速度', '倍速', 'playback speed'],
  reader: ['阅读器', '閱讀器', 'reading mode'],
  relationshipChanges: ['取关', '取消追蹤', 'unfollow'],
  repository: ['源码', '原始碼', 'repo', '项目', '專案'],
  restoreReading: ['恢复折叠', '恢復摺疊'],
  'settings-appearance': ['主题设置', '主題設定', 'theme settings'],
  'settings-player': ['视频设置', '影片設定', 'video settings'],
  'settings-reading': ['已读设置', '已讀設定', 'mark read'],
  'settings-relationships': ['关注列表', '追蹤清單', 'following list'],
  text: ['复制文字', '複製文字', '复制文本', 'copy tweet'],
  visibility: ['限流', '查限流', '隐形封禁', '隱形封禁', 'shadow ban'],
  website: ['官网', '官網', 'official site', '项目', '專案'],
  bookmarks: [
    '收藏夹',
    '收藏夾',
    'favorites',
    'saved posts',
    'お気に入り',
    '즐겨찾기',
  ],
  'settings-downloads': [
    '文件名',
    '檔名',
    '画质',
    '畫質',
    'filename',
    'quality',
  ],
  'settings-interface-cleanup': [
    '广告过滤',
    '廣告過濾',
    '去广告',
    '去廣告',
    'ad blocker',
  ],
  shortcuts: [
    '热键',
    '熱鍵',
    '快捷键',
    '快速鍵',
    '键盘快捷键',
    '鍵盤快速鍵',
    'keybindings',
    'ホットキー',
    '단축키',
  ],
  [SURFACE_MODES.darkMode]: [
    '夜间模式',
    '夜間模式',
    '深色主题',
    '深色主題',
    'night mode',
    'ダーク',
    '야간 모드',
  ],
  [SURFACE_MODES.lightMode]: [
    '日间模式',
    '日間模式',
    '浅色主题',
    '淺色主題',
    'day mode',
  ],
}
