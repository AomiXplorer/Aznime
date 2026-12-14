# Android shared UI verification

This is an owner preview, not a claim that every device/player combination has passed production acceptance.

## Completed checks

- The real website React route/component source, CSS, local portraits and Figtree/Bricolage fonts bundle successfully: 28 routes. Existing website UI files were not redesigned.
- Website production build and both website/native-interface TypeScript checks pass.
- 27 backend/provider/player-quality tests pass. The additional mobile API test verifies history deletion and profile counts use the bearer session owner and ignore a supplied `userId`; unauthenticated deletion returns 401. Notification SQL/RLS tests run against PGlite. Google and Redis substitutes are confined to unit tests, not production code.
- 28 Kotlin unit tests pass, including HTTPS/credential-target restrictions, private network rejection, provider navigation boundaries, existing source extraction and UTF-8 history batch limits without dropped records.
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
5. Configure the four documented owner signing secrets in GitHub Actions before tagging a public Android release. The key backup is private and must not be attached to a GitHub release.
6. The existing film integration defaults to HTTP. The isolated transport keeps HTTPS-only policy, so that provider needs a valid HTTPS address. It is not replaced with invented content or a certificate bypass.

Keep the older preview installed until its history has been safely synced and checked. The new certificate cannot update the old differently signed package in place. No uninstall/data deletion is performed automatically. See `RELEASE-SIGNING.md` for fingerprints and the release workflow variables.

Additional integration fixes preserve the web favorite-delete query contract, batch large history synchronization below the backend request limit, retain pending history locally before network synchronization, and clear account-view caches when the authenticated owner changes. Android account-switch runtime validation remains pending.

The workspace disconnected during final packaging; the refreshed signed artifact is not yet collected. GitHub CI has now passed 28 backend/provider/quality tests, website/native-interface types and local UI bundling, including the bounded authenticated legacy-history sync compatibility test. SDK setup initially failed because the old action requested the removed tools package; both workflows now use setup-android v4 and explicit platform-tools. Android CI compilation/tests and the final refreshed signed APK still require confirmation. No real user data was deleted.
