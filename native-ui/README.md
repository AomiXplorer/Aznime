# Shared website UI for the Android app

The Android APK bundles the existing React route files, Navbar, Footer, components, Tailwind CSS, public assets, Figtree and Bricolage Grotesque. It does not navigate to the live website to render the application. Website source files remain the canonical UI implementation.

`npm run build:android-ui` generates `android/app/src/main/assets/site`. Run this before Gradle. Generated assets and route manifests are ignored by Git; the release workflow generates them. The build refuses database/authentication implementation modules and scans emitted JavaScript for server-only credential identifiers. No `.env` file is read by the bundle script.

Platform adapters replace Next navigation with local hash navigation, resolve server components before rendering, send public provider functions to a dedicated worker, and route HTTP through Kotlin. The same provider parsers run locally in that worker; they are not all rewritten in Kotlin. Public response caches are disposable and do not store account records. These caches never connect to Redis from the APK.

The main frame's origin is exactly `https://appassets.androidplatform.net`. AndroidX WebKit's origin-scoped message listener additionally verifies `isMainFrame` and the current local document. There is no `addJavascriptInterface` exposed to third-party players. Account RPC operations have a fixed path/method allowlist. Kotlin's existing account client injects the opaque bearer token only for the trusted mobile account origin; it never returns that token to JavaScript. Public sources use a separate OkHttp client with no credentials, cookies or account interceptor. HTTPS, public DNS, redirect validation, bounded metadata and allowed headers apply independently of the original parsers.

The `/native/source` transport requires a per-view capability header. Upstream HTML is returned as `text/plain`, `nosniff` and a sandboxed CSP, so it cannot run scripts at the privileged local origin. Images/media use separate streamed resources; range response headers and HLS URI rewriting are retained. The original player embeds HTML servers inside the app. Main-frame redirects and new windows are blocked. Direct video can also be opened explicitly in the existing device player; the shared WebView is destroyed during that alternative to stop duplicate audio.

Android System WebView/Chrome 111+ is required by the website's Tailwind 4/CSS baseline. An outdated engine displays update guidance instead of trying to render unsupported CSS. Mandatory Google login and Compose onboarding remain outside the web interface. Native notification permissions, push preferences, Telegram linking and inbox remain available from the profile's app-notification action. Firebase delivery still requires configured server credentials; this change does not pretend push delivery is configured.

## Verification harness

`node scripts/build-native-ui.mjs --dev --out /absolute/temporary/site-qa` creates a separate desktop verification bundle. Start `native-ui/dev-server.mjs` with `AZNIME_UI_DIRECTORY` pointing there. It binds only to loopback and fetches actual public upstreams. The account check calls the real unauthenticated backend; it does not provide a test login or account data. This harness is not packaged in the APK. Gradle rejects absent assets and bundles built with `--dev`.

Check types with `node node_modules/typescript/bin/tsc -p native-ui/tsconfig.json`. Check website types separately with `npm run lint`. Public third-party source failures remain real failures; they are not replaced with fabricated data.

Known transport limitation: the repository's film provider defaults to a cleartext HTTP IP address. The app does not relax its HTTPS policy for it; that source needs a valid HTTPS endpoint before film availability can match a working server-side HTTP integration. No certificate validation is bypassed.
