# Android shared UI verification

This is an owner preview, not a claim that every device/player combination has passed production acceptance.

## Completed checks

- The real website React route/component source, CSS, local portraits and Figtree/Bricolage fonts bundle successfully: 28 routes. Existing website UI files were not redesigned.
- Website production build and both website/native-interface TypeScript checks pass.
- 28 backend/provider/player-quality tests pass. The additional mobile API test verifies history deletion and profile counts use the bearer session owner and ignore a supplied `userId`; unauthenticated deletion returns 401. Notification SQL/RLS tests run against PGlite. Google and Redis substitutes are confined to unit tests, not production code.
- 26 Kotlin tests pass (two opt-in live provider tests skipped), including HTTPS/credential-target restrictions, private network rejection, provider navigation boundaries, existing source extraction and UTF-8 history batch limits without dropped records.
- Release, QA APK and instrumentation APK compilation succeed. Android lint reports no errors; non-blocking warnings remain in its report. A compiled instrumentation APK is not a passed instrumentation run.
- The release APK signature is verified against the owner's permanent certificate. Its embedded manifest has `development:false`; a bundle scan rejects server credential identifiers. Neither the private signing key nor passwords enter the repository or APK.
- Chromium rendering inspected at 390×844 and 1366×900. Credit profiles/images, original fonts, section navigation and Settings render correctly, with no page errors or horizontal overflow. A separate interactive check confirms reduced-motion changes apply immediately and the hamburger menu does not cause horizontal overflow at 390px. The homepage renders real upstream banners/catalogue data. These are desktop-browser viewport checks of the local bundle, not Android device screenshots.
- Yasei no Last Boss ga Arawareta! episode 1 resolves from the real source. Vastads and Abyss HTML endpoints return HTTP 200 with the matching episode title. The watch UI embeds the player in-app instead of presenting an external-browser instruction. HTTP 200 and a loaded watch page do not establish video playback.
- Backend commit `6566fcbb7ba5b8cca0de446e7e025050a3db9194` deployed to the production AzNime domain. Live config returns 200/no-store; unauthenticated profile, history, favorites and history deletion return 401/no-store. No real user history was deleted to perform this test.

## Remaining acceptance / setup

1. Register the new release SHA-1 in Firebase project `jawcy-75c8b`, package `com.aznime.app`, and verify Google sign-in on this certificate. The owner confirmed login only on the earlier preview. Firebase account access is not connected in this environment; its dashboard currently opens a sign-in screen.
2. Run signed-in Android WebView navigation, persistence, scroll/fling, lifecycle/fullscreen and real video playback checks. Earlier software-emulator UI attempts did not produce a successful app runtime test, so none is claimed. Browser embed attempts in the verification environment did not establish playback. Do not bypass TLS errors or provider verification to mark this passed.
3. Verify BerkasDrive quality switching, Vastads and Abyss on the actual device/network, including resume, seek and background pause. Unit-tested extraction/quality logic is not an end-to-end media test.
4. Supply authorized Firebase server configuration before claiming push delivery. Live config still reports `pushConfigured:false`. GitHub release update checking is separate from FCM.
5. Configure the four documented owner signing secrets in GitHub Actions before using the standard automated stable release workflow. The key backup is private and must not be attached to a GitHub release.
6. The existing film integration defaults to HTTP. The isolated transport keeps HTTPS-only policy, so that provider needs a valid HTTPS address. It is not replaced with invented content or a certificate bypass.

Keep the older preview installed until its history has been safely synced and checked. The new certificate cannot update the old differently signed package in place. No uninstall/data deletion is performed automatically. See `RELEASE-SIGNING.md` for fingerprints and the release workflow variables.

Additional integration fixes preserve the web favorite-delete query contract, batch large history synchronization below the backend request limit, retain pending history locally before network synchronization, and clear account-view caches when the authenticated owner changes. Android account-switch runtime validation remains pending.

## Android 1.0.2 preview

[GitHub CI](https://github.com/AomiXplorer/Aznime/actions/runs/49286383888) passed for 4c1c8a40. The signed local release build used the same Git tree (adde6926b4a61312d7638a30567a5b98cd9cd247). apksigner verified the permanent certificate. Package com.aznime.app, version code 1000002, 28 production routes. APK SHA-256: 0773e0099cd023658dff8adacb19037479ffb532bcb1d3f38dc086e43d8e3d08.

The production backend at ca3aed38 allows larger authenticated legacy sync requests on the history sync endpoint only. Verify history before replacing a legacy installation. The preview is excluded from stable update prompts. Device testing and Firebase steps above still apply.

## Android 1.0.3

- Owner broadcast commands in a private Telegram admin conversation: /appnotify, /appnotify enabled on, /appnotify announcements on, /appnotify announce <message>, /appnotify update <message>. The last command sends a message. Only a newer stable GitHub release with a valid APK triggers a mandatory update in this client. Prereleases and drafts are ignored.
- APK users opt in under profile notification settings. When FCM credentials are absent, Android checks for the 20 latest owner announcements/updates from the previous 24 hours when enabling notifications, starting the app, opening the inbox and via a 30-minute periodic job (timing depends on Android). Reopen the app after reboot. The web UI does not receive or display these broadcasts. No live user broadcast was sent in testing.
- Backend test suite: 166 passed. Production inbox without credentials returned 401. The public config endpoint returned 200 with pushConfigured false.
- Mobile Chromium 390px: four real Webtoon features, decoded first poster, loaded home and Yasei episode 1 with player navigation, settings and credits. No horizontal overflow on these routes. The developer harness uses unauthenticated state.
- Yasei episode 1: sequential BerkasDrive range reads at offsets 0, 4194304 and 8388608 returned matching 206 responses of 4194304 bytes each on 360p and 720p. Device playback, rotation, animation frame rate, update installation, and notification delivery still need Android verification.

## Android 1.0.4

- Logout clears session, disclaimers, onboarding completion and explicit content visibility in one DataStore edit. The unit test confirms owner-scoped history survives. A new account must opt in again.
- Android Chromium harness at 390px found four featured links in each requested catalogue, each pointing into the corresponding section, with the age gate mounted and no horizontal overflow. Remote cover requests can still be denied by the source. The fallback only permits images from known provider hosts and follows no redirects from the mobile relay.
- In the private Telegram admin chat use /appmaintenance, /appmaintenance on <message> or /appmaintenance off. The Android app reads the maintenance flag on resume, every two minutes while open, and every 30 seconds while blocked. This is a client maintenance screen for 1.0.4 onward. It does not disable older apps or the website.
- Use /appnotify announce <message> for an opt-in APK announcement. Instant delivery needs a configured Firebase server credential. No live user announcement or maintenance activation was performed.
- The production webhook authenticated a signed empty update (200) and rejected an incorrect secret (401). Telegram's pending update count fell from three to zero. Confirmation of the owner receiving the new menu in Telegram is still pending.
