# Native Android backend

The current Android app fetches public anime directly from Hidori/Nimegami through Kotlin source adapters and streams provider media directly with Media3. It does not call the website for anime discovery, parsing, posters or video relaying. `AccountApi` exposes only trusted account/session/library/notification operations.

The additive `/api/mobile/v1/` public anime endpoints remain compatible for earlier development clients, but are not called by the current Android app. They reuse the website's providers, deduplication and allowlisted relays. Existing browser API contracts and account persistence flags are preserved. Production history remains in Supabase; account profiles/favorites retain their existing configured provider. This work does not silently migrate those records.

| Method | Endpoint after `/api/mobile/v1/` | Contract |
|---|---|---|
| GET | config | API version, public Google client ID, public Firebase options, readiness |
| GET | home | featured/latest/ongoing/completed/popular arrays |
| GET | catalog, search, filters | query parameters from existing APIs; `{items,nextPage}` for pages |
| GET | schedule | `{days:[{day,items}]}` |
| GET | anime/:id | detail, 50 episodes per page, nextPage and recommendations |
| GET | episode/:id | permitted episode, direct/iframe servers and navigation |
| GET | image, media | existing allowlists, rate limits and range handling |
| POST | auth/challenge | one-time Redis nonce, challenge ID, Google audience |
| POST | auth/google | verified ID token → opaque mobile session and public user |
| POST | auth/logout | revoke presented mobile session |
| GET | me | public owner from verified bearer session |
| GET/POST | history | authenticated list/upsert; positions in seconds |
| POST | history/sync | bounded 100-item conflict-aware merge |
| GET/POST/DELETE | favorites | authenticated existing favorite operations |
| GET/POST | notifications/preferences | owner-only whitelisted preferences |
| POST/DELETE | notifications/device | register/remove authenticated installation |
| POST | notifications/telegram-link | one-time private-chat link, expires in 300 seconds |
| GET | jobs | trusted scheduler only, `Authorization: Bearer CRON_SECRET` |

Writes accept at most 32 KiB JSON. Every user operation derives identity from the bearer token, never a requested user ID. Errors have a safe `{error}` body. Mobile sessions use Redis `mobile:session:<peppered-hash>` (30 days); challenges use `mobile:oauth:<hash>` (5 minutes, atomic GETDEL); Telegram codes use `mobile:telegram-link:<hash>` (5 minutes, atomic GETDEL). Google login and public endpoints retain rate limiting. Authentication fails closed when Redis is unavailable; public data uses the existing graceful failure policy.

## PostgreSQL

`supabase/migrations/20261213165757_android_notifications.sql` was applied successfully to the active `aznime-history` project and verified against live privileges/RLS. Its filename matches the server migration history. Do not replay this creation script on that existing project. Historical hybrid migration timestamps predate the current server history; reconcile those separately before using a blanket CLI database push. It adds six tables: preferences, devices, Telegram links, global settings, events and deliveries. All have RLS; anon/authenticated/public privileges are revoked. Only trusted service-role backend operations can use the tables or RPCs. Existing user IDs are anchored in the library owner table, compatible with the current history-only migration.

Enqueue is idempotent by event ID. Delivery claims use `FOR UPDATE SKIP LOCKED`, 2-minute leases, at most five attempts and a one-day delivery lifetime. User/category/followed-anime/global preferences are checked at enqueue and again at claim. A delivery remains bound to the original owner even if a device changes accounts. The Android recipient independently checks owner and preferences. This is at-least-once delivery: a crash after FCM accepts a message can retry, so the app deduplicates event IDs. FCM delivery is not guaranteed by Google and force-stopped apps may not receive messages until reopened.

The first scheduled release poll records the real current feed without notifying about old episodes. Later polls enqueue newly observed releases. Queue batches are bounded to 20 and send five concurrent requests. Unregistered tokens are deactivated; transient errors retry after five minutes. Operators should monitor failed/stalled deliveries and periodically archive/delete expired event records according to their retention policy; no destructive retention job is enabled automatically.

## Server environment

Keep existing Supabase, Redis, `AUTH_SECRET`, Google and Telegram credentials. Add through Vercel's environment settings, never source or APK:

| Variable | Purpose |
|---|---|
| FIREBASE_PROJECT_ID | Owner's actual FCM project |
| FIREBASE_SERVICE_ACCOUNT_JSON | Private service account allowed to send FCM; backend only |
| FIREBASE_ANDROID_CONFIG_JSON | Public `{apiKey,appId,projectId,senderId}` for registered Android app |
| TELEGRAM_BOT_USERNAME | Existing bot username without `@`, for the link URL |
| CRON_SECRET | Random secret for the trusted scheduler |

`MOBILE_GOOGLE_CLIENT_ID` (falling back to `GOOGLE_CLIENT_ID`) must be the web audience associated with the registered Android OAuth client. Keep the website client unchanged when Android uses a separate Firebase project. `GOOGLE_CLIENT_SECRET`, Supabase service role, Redis token, FCM private key and bot token never appear in mobile config. An anon Supabase key is unnecessary because Android uses the authorized backend, not direct table access.

Schedule authenticated calls to `/api/mobile/v1/jobs`. No paid plan or automatic external scheduler was provisioned. Choose an interval supported by the owner's Vercel plan or trusted scheduler; do not put the cron secret in the URL. Vercel cron limitations must be checked before configuration. No broadcast tests were sent to real users.

## Telegram

The app creates a 5-minute code, bound server-side to the signed-in account. Only the Telegram sender in their private chat may consume it. `/notifikasi enabled|episodes|following|announcements|updates on|off` updates that linked user's preferences. `/appnotify` settings and announcement commands are restricted to existing Telegram admins. Existing website bot operations remain intact.

## Rollout and rollback

1. Preserve existing environment values; verify the already-applied notification migration and its RLS/privileges.
2. Register Android OAuth signing SHA/package and the real Firebase app; configure required variables.
3. Deploy reviewed source, then verify health/auth/ownership and direct provider playback.
4. Public anime no longer depends on AzNime’s Cloudflare configuration. The proposed broad mobile-path browser-check exception was not applied; the user requested direct Kotlin data sources instead. Private account endpoints still require a reachable authorized backend. Any production firewall change requires separate explicit approval. Do not weaken WAF, DDoS or authentication to configure account access.
5. Test Google sign-in, real FCM receipt/permission preferences, private Telegram linking, scheduler retries, player seeking/server changes and device lifecycle on a physical device before public release.

Rollback: revert the additive application commits and disable the external scheduler. Keep new tables while investigating; do not delete existing account/history data or rotate unrelated production credentials. Disable app notifications through trusted global settings if needed. No production Cloudflare rule was created.
