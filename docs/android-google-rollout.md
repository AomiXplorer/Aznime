# Google sign-in production rollout — 2026-12-14

The refreshed owner-provided Firebase JSON contains the Web OAuth client supplied in chat and an Android OAuth client for `com.aznime.app`, signing SHA-1 `9D:95:75:95:25:09:CD:02:50:FF:CC:2C:B6:2B:19:A8:D6:2B:59:22`. It matches the already delivered 1.0.1 preview APK. The Firebase app ID and public API key are unchanged, so an APK rebuild is unnecessary for this configuration update. The unrelated second Android app in the JSON was not used.

`MOBILE_GOOGLE_CLIENT_ID` was created on Vercel project `znimevbu` for production/preview. Metadata readback confirmed it; the existing website Google client/secret were retained. Server challenge and public mobile config both prefer this audience. No private Firebase service-account credential was supplied or placed in the APK/Git.

## Deployment

A backend-only worktree based on the current main branch included the mobile API modules/tests, official Google token-verification dependency, notification persistence migration, Telegram integration, privacy disclosure and configuration documentation (18 files). Its production build and TypeScript check passed; the corresponding backend sources passed all 162 tests. Native UI code remains independently reviewed in PR #22.

Main commit: `fe5347882468844461a8065a3603655c4adcf5e3`.
Vercel production deployment: `dpl_7mTbNN8gi9DC1Kn28HQV3p4YjtJt`, READY, with aznime.com among its assigned aliases. Existing Node version was retained. The previously applied notification schema was not replayed, and no existing records or Redis keys were deleted.

## Actual production checks

Requests used https://aznime.com directly with the Android user agent; no alternate hostname or firewall bypass was used.

| Check | Result |
|---|---|
| GET config | 200 JSON, no-store, correct mobile Web audience and Firebase app/project, no Cloudflare challenge |
| POST auth/challenge | 200 JSON, correct audience and nonempty one-time challenge/nonce |
| GET me, history, favorites without session | 401 JSON |
| GET me with a spoofed userId query and no session | 401 JSON |
| POST auth/google with invalid Google token | 401 JSON |
| Replay consumed challenge | 401 JSON |

These verify live configuration, Redis-backed challenge issuance/consumption and negative authorization. They do not prove a successful Google account/device login. No fake user or successful mocked Google token was sent to production.

## Remaining checks

The owner has not installed the preview APK yet, so actual Google account selection/login and personal-library synchronization are unverified. The Android UI/performance QA is tracked separately; public anime requests still run directly in Kotlin rather than through these account endpoints.

Production config reports `pushConfigured: false`: trusted FCM service-account credentials are still absent. Google sign-in does not require that private FCM credential, and GitHub update prompts are independent of FCM. Owner-controlled production signing and the signed APK release workflow remain separate rollout requirements. Older development APK signatures differ; retain unsynchronized local data rather than silently uninstalling an older personal installation.

Resumed device QA: the API-29 AVD booted and its QA app/instrumentation were present. The saved prior onboarding log was empty and screenshot files were absent. A resumed background component probe also produced no completed result. A fresh direct OnboardingTest timed out after 180 seconds; Android logs showed slow ActivityManager operations and an RCS Messaging service timeout. A captured screen showed the Android launcher, not a verified app render. Current visual/scroll assertions remain incomplete; this is not counted as a passing test. Disposable-device Play Services/Quick Search were disabled for UI-only QA and must be restored before Google/FCM testing. No fake signed-in account was used.
