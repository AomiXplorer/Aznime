# Android validation and rollout status

This is a development build on `feat/native-android`, reviewed in PR #22. Website production has not been merged or redeployed by this branch. Public anime data is fetched and extracted directly in Kotlin; account operations retain trusted-server authorization.

## Earlier 1.0.0 validation (historical)

Current 1.0.1 redesign, Firebase configuration and the newly authorized exact-path account firewall rule are tracked in [android-redesign.md](android-redesign.md). The following table records the earlier build and must not be read as current Google-login validation.

### Actual checks

| Check | Result |
|---|---|
| Backend tests | 161 passed, zero failed (`node --import tsx --test lib/*.test.ts lib/**/*.test.ts`) |
| Android JVM tests | 19 passed, zero failed/skipped: five account contracts, 12 source/security/parser tests, two opt-in real-network tests |
| Direct source live checks | 18 latest, five featured, 29 catalog entries, seven schedule days, 12 detail episodes, five search matches; poster HTTP 200 JPEG and media HTTP 206 MP4 |
| Nimegami/BerkasDrive live checks | Overlord resolved from a legacy identifier; 13 episodes, six direct sources and one iframe fallback; BerkasDrive HTTP 206 MP4 |
| Independence from AzNime public API | Live source tests reject every request to `aznime.com`; Android account interface has no public anime/media methods |
| Android build | Debug, isolated QA and QA instrumentation APKs built successfully |
| Android lint | Zero errors, ten warnings: dependency versions, optional KTX style, and Google Credential Manager detector (credential types are explicitly validated) |
| Website lint/TypeScript/production build | Passed after the direct-source privacy disclosure update |
| APK signature | `apksigner verify` passed; `com.aznime.app`, min SDK 26, compile/target SDK 35 |
| Android real-network probe | NativeConnectionTest passed (one test, 103.999 seconds): actual Kotlin episode extraction and HTTP video bytes from BerkasDrive, using the app's repository and media client |
| Current onboarding/navigation | OnboardingTest passed on the current direct-source APK (one test, 41.251 seconds): disclaimer Accept, original Aomi mascot, Skip, guest, Account and History |
| Native player assertions | The final NativePlaybackTest reached both screenshot captures: preceding assertions for actual decoded/rendered frames, seek, a different quality URI with a new rendered frame and preserved position, 1.5× speed and fullscreen orientation passed. The whole test did NOT pass: the lifecycle/background stage and cleanup failed, with ActivityScenario reporting PAUSED instead of the requested state. Background pause/return and full lifecycle validation remain unresolved |
| Visual inspection | Native frame/fullscreen PNGs were produced and pulled, but the workspace transport closed before they could be viewed. Final visual approval is incomplete |
| Execution environment | Workspace became offline after the final playback run; no subsequent lifecycle fix or physical-device test was performed |
| Google sign-in | Not device-tested: Android OAuth package/signing registration and reachable production account API remain outstanding |
| FCM/Telegram delivery | Not tested; no Firebase project is connected and no broadcast was sent |
| Supabase migration | Applied `20261213165757_android_notifications`; all six new tables have RLS, no anon/authenticated SELECT, and service-role table access. All three privileged RPCs deny anon/authenticated execution. At migration verification, existing owner/history counts remained 19/113 |
| Production firewall | Unchanged. The earlier proposed browser-check exception was rejected by automatic approval review. The user requested direct Kotlin sources instead; no exception was authorized or applied |
| Release identity | No owner release keystore supplied; this is a development APK |

## APK identity

SHA-256: `aa9ea8358700b8f13ae7aaa04cfafb47b54e76e77b8a592e194dffce85f46857`.

Development signing certificate SHA-1: `72:52:71:EF:B4:A5:5B:65:00:9E:D1:1D:AA:36:7F:3C:0D:E0:18:AC`.

This rebuilt development certificate differs from the earlier APK. An Android installation signed by another certificate cannot be upgraded in place. Keep that older installation's local data until it can be safely synchronized/exported; do not silently uninstall it. Register the current certificate for development Google OAuth only. A stable owner-controlled release certificate is still required.

## Security review

- No Supabase service-role key, Redis token, Google client secret, FCM private key or Telegram bot token is in Android source/config. Personal-data operations derive ownership from a verified server session.
- Google server verification checks signature, audience, issuer, expiry, verified email and a single-use nonce. Unit-test verification doubles do not replace a real Google device login.
- Opaque mobile sessions are hashed in Redis, encrypted with Android Keystore locally, expire and are revoked on logout. Browser cookies are not mobile bearer sessions.
- Backend authorization is attached only to the exact trusted origin/port and mobile path. Direct provider/media requests do not receive that bearer token. Provider redirects retain source policies; text payloads, concurrency, caches and local storage are bounded. Active media uses a separate client without the metadata request's 60-second total deadline or disk cache; read/connect timeouts and Media3 cancellation remain.
- Source adapters parse public pages without executing provider JavaScript. BerkasDrive routes and episode associations are checked. Iframe-only providers require an explicit external-browser action.
- Notification tables/RPCs deny public access; device account changes and incoming recipient IDs are checked. Telegram linking is random, short-lived, one-use and private-chat only. Broadcasts require existing administrator authorization.
- Backup/transfer exclusions cover private local data. CI's optional outbound proxy/CA setup is confined to test tooling and is not included in production APK networking. No TLS validation, production firewall or backend authentication protection was disabled.

## Emulator conditions and limits

