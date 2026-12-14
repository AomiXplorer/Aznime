# Android 1.0.1 redesign and account rollout

Current configuration update: [Google production rollout](android-google-rollout.md). The refreshed owner-provided Firebase file now includes matching Android/Web OAuth clients, and the mobile account backend is live from main. Earlier missing-OAuth/deployment notes below describe the previous file and are superseded by that rollout report.

## Implemented behavior

The native app keeps AzNime's black/red identity, provider-backed catalog and bottom navigation. Home now has a full-width carousel using actual featured/latest anime imagery and titles. Profile opens a device settings screen with NSFW visibility, automatic history recording, reduced motion, Credit, privacy and release links. NSFW filters affect discover/catalog, recommendations, schedule, favorites and displayed history; explicit adult detail/watch routes are also blocked while hidden. Records are retained. These filters depend on labels supplied by providers, rather than guessing undisclosed ratings.

First launch is a non-dismissible disclaimer dialog with OK/Exit, followed by four slides: one official welcome mascot and three generated, character-free scenes. Swipe-linked translation/scale/opacity/rotation and pager transitions respect reduced motion. Login uses the colored Google vector icon. Guest entry is removed from the root UI; legacy local data is retained for sync.

Poster subcomposition/crossfade was replaced by bounded Coil requests and normal AsyncImage. Source parsing is dispatched off the UI thread, screen collectors follow lifecycle, and automatic banners pause during scrolling/when off-screen. The preview build uses R8/resource shrinking and is non-debuggable. These are implemented optimizations, not a measured physical-device FPS guarantee.

## Firebase and Google prerequisites

The supplied public Android configuration matches package `com.aznime.app`, Firebase project `jawcy-75c8b`, sender `1074681829570`, app `1:1074681829570:android:be11637a5b050d0d08435b`. Public values are built into Android resources; no service-account private key was included. Project mismatch is rejected before push registration.

The initial supplied JSON had **zero OAuth clients**. A refreshed file supplied on 2026-12-14 now includes the matching Android signing certificate and Web client. The Web audience is configured on Vercel and verified through the production account API. The general setup procedure is retained here for future signing identities. In Firebase Console, open Authentication > Sign-in method and enable Google with a support email. In Project settings > General > the Android app, register the signing SHA-1/SHA-256 for the actual installed APK, then download updated google-services.json. Use the Web OAuth client (`client_type: 3`) as `MOBILE_GOOGLE_CLIENT_ID` on Vercel; leave the website's existing `GOOGLE_CLIENT_ID` unchanged. The Android OAuth client must match the package and signing certificate in the same Google project. The QA package has a suffix and requires separate registration for real account tests.

Current preview development certificate SHA-1: `9D:95:75:95:25:09:CD:02:50:FF:CC:2C:B6:2B:19:A8:D6:2B:59:22`.
SHA-256: `54:DB:30:74:64:4C:0F:DC:C2:A4:B4:F9:67:BE:BC:1A:BD:64:88:91:39:F0:CD:DE:0E:CB:D8:DB:23:0C:64:49`.

This development certificate differs from earlier test APKs. Android cannot upgrade an app signed by another certificate. Do not uninstall an existing personal installation and lose unsynchronized local data. An owner-controlled stable release keystore is still required before public distribution.

The owner-provided public Firebase project ID and Android options were added (without upsert) to Vercel project `znimevbu` (`prj_dXBmTnhnQ1YUJa1KkFxXzLjtpIuz`), team `team_M3daTBQsylc9Ke1YqVYpZNiC`, for production/preview. Metadata readback confirmed both names/targets. Existing Google credentials were retained. New environment values apply to subsequent deployments; no production redeployment is claimed.

For push, server-only `FIREBASE_PROJECT_ID`, `FIREBASE_SERVICE_ACCOUNT_JSON`, and public `FIREBASE_ANDROID_CONFIG_JSON` must match this project. Install private credentials through trusted deployment secret settings; never send a service-account private key into source or the APK. No FCM broadcast was sent.

## Authorized Cloudflare account rule

The owner explicitly approved skipping Browser Integrity Check/Security Level for the exact account endpoint list. On 2026-12-14 Jakarta, added rule `5a97857bcfe546cebc6713e9de8c0b4b`, ref `aznime_native_account_api`, in custom ruleset `bd038cba470f46eaa6bbe5b4c3271a99` (version 5 -> 6). The version-6 GET readback matched `docs/android-account-access-rule.json` and retained both pre-existing rules.

The action skips only products `bic` and `securityLevel`. It does not skip managed WAF phases, custom rules, rate limiting, DDoS or application authorization. The expression matches aznime.com and only the explicitly listed config/auth/me/history/favorites/notification paths. Public anime paths and job endpoints are excluded.

