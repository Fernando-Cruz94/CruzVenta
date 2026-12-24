# CruzVenta

Offline-first point of sale for small shops, for Windows and Android. Work in progress: version 0.0.1 covers the business setup, the product catalog, cash sales, cash shifts and backups. It is not ready for real shops yet: use it only with made-up data.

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
| `npm run test:desktop` | Walks through the real Windows app: catalog, selling, cash and backups |
| `node scripts/desktop-speed.mjs` | Measures the app with 5,000 products |
| `npm run package:desktop` | Builds the installer in `release/windows` |
| `npm run build:android && bash scripts/android-build.sh` | Builds the APK for the checks |
| `npm run build:android && bash scripts/android-build.sh release` | Builds the signed APK in `release/android` |
| `node scripts/android-check.mjs` | Walks through the catalog and selling on a running emulator |
| `node scripts/android-cash-check.mjs` | Cash, and copies from Windows to Android and back |

The signed APK needs `apps/android/android/keystore.properties` with `storeFile`, `alias` and `password`. The key never goes in the repository.

Third-party licenses: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
