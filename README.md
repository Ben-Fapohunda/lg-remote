# LG Remote

An Android remote for LG webOS smart TVs, built from scratch by reverse-engineering the TV's local
WebSocket API. React + TypeScript UI, wrapped as an APK with Capacitor, plus one small native plugin.

**Features:** d-pad and all standard keys, trackpad (move / tap-to-click / two-finger scroll), live keyboard
(typing and backspace mirrored to the TV), installed-app launcher, volume/channel with hold-to-repeat,
power off, power on via Wake-on-LAN, auto-reconnect.

## How it works

```
 phone (WebView, React)                         LG TV (webOS)
 ┌───────────────────────┐   ws://tv:3000       ┌─────────────────────┐
 │ src/tv/webos.ts       │ ───── SSAP JSON ───▶ │ main control socket │
 │  register + client-key│                      └─────────────────────┘
 │  request/response     │   ws://tv:3000/...   ┌─────────────────────┐
 │  pointer socket       │ ── "type:move\n…" ─▶ │ pointer input socket│
 └──────────┬────────────┘                      └─────────────────────┘
            │ Capacitor bridge
 ┌──────────▼────────────┐   UDP :9 broadcast   ┌─────────────────────┐
 │ WolPlugin.java        │ ── magic packet ───▶ │ TV (standby, NIC on)│
 └───────────────────────┘                      └─────────────────────┘
```

1. **Pairing.** The app opens `ws://<tv>:3000` and sends a `register` message carrying a permissions
   manifest. The TV shows an *Allow* prompt and replies with a `client-key`; the app stores it and reuses it,
   so the prompt appears once.
2. **Commands.** Everything else is `{type:"request", uri:"ssap://…", payload}` with an id-matched response
   (`system/turnOff`, `system.launcher/launch`, `com.webos.service.ime/insertText`, …).
3. **Trackpad and buttons.** `getPointerInputSocket` returns the URL of a second socket that takes plain
   text frames such as `type:move\ndx:4\ndy:-2\ndown:0\n\n`. Touch deltas are batched at ~60 Hz.
4. **Keyboard.** The text box mirrors what you type; each change is diffed against the previous value and
   sent as `deleteCharacters(n)` + `insertText(new chars)`.
5. **Power on.** A standby TV has no WebSocket, so the app sends a Wake-on-LAN magic packet from native code
   (a WebView cannot send UDP).

Design decisions worth knowing:

- The TV also offers a TLS port (3001) with a self-signed certificate and an old TLS stack, which a WebView will
  not trust. The app uses plain `ws://:3000` and serves itself from `http://localhost`
  (`androidScheme: "http"`) so the WebView allows non-TLS sockets. Traffic stays on your local network.
- Some firmware returns a `wss://…:3001` pointer-socket URL; the client rewrites it to `ws://…:3000`.

## Project layout

```
src/tv/webos.ts      protocol client (no React, fully unit-tested)
src/tv/useTv.ts      React hook: connection lifecycle, retry, reconnect on resume
src/tabs/*.tsx       Remote, Pad (trackpad), Keys, Apps
src/Settings.tsx     IP / MAC / trackpad speed, forget pairing
tests/webos.test.ts  protocol tests against a fake TV
android/…/WolPlugin.java   Wake-on-LAN
.github/workflows/android.yml   cloud APK build
```

## Build the APK (no Android Studio needed)

1. Create a free GitHub account and a new **empty** repository.
2. Upload this project to it (see "Uploading" below).
3. Open the repo's **Actions** tab. The *Build Android APK* workflow starts on its own after the upload
   (or press **Run workflow**). It takes about 5–8 minutes the first time.
4. Open the finished run and download the **lg-remote-apk** artifact (a zip containing `app-debug.apk`).
5. Copy `app-debug.apk` to your phone and open it. Android will ask you to allow installing from that source.

### Uploading

Easiest is Git from a terminal in the project folder:

```
git init
git add .
git commit -m "LG Remote"
git branch -M main
git remote add origin https://github.com/<your-username>/<repo>.git
git push -u origin main
```

(Or drag the files into the repo page with **Add file › Upload files**. Do not upload `node_modules`.)

## Build locally instead

Needs Node 22+, JDK 21 and the Android SDK (Android Studio installs the last two).

```
npm ci
npm test
npm run build
npx cap sync android
cd android && ./gradlew assembleDebug
# APK: android/app/build/outputs/apk/debug/app-debug.apk
```

## Using it

Open the app, enter the TV's IP (TV: Settings › Network) and, for "Power on", its MAC address
(Settings › General › About This TV). Enable **LG Connect Apps** on the TV. Accept the pairing prompt once.
Tip: give the TV a fixed IP (DHCP reservation in your router) so the saved address never changes.

## Development

`npm run dev` serves the UI in a browser for layout work (Wake-on-LAN only works in the installed app).
`npm test` runs the protocol tests.
