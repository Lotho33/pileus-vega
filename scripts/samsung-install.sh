#!/usr/bin/env bash
# Install Pileus on a Samsung TV in developer mode (docs/SAMSUNG.md), from a
# computer on the same network:
#
#   scripts/samsung-install.sh <TV-IP>                    # build, sign, install, launch
#   scripts/samsung-install.sh <TV-IP> --duid             # only print the TV's DUID
#   scripts/samsung-install.sh <TV-IP> --profile NAME     # sign with your own profile
#                                                         # (e.g. a Samsung certificate)
#   scripts/samsung-install.sh <TV-IP> --no-build         # reuse build/tizen-web/
#
# Needs Tizen Studio's CLI (TIZEN_STUDIO, default ~/tizen-studio) and, to
# build, Node.js 20+ (on the PATH or in the default toolbox; without it an
# existing build/tizen-web/ is reused). The first run makes a Tizen author certificate and a
# signing profile "pileus" for it, under ~/.pileus-tizen/ (password stored
# there, readable only by you). Keep that folder: updates must be signed
# with the same certificate, or the TV refuses them.
set -euo pipefail
cd "$(dirname "$0")/.."

IP="${1:-}"
if [ -z "$IP" ] || [ "${IP#-}" != "$IP" ]; then
  sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'
  exit 1
fi
if ! [[ "$IP" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]]; then
  echo "\"$IP\" isn't an IP address like 192.168.1.50 (the TV's: Settings >" >&2
  echo "General > Network > Network Status)." >&2
  exit 1
fi
shift
PROFILE=""
BUILD=1
DUID_ONLY=0
while [ $# -gt 0 ]; do
  case "$1" in
    --profile) PROFILE="${2:?--profile needs a name}"; shift ;;
    --no-build) BUILD=0 ;;
    --duid) DUID_ONLY=1 ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
  shift
done

STUDIO="${TIZEN_STUDIO:-$HOME/tizen-studio}"
TIZEN="$STUDIO/tools/ide/bin/tizen"
SDB="$STUDIO/tools/sdb"
for t in "$TIZEN" "$SDB"; do
  if [ ! -x "$t" ]; then
    echo "Tizen Studio not found ($t). Install it, or set TIZEN_STUDIO to its folder." >&2
    exit 1
  fi
done
TARGET="$IP:26101"
APP_ID=PileusWeb1.pileus

step() { printf '\n== %s\n' "$*"; }

step "Connecting to the TV ($TARGET)"
port_open() { timeout 3 bash -c "</dev/tcp/$IP/26101" 2>/dev/null; }
MY_IP="$(ip -4 route get "$IP" 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' | head -1)"
MY_IP="${MY_IP:-the IP of this computer}"
if ! port_open; then
  if ping -c1 -W2 "$IP" >/dev/null 2>&1; then
    cat >&2 <<EOF
The TV answers on the network but developer mode is off. On the TV: Apps,
then 1 2 3 4 5 on the remote, Developer mode ON, computer IP $MY_IP,
then turn the TV off and on again (hold the power button).
EOF
  else
    cat >&2 <<EOF
Nothing answers at $IP. Check that the TV is on (not in standby) and on the
same network as this computer, and its IP in Settings > General > Network >
Network Status (TVs often get a new one after a restart).
EOF
  fi
  exit 1
fi
connected() { "$SDB" devices 2>/dev/null | grep -q "^$TARGET[[:space:]]*device"; }
for try in 1 2 3; do
  "$SDB" connect "$TARGET" >/dev/null 2>&1 || true
  connected && break
  # A stale sdb server (laptop slept, network changed) refuses new targets.
  if [ "$try" = 2 ]; then
    "$SDB" kill-server >/dev/null 2>&1 || true
    "$SDB" start-server >/dev/null 2>&1 || true
  fi
  sleep 2
done
if ! connected; then
  cat >&2 <<EOF
Developer mode is on, but the TV doesn't accept this computer. In developer
mode (Apps, then 1 2 3 4 5) the computer IP must be $MY_IP; fix it, then turn
the TV off and on again (hold the power button).
EOF
  exit 1
fi
DUID="$("$SDB" -s "$TARGET" shell 0 getduid 2>/dev/null | tr -d '\r' | tail -1)"
echo "TV DUID: ${DUID:-unknown}"
if [ "$DUID_ONLY" = 1 ]; then
  exit 0
fi

NODE=()
NPM=()
if command -v node >/dev/null 2>&1; then
  NODE=(node)
  NPM=(npm)
elif command -v toolbox >/dev/null 2>&1 && toolbox run node --version >/dev/null 2>&1; then
  NODE=(toolbox run node)
  NPM=(toolbox run npm)
