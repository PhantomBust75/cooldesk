# CoolDesk Technician (Android)

Native Kotlin / Jetpack Compose app for field technicians. It talks to the CoolDesk API (`/auth/technician/login`,
`/technician/*`, `/app/version`). The contract is in `docs/technician-app-api.md`; the spec is
`docs/CoolDesk Technician App Requirements.pdf`.

- Package: `com.cooldesk.technician` · minSdk 28 (Android 9) · targetSdk 36
- Offline first: every tap is saved on the phone (Room), shown at once, and sent in order when there is signal.
- Location is tracked only while the technician is on shift (foreground service, with a visible notification).

## Run it on an emulator or phone

You need Android Studio (its bundled JDK is what Gradle uses; the system Java 11 is too old).

```bash
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
export ANDROID_HOME="$HOME/Library/Android/sdk"

cd android
./gradlew :app:assembleDebug
$ANDROID_HOME/platform-tools/adb install -r app/build/outputs/apk/debug/app-debug.apk
```

Or open the `android/` folder in Android Studio and press Run.

A debug build talks to `http://10.0.2.2:3001` — that is your Mac's port 3001 as seen from the emulator, so start the
backend (`cd backend && npm run start:dev`) first. Plain-HTTP traffic is allowed in debug builds only.
On a real phone, set `api.base.url` (below) to your Mac's address or to the deployed API.

Sign in with a technician account. Create one from the web dashboard (Technicians) first; owners and office staff
cannot sign in to this app.

## Tests

```bash
./gradlew :app:testDebugUnitTest
```

Covers the step order / undo rules (`StepRules`) and the date, money and distance formatting.

## Point a build at the real API

Set the API address in `android/local.properties` (git-ignored):

```properties
api.base.url=https://your-api.onrender.com
```

or pass it per build: `./gradlew :app:assembleRelease -PapiBaseUrl=https://your-api.onrender.com`.
A release build with no address set points at `https://api-url-not-set.invalid/` on purpose, so it can never
quietly talk to the wrong server.

## Push notifications (Firebase)

Push is optional at build time: without the files below the app builds and runs, it just never gets a push.

1. Firebase console → project **cooldesk** → add an Android app with package `com.cooldesk.technician`.
2. Save the downloaded `google-services.json` as `android/app/google-services.json` (git-ignored).
3. Firebase console → Project settings → Service accounts → Generate new private key. Keep that file **outside the
   repo** and never commit or paste it.
4. Backend, locally: set `FCM_SERVICE_ACCOUNT_FILE=/path/to/that-file.json` in `backend/.env.local`.
   Backend, on Render: set `FCM_SERVICE_ACCOUNT_JSON` to the whole JSON as one environment variable.
5. Make sure the *Firebase Cloud Messaging API (V1)* is enabled for the project.

The backend sends a push only to the phone of the technician's current session, so a technician who signs in on a
new phone stops getting pushes on the old one.

## Release build and updates

Create a signing key once and keep it safe. **Every release must be signed with the same key** or phones will refuse
to update the app.

```bash
keytool -genkeypair -v -keystore ~/cooldesk-release.jks -alias cooldesk -keyalg RSA -keysize 2048 -validity 10000
```

Then create `android/keystore.properties` (git-ignored):

```properties
storeFile=/Users/you/cooldesk-release.jks
storePassword=...
keyAlias=cooldesk
keyPassword=...
```

Without that file a release build is signed with the debug key, which is fine for trying it but not for handing out.

Raise the version for every release (`versionCode` must go up; `versionName` is what people see in the app):

```bash
./gradlew :app:assembleRelease -PversionCode=2 -PapiBaseUrl=https://your-api.onrender.com
```

The APK is in `app/build/outputs/apk/release/`. Host it somewhere with a direct download link, then tell the server
about it by adding one row to `app_releases`:

```sql
INSERT INTO app_releases (platform, version_code, version_name, min_supported_code, apk_url, notes)
VALUES ('android', 2, '1.0.1', 1, 'https://example.com/cooldesk-1.0.1.apk', 'Fixes and speed-ups');
```

- Phones on an older version see an "Update available" card on the **Me** tab.
- Set `min_supported_code` to the lowest version you still allow. Anyone below it sees a full-screen
  "new version" screen and must update first — use this when a server change breaks old versions.

## Where things are

```
app/src/main/kotlin/com/cooldesk/technician/
  data/        Repository (offline-first), Session (Keystore-encrypted token), StepRules, api/, local/ (Room)
  location/    TrackingService (foreground), BootReceiver
  push/        PushService (FCM), Notifier
  work/        SyncWorker (sends the saved taps/photos/locations)
  update/      Updater (download + install the APK)
  ui/          AppNav, screens/, components/, theme/ (the web palette and Inter font)
  util/        Format, LocationHelper, Photos, Intents
```
