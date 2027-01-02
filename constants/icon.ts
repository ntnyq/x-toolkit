import {
  ArrowLeftIcon,
  BookmarkIcon,
  BookOpenIcon,
  CheckIcon,
  ChevronDownIcon,
  CircleHelpIcon,
  ClockIcon,
  DownloadIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  FileTextIcon,
  FilmIcon,
  HistoryIcon,
  ImageDownIcon,
  ImageOffIcon,
  ImagesIcon,
  InfoIcon,
  KeyboardIcon,
  LanguagesIcon,
  LinkIcon,
  ListFilterIcon,
  NotebookPenIcon,
  PaletteIcon,
  PanelBottomIcon,
  PanelsTopLeftIcon,
  PauseIcon,
  PlayIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SearchIcon,
  Settings2Icon,
  Trash2Icon,
  TriangleAlertIcon,
  UsersIcon,
  VideoOffIcon,
  XIcon,
} from '@lucide/vue'

/**
 * Lucide components associated with the extension's semantic icon names.
 */
export const ICONS = {
  alert: TriangleAlertIcon,
  back: ArrowLeftIcon,
  book: BookOpenIcon,
  bookmark: BookmarkIcon,
  /**
   * Post card editor, distinct from the media download icon.
   */
  card: PanelsTopLeftIcon,
  check: CheckIcon,
  chevronDown: ChevronDownIcon,
  clock: ClockIcon,
  close: XIcon,
  download: DownloadIcon,
  external: ExternalLinkIcon,
  file: FileTextIcon,
  help: CircleHelpIcon,
  history: HistoryIcon,
  imageDown: ImageDownIcon,
  imageOff: ImageOffIcon,
  images: ImagesIcon,
  /***
   * Identifies the About section alongside the Help shortcut.
   */
  info: InfoIcon,
  keyboard: KeyboardIcon,
  languages: LanguagesIcon,
  link: LinkIcon,
  /**
   * Download records tab beside the media selection tab.
   */
  list: ListFilterIcon,
  more: EllipsisIcon,
  note: NotebookPenIcon,
  palette: PaletteIcon,
  pause: PauseIcon,
  play: PlayIcon,
  /**
   * Matches the placement control for actions shown on posts.
   */
  postBar: PanelBottomIcon,
  refresh: RefreshCwIcon,
  /**
   * Restore a preference to its default value.
   */
  reset: RotateCcwIcon,
  search: SearchIcon,
  settings: Settings2Icon,
  trash: Trash2Icon,
  users: UsersIcon,
  video: FilmIcon,
  videoOff: VideoOffIcon,
} satisfies Record<string, typeof DownloadIcon>
