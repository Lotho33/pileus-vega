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
# Needs Node.js 20+ and Tizen Studio's CLI (TIZEN_STUDIO, default
# ~/tizen-studio). The first run makes a Tizen author certificate and a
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
"$SDB" connect "$TARGET" >/dev/null 2>&1 || true
if ! "$SDB" devices | grep -q "^$TARGET"; then
  cat >&2 <<EOF
The TV doesn't answer. Check that:
  - it is on and on the same network as this computer;
  - developer mode is on (Apps, then 1 2 3 4 5 on the remote) with THIS
    computer's IP, and the TV was restarted afterwards.
EOF
  exit 1
fi
DUID="$("$SDB" -s "$TARGET" shell 0 getduid 2>/dev/null | tr -d '\r' | tail -1)"
echo "TV DUID: ${DUID:-unknown}"
if [ "$DUID_ONLY" = 1 ]; then
  exit 0
fi

if [ "$BUILD" = 1 ]; then
  step "Building the app"
  command -v node >/dev/null || { echo "Node.js not found." >&2; exit 1; }
  [ -d node_modules ] || npm ci
  node scripts/build-tizen-web.mjs | tail -1
fi
[ -f build/tizen-web/index.html ] || { echo "No build in build/tizen-web/." >&2; exit 1; }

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
    # A fresh Tizen Studio may not know where its profiles live yet.
    if ! "$TIZEN" cli-config -l 2>/dev/null | grep -q 'profiles.path=.\+'; then
      PROFILES="$(dirname "$STUDIO")/tizen-studio-data/profile/profiles.xml"
      [ -f "$PROFILES" ] && "$TIZEN" cli-config "profiles.path=$PROFILES" >/dev/null
    fi
    echo "Certificate in $KEYS (keep it for updates)."
  fi
fi

step "Signing with profile '$PROFILE'"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
cp -r build/tizen-web "$WORK/app"
"$TIZEN" package -t wgt -s "$PROFILE" -- "$WORK/app" >/dev/null
WGT="$(cd "$WORK/app" && ls ./*.wgt | head -1)"
WGT="${WGT#./}"
mkdir -p build
cp "$WORK/app/$WGT" "build/$WGT"
echo "→ build/$WGT"

step "Installing on the TV"
OUT="$("$TIZEN" install -n "$WGT" -s "$TARGET" -- "$WORK/app" 2>&1 || true)"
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
