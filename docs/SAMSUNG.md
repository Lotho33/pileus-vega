# Pileus on Samsung TVs

The same app as on Vega OS, built as a Tizen web app, for **Samsung smart TVs
from 2018 on (Tizen 4.0+)**. It is not on the Samsung TV store: you install it
yourself from a computer on the same network, with the TV in developer mode.
You need a [Mycelium](https://github.com/Lotho33/mycelium) server, as on every
other platform.

> Tested on a 2018 TV (Tizen 4.0). Newer models run a newer browser and
> should work the same; reports are welcome.

## 1. What you need

- A computer on the TV's network with **Node.js 20+** (on the PATH, or in
  the default `toolbox` on Fedora Atomic) and
  **[Tizen Studio](https://developer.tizen.org/development/tizen-studio/download)**
  (the CLI is enough: `tizen` and `sdb` from `tizen-studio/tools`), with the
  *TV Extensions* and *Samsung Certificate Extension* from its Package Manager.
- The computer's IP address on that network.
- Linux or macOS for the install script (on Windows, use WSL or the steps
  under *By hand*).

## 2. Turn on developer mode on the TV

1. Open **Apps** on the TV.
2. Type **1 2 3 4 5** on the remote (on the on-screen keypad if the remote has
   no number keys).
3. Switch **Developer mode** on, enter the computer's IP, confirm.
4. Turn the TV off and on again (hold the power button until it restarts).

## 3. Install with the script

From this repository's folder:

```sh
scripts/samsung-install.sh <TV-IP>
```

It connects to the TV and prints its DUID, builds the app, makes your
signing certificate on the first run (a Tizen certificate, kept in
`~/.pileus-tizen/`), signs, installs and opens Pileus. Run the same command
again to update: keep `~/.pileus-tizen/`, because updates must be signed with
the same certificate.

If something is off (wrong IP, developer mode off or set to another
computer's IP, a stale `sdb`), the script says which and what to do.

If the TV refuses the signature, the script says what to do. Usually:

- **Pileus already installed with another certificate**: the script offers
  to uninstall it first (the app then needs pairing with the server again).
- **The TV wants a Samsung certificate**: 2018 TVs take the Tizen
  certificate (and refuse Samsung-issued ones with error `118012`); newer
  ones may ask for a Samsung certificate. Samsung doesn't offer a command
  line for it. In Tizen Studio open *Tools → Certificate Manager*, make a
  new **Samsung** certificate of type **TV** (free Samsung account) and add
  the DUID the script printed (`scripts/samsung-install.sh <TV-IP> --duid`).
  Then: `scripts/samsung-install.sh <TV-IP> --profile <its name>`.

## By hand

```sh
npm ci
node scripts/build-tizen-web.mjs                 # → build/tizen-web/
tizen package -t wgt -s <your-profile> -- build/tizen-web
sdb connect <TV-IP>:26101
tizen install -n <the .wgt file> -s <TV-IP>:26101 -- build/tizen-web
tizen run -p PileusWeb1.pileus -s <TV-IP>:26101
```

## Remote

D-pad and OK move and select; hold OK on a card for its menu; Back goes back.
In the player: ▶/❚❚ play and pause, ←/→ seek.