The initial API 29 software emulator showed System UI/Google Play Services ANRs and a failed HTTP CONNECT tunnel. A clean emulator used its own session's CI outbound proxy through an ADB reverse tunnel, with the CI public roots added only to that disposable device's trust store. TLS hostname/chain validation remained enabled; no proxy settings or test roots were bundled in the APK. Public anime tests did not start a local website/backend.

For guest UI tests only, Google Play Services and Google Quick Search were disabled on the disposable QA emulator, and its test lockscreen was disabled after repeated platform ANRs. Restore those device settings before testing Google/FCM. This configuration does not validate Google sign-in, FCM, or an ordinary physical-device installation. Production security settings were unchanged.

An earlier playback attempt passed initial frame/seek checks but timed out during quality switching while the emulator was unstable. The later strengthened test required a new rendered frame for the selected quality and reached fullscreen capture, then failed at lifecycle/background handling. Neither partial run is counted as a passing whole playback test.

Saved series IDs, detail episode IDs and previous/next IDs retain the requested legacy provider alias; the repeated 19-test JVM suite includes these compatibility assertions.

## Remaining rollout work

Register the Android package and stable signing identity in the owner's Google project. Provide a Firebase project/app and trusted-server FCM credentials, configure Telegram username and scheduler credentials, deploy and verify the account backend through an authorized production access policy, and test real sign-in, personal-library synchronization, notification permission/receipt, Telegram linking and queue retries. Public anime browsing does not require a Cloudflare exception; private account connectivity remains unresolved.

Resolve the failing lifecycle/background test, inspect the captured native UI, and verify playback/lifecycle on a physical Android device before public release. Providers and codecs vary, so one successful episode does not guarantee all sources. Retain existing user/history data and the already-applied notification schema during any rollback.

## Changed and added files

- `.env.example`
- `.gitignore`
- `android/README.md`
- `android/app/build.gradle.kts`
- `android/app/proguard-rules.pro`
- `android/app/src/androidTest/java/com/aznime/app/NativeConnectionTest.kt`
- `android/app/src/androidTest/java/com/aznime/app/NativePlaybackTest.kt`
- `android/app/src/androidTest/java/com/aznime/app/OnboardingTest.kt`
- `android/app/src/main/AndroidManifest.xml`
- `android/app/src/main/java/com/aznime/app/AzNimeApplication.kt`
- `android/app/src/main/java/com/aznime/app/MainActivity.kt`
- `android/app/src/main/java/com/aznime/app/data/AccountApi.kt`
- `android/app/src/main/java/com/aznime/app/data/LocalStore.kt`
- `android/app/src/main/java/com/aznime/app/data/Models.kt`
- `android/app/src/main/java/com/aznime/app/data/Repository.kt`
- `android/app/src/main/java/com/aznime/app/data/sources/HidoriSource.kt`
- `android/app/src/main/java/com/aznime/app/data/sources/NativeAnimeRepository.kt`
- `android/app/src/main/java/com/aznime/app/data/sources/NimegamiSource.kt`
- `android/app/src/main/java/com/aznime/app/data/sources/SourceHttp.kt`
- `android/app/src/main/java/com/aznime/app/data/sources/SourceParsing.kt`
- `android/app/src/main/java/com/aznime/app/notifications/AzNimeMessagingService.kt`
- `android/app/src/main/java/com/aznime/app/player/NativePlayer.kt`
- `android/app/src/main/java/com/aznime/app/ui/Components.kt`
- `android/app/src/main/java/com/aznime/app/ui/MainViewModel.kt`
- `android/app/src/main/java/com/aznime/app/ui/Onboarding.kt`
- `android/app/src/main/java/com/aznime/app/ui/Screens.kt`
- `android/app/src/main/java/com/aznime/app/ui/Theme.kt`
- `android/app/src/main/res/drawable-nodpi/aomi_mascot.webp`
- `android/app/src/main/res/drawable-nodpi/aomi_white.webp`
- `android/app/src/main/res/drawable-nodpi/aznime_logo.png`
- `android/app/src/main/res/drawable/ic_notification.xml`
- `android/app/src/main/res/values/styles.xml`
- `android/app/src/main/res/xml/backup_rules.xml`
- `android/app/src/main/res/xml/data_extraction_rules.xml`
- `android/app/src/qa/AndroidManifest.xml`
- `android/app/src/qa/res/xml/qa_network_security.xml`
- `android/app/src/test/java/com/aznime/app/ApiContractTest.kt`
- `android/app/src/test/java/com/aznime/app/data/sources/NativeLiveTest.kt`
- `android/app/src/test/java/com/aznime/app/data/sources/NativeSourceTest.kt`
- `android/build.gradle.kts`
- `android/gradle.properties`
- `android/gradle/wrapper/gradle-wrapper.jar`
- `android/gradle/wrapper/gradle-wrapper.properties`
- `android/gradlew`
- `android/gradlew.bat`
- `android/settings.gradle.kts`
- `app/api/mobile/v1/[...path]/route.ts`
- `app/api/mobile/v1/jobs/route.ts`
- `app/privacy/page.tsx`
- `docs/android-backend.md`
- `docs/android-initial-audit.md`
- `docs/android-native-sources.md`
- `docs/android-validation.md`
- `lib/mobile/auth.test.ts`
- `lib/mobile/auth.ts`
- `lib/mobile/catalog.ts`
- `lib/mobile/mobile.test.ts`
- `lib/mobile/notifications.test.ts`
- `lib/mobile/notifications.ts`
- `lib/mobile/releases.ts`
- `lib/mobile/telegram.ts`
- `lib/telegram.ts`
- `package-lock.json`
- `package.json`
- `supabase/migrations/20261213165757_android_notifications.sql`
