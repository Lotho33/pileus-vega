#!/usr/bin/env bash
# Samsung Tizen web build: bundle, package (.wgt) and optionally install on
# a TV in developer mode.
#
#   scripts/tizen-web.sh                 # build/tizen-web/ + build/Pileus-tizen.wgt
#   scripts/tizen-web.sh --install IP    # …then sdb connect IP, install, launch
#   scripts/tizen-web.sh --debug IP      # …launched under the Web Inspector,
#                                        # forwarded to 127.0.0.1:9222 (scripts/tv-cdp.mjs)
#
# Bundle: node in the fedora-toolbox-44 toolbox (scripts/build-tizen-web.mjs).
# Package/install: Tizen Studio in the `tizen-dev` distrobox. Signing profile
# TIZEN_PROFILE (default pileus, the one scripts/samsung-install.sh makes: a
# plain Tizen developer certificate —
# 2018 Samsung TVs refuse today's Samsung-issued ones with error 118012 but
# take this one in developer mode; the store would need the Samsung one).
set -euo pipefail
cd "$(dirname "$0")/.."

IP=""
DEBUG=0
case "${1:-}" in
  --install) IP="${2:?--install needs the TV IP}" ;;
  --debug) IP="${2:?--debug needs the TV IP}"; DEBUG=1 ;;
esac
PROFILE="${TIZEN_PROFILE:-pileus}"

toolbox run -c fedora-toolbox-44 bash -lc "cd '$PWD' && node scripts/build-tizen-web.mjs ${BUILD_FLAGS:-}" | tail -3

distrobox enter tizen-dev -- bash -lc "
set -e
T=~/tizen-studio/tools/ide/bin/tizen; S=~/tizen-studio/tools/sdb
W=/tmp/pileus-tizen-web; rm -rf \$W; cp -r '$PWD/build/tizen-web' \$W
\$T package -t wgt -s '$PROFILE' -- \$W >/dev/null
mv \$W/*.wgt '$PWD/build/Pileus-tizen.wgt'
echo '→ build/Pileus-tizen.wgt'
if [ -n '$IP' ]; then
  \$S connect '$IP:26101' >/dev/null
  \$T install -n Pileus-tizen.wgt -s '$IP:26101' -- '$PWD/build' | grep -E 'completed|failed'
  if [ $DEBUG = 1 ]; then
    PORT=\$(\$S -s '$IP:26101' shell 0 debug PileusWeb1.pileus | grep -o 'port: [0-9]*' | grep -o '[0-9]*')
    \$S -s '$IP:26101' forward --remove tcp:9222 >/dev/null 2>&1 || true
    \$S -s '$IP:26101' forward tcp:9222 tcp:\$PORT >/dev/null
    echo \"inspector: 127.0.0.1:9222 (TV port \$PORT)\"
  else
    \$S -s '$IP:26101' shell 0 execute PileusWeb1.pileus | tail -1
  fi
fi
"
