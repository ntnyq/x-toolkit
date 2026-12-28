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
  ListFilterIcon,
  NotebookPenIcon,
  PaletteIcon,
  PauseIcon,
  PlayIcon,
  RefreshCwIcon,
  SearchIcon,
  Settings2Icon,
  Trash2Icon,
  TriangleAlertIcon,
  UsersIcon,
  VideoOffIcon,
  XIcon,
} from '@lucide/vue'
import type { IconName } from '../types/icon'

/**
 * Lucide components associated with the extension's semantic icon names.
 */
export const ICONS = {
  alert: TriangleAlertIcon,
  back: ArrowLeftIcon,
  book: BookOpenIcon,
  bookmark: BookmarkIcon,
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
  /**
   * Download records tab beside the media selection tab.
   */
  list: ListFilterIcon,
  more: EllipsisIcon,
  note: NotebookPenIcon,
  palette: PaletteIcon,
  pause: PauseIcon,
  play: PlayIcon,
  refresh: RefreshCwIcon,
  search: SearchIcon,
  settings: Settings2Icon,
  trash: Trash2Icon,
  users: UsersIcon,
  video: FilmIcon,
  videoOff: VideoOffIcon,
} satisfies Record<IconName, typeof DownloadIcon>