HTTP verification after the change: `/api/mobile/v1/config` and `/me` returned origin HTML 404 with no `cf-mitigated` header; `/api/mobile/v1/health` remained 403 with `cf-mitigated: challenge`. At that initial check, account code was not deployed. It is now live from main commit fe5347882468844461a8065a3603655c4adcf5e3; see the rollout report for 200/401 production checks. A successful real Google user sign-in still needs device verification.

Rollback: remove only rule `5a97857bcfe546cebc6713e9de8c0b4b` (or disable that rule); keep other existing rules and all stored user data.

## Update delivery

The app checks the official AomiXplorer/Aznime GitHub Releases API on foreground/resume, at most once per process every six hours. It selects a newer stable three-component version (`v1.0.2` / `android-v1.0.2`) containing an APK asset hosted under the exact official GitHub release-download path. Drafts, prereleases, invalid versions and alternate hosts are rejected. The user can open the download or defer; Android installation remains explicit. Failed requests do not block the main UI or retry on every resume.

A source commit alone is not an APK update. The tag workflow `.github/workflows/android-release.yml` builds and publishes on `android-v*` only with owner signing secrets: `AZNIME_KEYSTORE_BASE64`, `AZNIME_KEYSTORE_PASSWORD`, `AZNIME_KEY_ALIAS`, `AZNIME_KEY_PASSWORD`. It cleans the temporary key. No signed release/workflow was published or executed without owner secrets. Old 1.0.0 APKs lack this checker and need a manual upgrade once.

## Validation and limits

- Backend test suite: 162 passed, 0 failed after the optional mobile Google audience change.
- Android JVM: 20 passed, 0 failed; two opt-in live-provider tests skipped in this run. Three added tests cover semantic versions, official stable release assets and explicit NSFW labels. Earlier live-provider results are historical in android-validation.md.
- Final preview, QA, QA AndroidTest, JVM and lint tasks passed after the recommendation/schedule filter and responsive onboarding refinement: Gradle BUILD SUCCESSFUL (4m42s). Lint: 0 errors, 12 warnings (dependency updates, unused resources/KTX style and Credential Manager detector; runtime credential types are explicitly checked). TypeScript check passed.
- Current rendered onboarding/home/settings verification is INCOMPLETE. A fresh API-29 software AVD booted, its QA-only Play Services/Quick Search were disabled, CI public CAs/outbound proxy were configured only on that disposable device, and the QA application installed. The instrumentation APK installation had started when the execution transport disconnected and recovery timed out. Completion of the current UI tests/screenshots cannot be confirmed. Component QA code uses real external responses and no fake user/token; it is not proof of real Google login.
- Real Google sign-in, cross-account sync, FCM/Telegram receipt, update installation, owner-signed release and physical-device scroll timing are not validated.
- Existing Media3 frame/seek/quality/fullscreen assertions were observed in earlier tests, but the complete playback/lifecycle test did not pass. The updated test requires an actual QA account and must not invent a session to bypass mandatory login.

## Remaining rollout

Configure Android/Web OAuth in the owner's Google project and deploy the additive account backend from PR #22; set public Firebase options and any trusted push credentials through Vercel. Run real Google login/ownership/sync and physical-device player/lifecycle tests. Supply a stable owner release signing identity through secret settings, exercise the signed release workflow, and verify the actual installed update. No user/history records or Redis keys were removed by this redesign.

Google setup reference: https://firebase.google.com/docs/auth/android/google-signin (enable Google, register SHA and download refreshed OAuth configuration).

Final preview artifact: package com.aznime.app, version 1.0.1 / code 1000001, min SDK 26 / target SDK 35; 6,468,098 bytes. APK SHA-256 `cb1cef5a67b02148582fcf55da9b58ffbfda1b939ddb60f29e5690436db7ccd8`. apksigner verification passed with the development certificate above.

Minified-build refinement: configure the release type before copying it into preview, so the default and project ProGuard rules are inherited. The earlier preview renamed Gson model fields; that artifact was superseded. Rebuilt preview successfully (2m53s), verified signature and R8 mapping retaining original data model names/fields. Final preview size/hash above refer to the corrected artifact.

Execution handoff: the workspace became offline after transport recovery timed out. Source is preserved on feat/native-android, and the corrected preview APK is saved as AzNime-1.0.1-preview.apk (6,468,098 bytes; SHA-256 above). Resume rendered-device verification when an execution environment is available. Restore normal Google services before any real Google/FCM device test. Do not mark current UI/scroll verification complete from compilation alone.
