// One icon set (Lucide), one size and stroke everywhere; icons take their text colour.
import { Droplet, PanelRightClose, PanelRightOpen,
  House, Disc3, MicVocal, ListStart, ListPlus, CirclePlus, CircleCheck, AudioLines, Music2, SunMoon, Layers, Palette, Dices,
  PanelLeftOpen, PanelLeftClose, Settings, HandHeart, Trash2, Clock3, Search, X, RotateCcw, TriangleAlert, Library, Ellipsis,
  ChevronLeft, ChevronRight, ChevronDown, ChevronUp, Shuffle, Repeat, Repeat1, SkipBack, SkipForward, Volume2, Volume1, VolumeX,
  ListMusic, Maximize2, Minimize2, Minus, Square, Copy, Play, Pause, Download, Folder, Heart, ExternalLink, Trophy, Check, ArrowLeft, ArrowRight,
} from 'lucide-react';

const ICONS = {
  home: House, disc: Disc3, lyrics: MicVocal, playNext: ListStart, addQueue: ListPlus, plusCircle: CirclePlus, checkCircle: CircleCheck,
  exclusive: AudioLines, music: Music2, theme: SunMoon, glass: Layers, droplet: Droplet, palette: Palette, dice: Dices, sidebarOpen: PanelLeftOpen, panelHide: PanelRightClose, panelShow: PanelRightOpen,
  sidebarClose: PanelLeftClose, settings: Settings, support: HandHeart, trash: Trash2, clock: Clock3, search: Search, close: X,
  retry: RotateCcw, warning: TriangleAlert, library: Library, more: Ellipsis, chevronLeft: ChevronLeft, chevronRight: ChevronRight,
  chevronDown: ChevronDown, chevronUp: ChevronUp, shuffle: Shuffle, repeat: Repeat, repeatOne: Repeat1, prev: SkipBack, next: SkipForward,
  volume: Volume2, volumeLow: Volume1, volumeOff: VolumeX, queue: ListMusic, maximize: Maximize2, minimize: Minimize2, winMin: Minus,
  winMax: Square, winRestore: Copy, play: Play, pause: Pause, download: Download, folder: Folder, heart: Heart, external: ExternalLink,
  charts: Trophy, check: Check, back: ArrowLeft, forward: ArrowRight,
};

export default function Icon({ n, size = 18, stroke = 1.5, fill, className }) {
  const C = ICONS[n];
  if (!C) return null;
  return <C size={size} strokeWidth={stroke} fill={fill || 'none'} className={'ico ' + (className || '')} aria-hidden="true" absoluteStrokeWidth />;
}
