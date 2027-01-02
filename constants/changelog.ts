import type { ChangelogEntry } from '../types/changelog'

/**
 * Bundled release history, newest first. Add matching messages in every locale
 * when preparing a release; keep version numbers aligned with package.json.
 */
export const CHANGELOG_ENTRIES = [
  {
    date: '2027-01-02',
    version: '0.0.17',
    changes: [
      {
        key: 'changelog.releases.v0_0_17.shareCardPreviewFlicker',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_17.firefoxDownloadCancellation',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_17.interactionCircle',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_17.settingsAllowlistBackup',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_17.resumableFollowingSync',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_17.unfollowBatchControls',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_17.aiTaskHistory',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_17.circleProgressRecovery',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_17.replayQueueRecovery',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_17.aiSettingsRecovery',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_17.bookmarkLibraryAccountSelection',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_17.postBarLivePreview',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_17.popupMediaNavigation',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_17.circleBackgroundTabReuse',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_17.circleCollectionReliability',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_17.popupTabRetry',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_17.settingsAndMediaPerformance',
        type: 'changelog.improvement',
      },
    ],
  },
  {
    date: '2026-12-30',
    version: '0.0.16',
    changes: [
      {
        key: 'changelog.releases.v0_0_16.postActionLayout',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_16.shareCardAuthorAvatars',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_16.postDetailNotePosition',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_16.thirdPartyLinkNotice',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_16.floatingToolkitButton',
        type: 'changelog.improvement',
      },
    ],
  },
  {
    date: '2026-12-30',
    version: '0.0.15',
    changes: [
      {
        key: 'changelog.releases.v0_0_15.commandCategoryKeyboard',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_15.settingsKeyboardNavigation',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_15.bookmarkCalendarFilter',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_15.settingsCollapsibleSidebar',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_15.contentCommandPalette',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_15.postActionBar',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_15.aiReplyContextAndDrafts',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_15.visibilityAutomatic',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_15.readerOutlineLayout',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_15.settingsStartup',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_15.projectSupport',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_15.bookmarkExportAndStorage',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_15.offlineArchiveLayout',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_15.gifDownloadRetry',
        type: 'changelog.fix',
      },
    ],
  },
  {
    date: '2026-12-28',
    version: '0.0.14',
    changes: [
      {
        key: 'changelog.releases.v0_0_14.navigationCleanup',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_14.cleanupCategoryPreviews',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_14.settingsSidebarOrder',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_14.readMarks',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_14.videoResume',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_14.threadReader',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_14.timelineDuplicates',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_14.replyKeywords',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_14.localizedGuidesAndDemos',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_14.localArchiveZip',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_14.firefoxAndroidMinimum',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_14.hidePromotedContent',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_14.localAdStatistics',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_14.promotedPostDiagnostics',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_14.adApiStructure',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_14.adObservationMode',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_14.adDuplicateCounts',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_14.followingManagement',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_14.accountVisibility',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_14.settingsDetails',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_14.visibilitySampleRefresh',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_14.followingStatusAndHistory',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_14.themeTextContrast',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_14.adReviewCountdown',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_14.settingsLanguageSwitch',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_14.redesignedHomeAds',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_14.replyVisibilityComparison',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_14.adSourceDisclosure',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_14.websiteFeatureCards',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_14.downloadTabNavigation',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_14.archivePostDates',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_14.localArchiveAttachments',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_14.readingPreferenceSync',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_14.followingSyncProgress',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_14.visibilityReportExpiry',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_14.postShareLinks',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_14.privateProfileNotes',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_14.bookmarkLibrary',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_14.aiReplyAssistant',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_14.bookmarkLibraryLayout',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_14.aiReplyPreferences',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_14.privateNoteExample',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_14.adDiagnosticTables',
        type: 'changelog.improvement',
      },
    ],
  },
  {
    date: '2026-12-26',
    version: '0.0.13',
    changes: [
      {
        key: 'changelog.releases.v0_0_13.preserveVideoIndexInLongFilenames',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_13.videoPlayerPreferences',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_13.videoPlayerTools',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_13.interfaceCleanup',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_13.conciseActionLabels',
        type: 'changelog.improvement',
      },
    ],
  },
  {
    date: '2026-12-24',
    version: '0.0.12',
    changes: [
      {
        key: 'changelog.releases.v0_0_12.profileArchiveOriginals',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_12.floatingDownloadButton',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_12.browsingHistoryViewerRecognition',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_12.browsingHistoryCount',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_12.websiteNavigation',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_12.firefoxInstallLinks',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_12.separateAboutAndHelp',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_12.shortDramaFilenames',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_12.mp4RetryFilename',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_12.browsingHistorySelects',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_12.browsingHistoryDateInputs',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_12.downloadAuthorSearch',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_12.archiveCountPresets',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_12.downloadTooltipsAndBadges',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_12.mediaListLoadingAndScrolling',
        type: 'changelog.improvement',
      },
    ],
  },
  {
    date: '2026-12-19',
    version: '0.0.11',
    changes: [
      {
        key: 'changelog.releases.v0_0_11.browsingHistoryAccountDetection',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_11.websiteLegacyChineseLinks',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_11.websiteDownloadDemo',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_11.duplicatePostDownloadButton',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_11.toolkitThemeSelectors',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_11.firefoxExtensionId',
        type: 'changelog.improvement',
      },
    ],
  },
  {
    date: '2026-12-18',
    version: '0.0.10',
    changes: [
      {
        key: 'changelog.releases.v0_0_10.searchableGuides',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_10.archiveTimeZonePicker',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_10.toolbarNoticeDismissal',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_10.taskProgressDisplay',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_10.archiveDateRangeProcessing',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_10.localBrowsingHistory',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_10.browsingHistoryDownloadLinks',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_10.settingsNavigation',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_10.welcomeAndHelp',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_10.interfaceLanguage',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_10.mixedMediaDownloadPriority',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_10.missingPostVideos',
        type: 'changelog.fix',
      },
    ],
  },
  {
    date: '2026-12-16',
    version: '0.0.9',
    changes: [
      {
        key: 'changelog.releases.v0_0_9.originalImageDownloads',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_9.cardAndPostMedia',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_9.mediaDetailsAndAttribution',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_9.sharedVideoDuplicates',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_9.compactMediaPanel',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_9.backgroundImageQueue',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_9.downloadHistoryDetails',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_9.filenameVariableButtons',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_9.downloadConfirmationContext',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_9.cancelPendingFileJobs',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_9.fileHistoryDuplicateCheck',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_9.downloadActionFeedback',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_9.hlsVideoDownloads',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_9.articleVideoDetection',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_9.profileArchive',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_9.archiveSourcesAndExport',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_9.archiveExportRetry',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_9.timelineDownloadButtons',
        type: 'changelog.fix',
      },
    ],
  },
  {
    date: '2026-12-14',
    version: '0.0.8',
    changes: [
      {
        key: 'changelog.releases.v0_0_8.sharedGifDetection',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_8.fasterTimelineDownloadButton',
        type: 'changelog.improvement',
      },
      {
        key: 'changelog.releases.v0_0_8.xToolkitBranding',
        type: 'changelog.improvement',
      },
    ],
  },
  {
    date: '2026-12-13',
    version: '0.0.7',
    changes: [
      {
        key: 'changelog.releases.v0_0_7.publicPostVideoDetection',
        type: 'changelog.feature',
      },
    ],
  },
  {
    date: '2026-12-08',
    version: '0.0.6',
    changes: [
      {
        key: 'changelog.releases.v0_0_6.downloadButtonPosition',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_6.animatedGifDownload',
        type: 'changelog.feature',
      },
    ],
  },
  {
    date: '2026-11-26',
    version: '0.0.5',
    changes: [
      {
        key: 'changelog.releases.v0_0_5.liveReplayDownloads',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_5.downloadQueueReliability',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_5.replayQualityFallback',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_5.postVideoCapture',
        type: 'changelog.fix',
      },
      {
        key: 'changelog.releases.v0_0_5.narrowPopupLayout',
        type: 'changelog.fix',
      },
    ],
  },
  {
    date: '2026-11-14',
    version: '0.0.4',
    changes: [
      {
        key: 'changelog.releases.v0_0_4.bundledChangelog',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_4.postActionDownloadUi',
        type: 'changelog.feature',
      },
      {
        key: 'changelog.releases.v0_0_4.inlineDownloadStyle',
        type: 'changelog.improvement',
      },
    ],
  },
  {
    date: '2026-10-12',
    version: '0.0.3',
    changes: [
      {
        key: 'changelog.releases.v0_0_3.interface',
        type: 'changelog.improvement',
      },
      { key: 'changelog.releases.v0_0_3.quickDownload', type: 'changelog.fix' },
    ],
  },
  {
    date: '2026-10-09',
    version: '0.0.2',
    changes: [
      { key: 'changelog.releases.v0_0_2.queue', type: 'changelog.feature' },
      { key: 'changelog.releases.v0_0_2.batch', type: 'changelog.feature' },
      {
        key: 'changelog.releases.v0_0_2.interface',
        type: 'changelog.improvement',
      },
      { key: 'changelog.releases.v0_0_2.position', type: 'changelog.fix' },
    ],
  },
  {
    date: '2026-10-03',
    version: '0.0.1',
    changes: [
      { key: 'changelog.releases.v0_0_1.download', type: 'changelog.feature' },
      {
        key: 'changelog.releases.v0_0_1.preferences',
        type: 'changelog.feature',
      },
      { key: 'changelog.releases.v0_0_1.languages', type: 'changelog.feature' },
    ],
  },
] as const satisfies readonly ChangelogEntry[]
