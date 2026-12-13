# AzNime Android

Native Kotlin application, package `com.aznime.app`, minimum Android 8 (API 26). Uses Compose, Material 3, ViewModel/StateFlow, Retrofit/OkHttp, Coil, Media3, DataStore, Google Credential Manager and Firebase Messaging. The website remains a separate Next.js application. Public anime discovery and extraction run directly in Kotlin: OkHttp talks to Hidori/Nimegami, Jsoup parses their public pages, Kotlin reads public React Flight data, and Media3 streams provider URLs directly. These flows do not call AzNime’s website, image proxy or video proxy. The trusted backend is reserved for Google session validation and account/history/favorite/notification persistence.

## Build

Install JDK 17 or newer (validated using JDK 21), Android SDK platform 35/build tools 35 and accept the Android SDK licenses. Set `ANDROID_HOME` to the SDK directory. From this directory:

```sh
./gradlew :app:assembleDebug :app:testDebugUnitTest :app:lintDebug
```

The wrapper pins Gradle 8.11.1 and verifies its SHA-256. Output: `app/build/outputs/apk/debug/app-debug.apk`. Debug uses `https://aznime.com/` only for trusted account operations. Guest browsing, search, filters, schedule, detail, posters and episodes 1–3 use direct provider requests and do not depend on that domain’s Cloudflare settings. Account login/synchronization still need a deployed, reachable authorized backend. A successful APK build does not demonstrate production account availability.

`assembleQa` creates a separately identified `com.aznime.app.qa` APK for a real local backend at `http://10.0.2.2:3000/` in the Android emulator. Only that local address permits cleartext. For private account tests, start the website with `APP_URL=http://10.0.2.2:3000 npm start`. Public anime flows do not need a local website server. QA is not an alternative production endpoint or a bypass of the production firewall. Do not distribute QA as the production application.

## Signing

Release uses R8. A release can be signed with an existing owner-controlled keystore by supplying all four environment variables: `AZNIME_KEYSTORE_FILE` (absolute path outside this repository), `AZNIME_KEYSTORE_PASSWORD`, `AZNIME_KEY_ALIAS`, `AZNIME_KEY_PASSWORD`. Run `./gradlew :app:assembleRelease`; verify using `apksigner verify`. Without these values the release artifact is unsigned and must not be distributed as an installable release. Never commit a keystore or password. Do not substitute the debug key for the release identity.

## Google login and push

The server's existing **web** `GOOGLE_CLIENT_ID` is the ID-token audience. Register the Android package and signing certificate SHA-1 in the same Google Cloud project. Register release and development certificates separately. The server verifies Google token signature, issuer, audience, expiry, verified email and a single-use nonce. Existing accounts using a different provider are not silently linked.

For FCM, connect the owner's Firebase project, register this Android package, and set the backend environment variables documented in `../docs/android-backend.md`. The server exposes only the four public Android Firebase options. Runtime initialization supports an APK built before these public options are supplied. Private service-account credentials remain server-side. No Firebase project or credentials are fabricated.

## Behavior

First launch: brand splash → persistent Accept/Decline disclaimer → four mascot slides with Next/Skip → Google sign-in or guest browsing. Original mascot assets were copied from `AomiXplorer/Scraper/public/mascot/aomi-complete.webp` and `aomi-white.webp`.

The app provides home feeds, search with debounce/cancellation, provider-supplied genre/type filters, status/popularity filters, paginated catalog and episodes, detail/synopsis/recommendations, schedule, favorites, local/account history, notification preferences, received-message inbox and Telegram linking. Guest episode limits are enforced by the backend. Image failures display the actual title rather than a fabricated image.

Provider request limits, cancellation, bounded responses, caching and title deduplication live in `data/sources/`. Nimegami search uses its public sitemap instead of crawling restricted search-query routes. Static public React fragments are parsed without executing page JavaScript. BerkasDrive playback pages are resolved in Kotlin with provider referrers; no AzNime video relay is involved. Source denials are reported rather than bypassed.

Media3 handles actual MP4/HLS/DASH URLs. Available direct servers/resolutions are selectable without resetting playback time. Adaptive HLS track selection, speed, actual subtitle tracks, seek controls, fullscreen/landscape, lifecycle pause/release and next/previous episode controls are included. Iframe-only providers open explicitly in a browser; HTML is never passed off as native media. Provider availability remains external.

History is bounded to 100 series, with position in seconds, and syncs using the website's existing conflict rules. Tokens are AES-GCM encrypted using Android Keystore; backups and device transfer exclude app data. User history and inboxes use separate local owner keys. Notification payloads must match the currently signed-in owner.

## Validation

Run backend tests/build from the repository root. Android JVM tests cover Retrofit contracts, pagination, escaped search, history units/ownership, deletion bodies, iframe classification and 401 handling. `OnboardingTest` is an instrumented test for a fresh QA install; build with `assembleQaAndroidTest` and run `connectedQaAndroidTest` on an available emulator/device with the local backend running. It uses actual app screens and does not inject fake API responses. Consult `../docs/android-validation.md` for what actually ran and what remains blocked.

Live provider tests are opt-in: set `AZNIME_RUN_LIVE=1` and run `testDebugUnitTest --tests com.aznime.app.data.sources.NativeLiveTest`. They guard against requests to aznime.com and use real provider responses. CI may supply an outbound `HTTPS_PROXY` and `AZNIME_TEST_TRUSTSTORE`; these test environment settings are never included in the APK.
