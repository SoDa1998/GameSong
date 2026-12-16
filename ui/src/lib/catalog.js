// The archive's own sections: charts, album types, platforms, A–Z.
export const CHARTS = [
  { id: 'top40', path: '/top40', label: 'Top 40' },
  { id: 'month6', path: '/last-6-months-top-100', label: 'Top 100 · 6 months' },
  { id: 'new100', path: '/top-100-newly-added', label: 'Top 100 · new' },
  { id: 'fav', path: '/most-favorites', label: 'Most favourited' },
  { id: 'viewing', path: '/currently-viewed', label: 'Being viewed now' },
  { id: 'all1000', path: '/all-time-top-1000', label: 'Top 1000 · all time' },
];
export const TYPES = [
  { path: '/game-soundtracks/ost', name: 'Soundtracks', note: 'Official releases' },
  { path: '/game-soundtracks/gamerips', name: 'Gamerips', note: 'Ripped from the game files' },
  { path: '/game-soundtracks/arrangements', name: 'Arrangements', note: 'Reworked by other artists' },
  { path: '/game-soundtracks/remixes', name: 'Remixes', note: 'Remixed tracks' },
  { path: '/game-soundtracks/singles', name: 'Singles', note: 'One or two songs' },
  { path: '/game-soundtracks/compilations', name: 'Compilations', note: 'Across several games' },
  { path: '/game-soundtracks/inspired-by', name: 'Inspired by', note: 'Music made for a game’s world' },
];
export const PLATFORMS = [
  ['nintendo-switch', 'Switch'], ['switch-2', 'Switch 2'], ['playstation-5', 'PS5'], ['playstation-4', 'PS4'],
  ['windows', 'Windows'], ['steam', 'Steam'], ['xbox-series-x', 'Xbox Series X/S'], ['xbox-one', 'Xbox One'],
  ['nintendo-snes', 'SNES'], ['nintendo-nes', 'NES'], ['nintendo-64', 'N64'], ['nintendo-gamecube', 'GameCube'],
  ['nintendo-wii', 'Wii'], ['nintendo-wii-u', 'Wii U'], ['gameboy', 'Game Boy'], ['gameboy-advance', 'GBA'],
  ['nintendo-ds', 'DS'], ['nintendo-3ds', '3DS'], ['playstation', 'PS1'], ['playstation-2', 'PS2'],
  ['playstation-3', 'PS3'], ['playstation-portable-psp', 'PSP'], ['playstation-vita', 'PS Vita'], ['xbox', 'Xbox'],
  ['xbox-360', 'Xbox 360'], ['sega-mega-drive-genesis', 'Genesis'], ['sega-saturn', 'Saturn'], ['sega-dreamcast', 'Dreamcast'],
  ['arcade', 'Arcade'], ['neo-geo', 'Neo Geo'], ['commodore-64', 'C64'], ['android', 'Android'],
  ['ios', 'iOS'], ['mac-os', 'macOS'], ['linux', 'Linux'], ['roblox', 'Roblox'], ['virtual-reality', 'VR'],
].map(([slug, name]) => ({ path: '/game-soundtracks/' + slug, name }));
export const LETTERS = ['0-9', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
export const ATYPES = [['', 'All'], ['1', 'Soundtracks'], ['2', 'Gamerips'], ['3', 'Singles'], ['5', 'Arrangements'], ['4', 'Remixes'], ['6', 'Compilations'], ['7', 'Inspired by']];
export const SORTS = [['relevance', 'Relevance'], ['popularity', 'Popularity'], ['timestamp', 'Date added'], ['year', 'Year'], ['name', 'Name']];
