# LDA Reper — Lost Device Locator

A real, working web application (installable PWA for Android / Windows / Mac / iOS) to locate, track, and ring your lost devices using GPS coordinates, network/WiFi status, Bluetooth, range limits, a live radar locator, map view, and audible alarm.

## Quick start
```
cd C:\Users\anonymous\LDA-reper
npm.cmd start
```
Open **http://localhost:3000** on your PC and on your phone (use your PC's LAN IP, e.g. `http://192.168.1.10:3000`, and allow firewall access for port 3000).

## How to use it (real workflow)
1. **Register this device** on every device you own (phone, laptop, tablet). Each device gets a secret `deviceKey` stored locally in that browser.
2. Save the generated **Owner key** and enter the same owner key on your other device(s). All devices with the same owner key appear in each other's "Your devices" list.
3. Keep LDA Reper open (or installed as an app) on the device you want to track. It continuously watches GPS and sends heartbeats (every 20s, plus immediately on location change) with location, battery, and network info to the server.
4. From another device, select the lost device:
   - **Live map**: OpenStreetMap with your position, target position, GPS accuracy circle, and range-limit ring.
   - **Radar locator**: directional bearing, distance, signal strength estimate, and sweeping radar. Works **in range** (range limit selectable from 50 m to 5 km, or unlimited map-only mode).
   - **Out of range**: shows exact coordinates, distance, bearing, "NO (x km over)" and a direct link to Google Maps.
   - **Ring device**: sends a real-time command over Server-Sent Events; the target device plays a loud repeating alarm + vibration and shows a full-screen lost banner until dismissed.
   - **Mark as lost / message**: displays a custom recovery message on the target device.
   - **Bluetooth scan**: Web Bluetooth API on Chrome/Edge (Android & desktop) to find nearby Bluetooth devices and read battery level where supported.
   - **Network/WiFi info**: reports online state, connection type, effective type, downlink and RTT.
5. Press **Install app** (or browser menu → "Add to Home screen") to install LDA Reper as a standalone app on Android, iOS, Windows, or Mac.

## What each connectivity method actually does
| Method | How LDA Reper uses it | Requirement |
|---|---|---|
| **GPS / Coordinates** | Primary, accurate out-of-range tracking via OpenStreetMap + coordinates | Location permission, internet |
| **Range limits** | Selectable 50 m – 5 km or unlimited; radar ring, in-range YES/NO, over-range distance | Your GPS + target GPS |
| **Bluetooth** | Nearby device scanner (Web Bluetooth), battery read where exposed, proximity status | Chrome/Edge Android or desktop, user-initiated scan |
| **WiFi / Network** | Connection type, speed, online/offline reporting and heartbeat status | Browser Network Information API |
| **Cellular signal** | Effective connection type (2g/3g/4g) + RTT as connectivity quality indicator | Browser Network Information API |
| **Alarm / Radar** | SSE real-time ring command + Web Audio siren + vibration + lost-mode overlay | Target device online |

### Honest limitations of browser technology
- Browsers cannot silently scan all nearby Bluetooth/WiFi devices in the background (OS privacy rules), and cannot turn GPS on when a tab is fully closed. For reliable real-world recovery, keep LDA Reper installed/running on your devices and grant location permission.
- The alarm plays while the LDA Reper page/app is open (or background-tab permitted) on the target device.
- This server stores devices in `data/devices.json`. Run it on a machine/server reachable by all your devices (LAN, VPS, or cloud with HTTPS for PWA & geolocation outside localhost).

## Packaging as an Android APK
The app is a PWA and can be wrapped into an APK without code changes:
- **Bubblewrap (Trusted Web Activity)**: `npm i -g @bubblewrap/cli` → `bubblewrap init --manifest https://your-domain/manifest.webmanifest` → `bubblewrap build`
- **Capacitor**: `npm i @capacitor/core @capacitor/cli @capacitor/android` → `npx cap init "LDA Reper" com.ldareper.app --web-dir=public` → `npx cap add android` → `npx cap sync android` → open `android/` in Android Studio and build the APK. (Add geolocation, Bluetooth, and foreground-service permissions for full native behavior.)

## API
- `POST /api/devices/register` — create trackable device, returns `deviceKey` + `ownerKey`
- `GET /api/devices?ownerKey=...` — list your devices + last coordinates
- `POST /api/devices/:id/ping` — device heartbeat (location, battery, network, bluetooth); returns pending commands
- `POST /api/devices/:id/command` — owner sends `ring`, `stop`, `lost`, `found`, `message`
- `GET /api/devices/:id/stream` — SSE real-time command stream for the device
- `DELETE /api/devices/:id?ownerKey=...` — remove device
- `GET /api/health` — server status
