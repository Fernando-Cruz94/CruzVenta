# CruzVenta

Offline-first point of sale for small shops, for Windows and Android. Work in progress: version 0.0.1 covers the business setup and the product catalog. It cannot sell yet.

- **Offline:** all data stays on the device. Nothing is sent anywhere.
- **Two currencies**, with exact integer money math.
- **Touch and mouse**, light and dark themes, Spanish and English.

## Structure

| Folder | Contents |
| --- | --- |
| `packages/core` | Money, currencies and validation rules |
| `packages/db` | SQLite schema, migrations and storage |
| `packages/ui` | React interface shared by both apps |
| `apps/desktop` | Windows app (Electron) |
| `apps/android` | Android app (Capacitor) |
| `docs/manual` | User manual, in Spanish |

## Development

Requires Node 24. Android also needs Android Studio.

| Command | What it does |
| --- | --- |
| `npm ci` | Installs the dependencies |
| `npm test` | Runs the automated tests |
| `npm run typecheck` | Checks the types |
| `npm run start:desktop` | Opens the Windows app |
| `npm run test:desktop` | Walks through the real Windows app |
| `node scripts/desktop-speed.mjs` | Measures the app with 5,000 products |
| `npm run package:desktop` | Builds `release/windows` |
| `npm run build:android && bash scripts/android-build.sh` | Builds the test APK in `release/android` |
| `node scripts/android-check.mjs` | Walks through the app on a running emulator |

Planning documents (in Spanish): [Vision.md](Vision.md) and [Plan.md](Plan.md). Third-party licenses: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
