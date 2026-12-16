#!/usr/bin/env bash
# Builds GameSong (Tauri 2 + React) with the GNU Rust toolchain.
#   ./build.sh          release build -> dist/GameSong-Portable-<v>.exe, dist/GameSong-Setup-<v>.exe, dist/unpacked/
#   ./build.sh debug    debug build of the app only (dist/unpacked/)
#   ./build.sh check    cargo check only
#
# This PC has only stable-x86_64-pc-windows-gnu. Crates that use raw-dylib need dlltool/as from WinLibs, and WinLibs'
# gcc breaks on paths with spaces, so: WinLibs first on PATH for dlltool/as, rustup's self-contained gcc as the linker,
# and an 8.3 (space-free) target directory.
set -euo pipefail
cd "$(dirname "$0")"
MODE="${1:-release}"
VERSION="$(node -p "require('./package.json').version")"

WINLIBS="$(ls -d "$LOCALAPPDATA"/Microsoft/WinGet/Packages/BrechtSanders.WinLibs.POSIX.UCRT*/mingw64/bin 2>/dev/null | head -1)"
TOOLCHAIN="$(ls -d "$USERPROFILE"/.rustup/toolchains/stable-x86_64-pc-windows-gnu 2>/dev/null | head -1)"
export PATH="$(cygpath -u "$WINLIBS"):$HOME/.cargo/bin:$PATH"
export CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER="$(cygpath -m "$TOOLCHAIN")/lib/rustlib/x86_64-pc-windows-gnu/bin/self-contained/x86_64-w64-mingw32-gcc.exe"
export RUSTFLAGS="-C link-self-contained=yes"
SHORT_LOCAL="$(cygpath -m -s "$LOCALAPPDATA")"
export CARGO_TARGET_DIR="$SHORT_LOCAL/gamesong-target"

if [ "$MODE" = "check" ]; then (cd src-tauri && cargo check --message-format short); exit 0; fi
[ "${SKIP_UI:-0}" = "1" ] || npm run build --silent

PROFILE_FLAG="--release"; OUT="release"
if [ "$MODE" = "debug" ]; then PROFILE_FLAG=""; OUT="debug"; fi
(cd src-tauri && cargo build $PROFILE_FLAG --features tauri/custom-protocol)

# GNU builds load WebView2Loader.dll at start-up; it must sit next to the exe.
LOADER="$(find "$CARGO_TARGET_DIR/$OUT/build" -path '*webview2-com-sys*' -name WebView2Loader.dll -path '*x64*' 2>/dev/null | head -1)"
[ -n "$LOADER" ] || { echo "WebView2Loader.dll not found"; exit 1; }
rm -rf dist/unpacked && mkdir -p dist/unpacked
cp "$CARGO_TARGET_DIR/$OUT/gamesong.exe" dist/unpacked/GameSong.exe
cp "$LOADER" dist/unpacked/WebView2Loader.dll
[ "$MODE" = "debug" ] && { echo "Built: $(pwd)/dist/unpacked/GameSong.exe"; exit 0; }

# Single-file portable exe: the launcher embeds the app + DLL, unpacks them on first run and keeps the user's data
# beside itself. It needs its own target dir (gamesong.exe vs GameSong.exe collide on a case-insensitive disk).
export GS_APP="$(cygpath -m "$CARGO_TARGET_DIR/$OUT/gamesong.exe")"
export GS_LOADER="$(cygpath -m "$LOADER")"
export GS_VERSION="$VERSION"
(cd launcher && CARGO_TARGET_DIR="$SHORT_LOCAL/gamesong-launcher-target" cargo build --release)
rm -f dist/GameSong-Portable-*.exe dist/GameSong-Setup-*.exe
cp "$SHORT_LOCAL/gamesong-launcher-target/release/gamesong-portable.exe" "dist/GameSong-Portable-$VERSION.exe"

# Installer (NSIS, per user, no admin rights): makensis from electron-builder's tool cache.
MAKENSIS="$(ls "$LOCALAPPDATA"/electron-builder/Cache/nsis/nsis-*/Bin/makensis.exe "$LOCALAPPDATA"/electron-builder/Cache/nsis/nsis-*/makensis.exe 2>/dev/null | head -1 || true)"
if [ -n "$MAKENSIS" ]; then
  "$MAKENSIS" -V2 -DVERSION="$VERSION" -DSRC="$(cygpath -w "$(pwd)/dist/unpacked")" -DOUT="$(cygpath -w "$(pwd)/dist/GameSong-Setup-$VERSION.exe")" installer/gamesong.nsi
else
  echo "makensis not found: skipped the installer"
fi
echo "Built: $(pwd)/dist/GameSong-Portable-$VERSION.exe"
echo "       $(pwd)/dist/GameSong-Setup-$VERSION.exe"