fi
if [ "$BUILD" = 1 ] && [ ${#NODE[@]} = 0 ]; then
  if [ -f build/tizen-web/index.html ]; then
    echo "Node.js not found: reusing the build already in build/tizen-web/." >&2
    BUILD=0
  else
    echo "Node.js 20+ not found, and there's no build to reuse. Install Node.js" >&2
    echo "(on Fedora Atomic: toolbox create && toolbox run sudo dnf install -y nodejs)." >&2
    exit 1
  fi
fi
if [ "$BUILD" = 1 ]; then
  step "Building the app"
  if [ ! -d node_modules ] || [ package-lock.json -nt node_modules ]; then
    "${NPM[@]}" ci --no-audit --no-fund
    touch node_modules
  fi
  "${NODE[@]}" scripts/build-tizen-web.mjs | tail -1
fi
[ -f build/tizen-web/index.html ] || { echo "No build in build/tizen-web/." >&2; exit 1; }

# The CLI keeps its signing profiles in one XML file; a moved or copied
# Tizen Studio can still point at a path from another computer.
PROFILES_XML="$("$TIZEN" cli-config -l 2>/dev/null | sed -n 's/^profiles.path=//p' | head -1)"
if [ -z "$PROFILES_XML" ] || [ ! -f "$PROFILES_XML" ]; then
  PROFILES_XML="$(dirname "$STUDIO")/tizen-studio-data/profile/profiles.xml"
  mkdir -p "$(dirname "$PROFILES_XML")"
  if [ ! -f "$PROFILES_XML" ]; then
    printf '%s\n' '<?xml version="1.0" encoding="UTF-8" standalone="no"?>' '<profiles version="3.1"/>' >"$PROFILES_XML"
  fi
  "$TIZEN" cli-config "default.profiles.path=$PROFILES_XML" >/dev/null
  "$TIZEN" cli-config "profiles.path=$PROFILES_XML" >/dev/null
fi

if [ -z "$PROFILE" ]; then
  PROFILE=pileus
  if ! "$TIZEN" security-profiles list 2>/dev/null | grep -q "^$PROFILE "; then
    step "Creating your signing certificate (first run only)"
    KEYS="$HOME/.pileus-tizen"
    mkdir -p "$KEYS"
    chmod 700 "$KEYS"
    if [ ! -f "$KEYS/author.p12" ]; then
      # A fixed read: `tr </dev/urandom | head` dies of SIGPIPE under pipefail.
      PASS="$(head -c 24 /dev/urandom | base64 | LC_ALL=C tr -dc 'A-Za-z0-9')"
      (umask 077 && printf '%s' "$PASS" >"$KEYS/password")
      "$TIZEN" certificate -a pileus -p "$PASS" -f author -- "$KEYS" >/dev/null
    fi
    PASS="$(cat "$KEYS/password")"
    "$TIZEN" security-profiles add -n "$PROFILE" -a "$KEYS/author.p12" -p "$PASS" >/dev/null
    echo "Certificate in $KEYS (keep it for updates)."
  fi
fi

step "Signing with profile '$PROFILE'"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
cp -r build/tizen-web "$WORK/app"
if ! "$TIZEN" security-profiles list 2>/dev/null | grep -q "^$PROFILE "; then
  echo "No signing profile \"$PROFILE\" in $PROFILES_XML." >&2
  exit 1
fi
"$TIZEN" package -t wgt -s "$PROFILE" -- "$WORK/app" >/dev/null
WGT="$(cd "$WORK/app" && ls ./*.wgt 2>/dev/null | head -1)"
if [ -z "$WGT" ] || ! unzip -l "$WORK/app/${WGT#./}" 2>/dev/null | grep -q author-signature.xml; then
  echo "Signing failed (profile \"$PROFILE\")." >&2
  exit 1
fi
WGT="${WGT#./}"
mkdir -p build
cp "$WORK/app/$WGT" "build/$WGT"
echo "→ build/$WGT"

step "Installing on the TV"
install_wgt() { "$TIZEN" install -n "$WGT" -s "$TARGET" -- "$WORK/app" 2>&1 || true; }
OUT="$(install_wgt)"
# Already there, signed with another certificate: it can only be replaced
# after an uninstall, which also drops its data (server pairing, profile).
if ! grep -q 'install completed' <<<"$OUT" && grep -qiE 'signature|certificate|author' <<<"$OUT" && [ -t 0 ]; then
  printf '\nThe TV refused it: the Pileus already there is signed with another certificate.\n'
  read -r -p "Uninstall that one and install this? It will need pairing with the server again. [y/N] " yn
  if [[ "$yn" =~ ^[yY] ]]; then
    "$TIZEN" uninstall -p "$APP_ID" -s "$TARGET" >/dev/null 2>&1 || true
    OUT="$(install_wgt)"
  fi
fi
if ! grep -q 'install completed' <<<"$OUT"; then
  echo "$OUT" | grep -iE 'error|fail|reason' | head -5 >&2
  if grep -qiE 'signature|certificate|118' <<<"$OUT"; then
    cat >&2 <<EOF

The TV refused the signature. Two common reasons:
  - Pileus is already installed, signed with another certificate: uninstall
    it from the TV first (or run: $TIZEN uninstall -p $APP_ID -s $TARGET).
  - The TV wants a Samsung certificate: in Tizen Studio open Tools >
    Certificate Manager, make a new Samsung certificate (type TV, free Samsung
    account), add this DUID to it: ${DUID:-?}
    then run again with:  scripts/samsung-install.sh $IP --profile <its name>
EOF
  fi
  exit 1
fi
echo "Installed."

step "Launching Pileus"
"$TIZEN" run -p "$APP_ID" -s "$TARGET" >/dev/null 2>&1 || echo "Open Pileus from the TV's apps."
echo "Done. Next time, the same command updates it."
