# Android validation and rollout status

Validated 13 December 2026. This is a development build, not an approved public release. The user subsequently clarified that public anime fetching must execute directly in Kotlin. The current implementation uses `data/sources/` and a separate `AccountApi`; results for the earlier backend-driven APK below are historical until superseded by the direct-source validation section.

| Check | Actual result |
|---|---|
| Backend unit/integration suite | 161 passed, zero failed, using `node --import tsx --test lib/*.test.ts lib/**/*.test.ts` |
| New mobile security/database tests | 12 passed; bearer ownership, nonce replay/concurrent login, verified email, expired sessions, Redis failure, preference validation, SQL enqueue/leases, device ownership changes, Telegram linking and RLS privileges |
| Android JVM contract tests | 5 passed, zero failed |
| Android build | Debug and isolated QA APKs built successfully; instrumented QA test APK compiled |
| Android lint | Zero errors; six warnings (dependency updates, optional KTX style and credential-manager detector warning; credential types are explicitly checked) |
| Website TypeScript and production build | Passed |
| APK signature/manifest | `apksigner verify` passed; package `com.aznime.app`, min SDK 26, target/compile SDK 35 |
| Local real HTTP API | config 200; unauthenticated history/favorites/push preferences 401; malformed detail ID 400 |
| Real provider responses | Home 200 (5 featured, 20 latest, 14 ongoing, 10 completed, 5 popular); Monogatari detail 200 with 14 episodes; permitted episode 200 with iframe fallback |
| Archive provider responses | Archive catalog 200 with nine entries; three detail/episode requests 200, but sampled episodes exposed iframe sources or no available source |
| Direct native video playback | Not proven by those provider samples; do not report native streaming/server switching as device-verified |
| Emulator | Android 10/API 29 x86_64 software emulator installed and launched the APK. Initial system UI ANR and emulator termination required a lighter configuration; the fresh-install QA instrumented test passed (1 test): disclaimer Accept, mascot existence, Skip, guest entry, Account and History navigation. Captured AndroidRuntime log contained no app crash; System UI and Google Play Services timeouts persisted in the software emulator, so physical-device testing remains necessary. Home typography, real provider posters and bottom navigation were visually inspected after waking/unlocking the emulator; a dark-status-bar icon contrast issue was found and corrected |
| Real Google sign-in | Not run: Android OAuth package/signing SHA registration is outstanding |
| Real FCM/Telegram delivery | Not run; user confirmed no Firebase project exists. No live broadcast was sent |
| Live notification migration | Applied successfully to Supabase, version 20261213165757. All six new tables have RLS; anon/authenticated table reads and all three RPC calls are denied, while service_role access is granted. Existing owner/history row counts remained 19/113 |
| Supabase health | Existing `aznime-history` project is ACTIVE_HEALTHY; existing account/library tables retain RLS |
| Production native HTTP access | Cloudflare browser challenge blocks native clients; proposed narrow exception was rejected by automatic approval review and remains unapplied |
| Release signing | No owner-controlled production keystore supplied; no signed release APK is claimed |

The supplied debug APK SHA-256 is `385762a1dce03d1a35195c553b67c7d8248b7313c2ea5c7d973e50a4289c19e8`. Its development certificate SHA-1 is `E4:BB:71:0C:27:9E:7C:1A:BB:4A:D9:FD:5E:B4:4E:9A:7F:A8:49:87`. This development certificate is not the production release identity.

## Security review

- No Supabase/Redis/service-account/Google client-secret/bot-token credentials were added to Android source, mobile config or API error responses. Modified-file secret scan passed. Public Firebase app options are explicitly whitelisted.
- Google validation uses the official server SDK. Tests double the upstream verification result to exercise application decisions; those tests do not substitute for an actual signed-in Google device test.
- Browser sessions and cookies are not accepted as mobile bearer sessions. Session tokens are opaque and hashed in Redis, encrypted in Android Keystore, revoked on logout and checked for expiry. Authentication failures never grant access.
- Persistent operations derive the user ID from the verified server session. Notification SQL denies anon/authenticated roles and privileged RPC calls. Ownership is checked again when devices change accounts and when Android receives a message.
- Media/image relays reuse existing allowlists and range/size limits. Bearer headers are attached only to the exact backend scheme/host/port and mobile path. Iframe-only URLs use an explicit browser action.
- Incoming notification paths are restricted to internal anime/watch routes. Telegram links are random, single-use, short-lived and private-chat only. Admin broadcasts use existing administrator authorization.
- Requests, queues, caches and local history/inbox storage are bounded. Redis failures keep the website's public-read policy while authenticated requests fail closed. Database failures return safe errors.
- Backup exclusions cover files, preferences, databases and device-transfer domains. No security checks, production firewall rules or website authorization rules were disabled.

## Before public rollout

Create/connect the owner's Firebase project and register the actual Android app/OAuth certificate; configure trusted-server FCM credentials and Telegram username; apply the additive SQL migration through an approved workflow; obtain explicit authorization for the narrowly scoped Cloudflare browser-check exception; deploy and test production API access; then verify Google login, direct native playback, notification permission/preferences/receipt, Telegram linking, scheduler retries and lifecycle behavior on a physical device. Register a real release signing identity before distributing a release APK.

No claims of complete production readiness, end-to-end push delivery or universal provider playback are made while these checks remain open. Website production remains on its existing branch; native source is isolated on `feat/native-android`.

## Changed and added files

- `.env.example`
- `.gitignore`
- `android/README.md`
- `android/app/build.gradle.kts`
- `android/app/proguard-rules.pro`
- `android/app/src/androidTest/java/com/aznime/app/OnboardingTest.kt`
- `android/app/src/main/AndroidManifest.xml`
- `android/app/src/main/java/com/aznime/app/AzNimeApplication.kt`
- `android/app/src/main/java/com/aznime/app/MainActivity.kt`
- `android/app/src/main/java/com/aznime/app/data/Api.kt`
- `android/app/src/main/java/com/aznime/app/data/LocalStore.kt`
- `android/app/src/main/java/com/aznime/app/data/Models.kt`
- `android/app/src/main/java/com/aznime/app/data/Repository.kt`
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

## Direct Kotlin source revision

Public browsing, search, filtering, schedule, anime details, episode extraction, posters and video URLs now use Kotlin/OkHttp/Jsoup source adapters. No anime, image or video calls to AzNime remain in Android’s main source. The Retrofit interface now contains account operations only. Google sessions and personal library synchronization retain server authorization.

The first direct-source live JVM test passed with real responses: 18 latest entries, 29 catalog entries, seven schedule days, 12 detail episodes, five search results, a 200 JPEG poster, and a direct 206 MP4 media response. Only v10.hidoristream.online, nimegami.id and the provider’s media host were contacted; requests to aznime.com were explicitly rejected by the test interceptor. A hero-link parsing issue was identified and fixed; the repeat live test returned five featured entries. Source unit tests cover HTTP cancellation, redirect policy, filters/pagination, search escaping, base64 players, episode access checks, React fragments/Flight data, episode-specific BerkasDrive extraction and safe title deduplication.

These are real network/parser checks, not proof of native video decoding or of every upstream server. Fresh emulator playback validation for the direct-source APK is pending. The previous successful onboarding emulator run tested the earlier data adapter.

The new notification schema is now applied on Supabase (20261213165757). Live checks confirmed six RLS-enabled tables, no anon/authenticated table reads or privileged RPC execution, and trusted service-role privileges. Existing owner/history row counts remained 19/113. The older unapplied-migration status above is superseded.
