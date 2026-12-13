# Direct Kotlin anime sources

The user clarified that anime fetching and extraction must execute on Android. The app now implements this flow directly; it does not depend on AzNime's website for public anime data, posters or video relaying.

| Feature | Kotlin implementation | Upstream |
|---|---|---|
| Home and catalog | `NativeAnimeRepository`, `HidoriSource`, `NimegamiSource` | Public source home/catalog pages |
| Search | Native source adapters | Hidori public search; Nimegami public sitemap and matching detail pages |
| Filters and schedule | `HidoriSource` | Provider filter options and schedule |
| Detail and episodes | Native source adapters | Public metadata/episode pages; 50 episodes per app page |
| Nimegami data | `NimegamiSource` | Public server-rendered fragments and React Flight records, parsed without executing JavaScript |
| BerkasDrive | `NimegamiSource` | Episode-specific public playback route → validated provider media URL |
| Poster loading | Coil + shared OkHttp | Actual provider/CDN image URLs |
| Playback | Media3 | Direct MP4/HLS/DASH URLs with provider referrers; iframe-only sources remain explicit browser fallbacks |
| Personal data | `AccountApi` | Authorized account/session/history/favorite/notification backend |

`AccountApi` deliberately has no home/catalog/search/detail/episode/media methods. The ViewModel calls `repo.anime` for public anime workflows. The older server-side public JSON endpoints remain compatible for development clients, but the current app does not call them. Public discovery and guest episodes 1–3 therefore work independently of AzNime's Cloudflare browser checks.

Account operations still require server authorization. Google token validation, Redis sessions and Supabase credentials stay on the trusted server. A native client must never receive a service-role key or Redis token. Episodes beyond the existing guest limit validate the session before returning sources; moving extraction to Kotlin does not remove that policy.

Source requests are cancellable, concurrency-limited and capped at 10 MiB per text response. Redirects retain provider policies. Nimegami's restricted query routes are not crawled; public sitemap lookup is used instead. BerkasDrive media hosts/routes are validated and episode links are never mixed between episodes. The app prefers direct media when available, and it reports unavailable sources rather than creating placeholder servers.

Title normalization preserves season/part/year distinctions, handles release labels and Roman/ordinal seasons, and deduplicates overlapping provider cards. Legacy favorite/history identifiers are preserved when resolving a canonical provider page so existing saved records keep their identifiers and resume points.

The real-network JVM test rejects any request to `aznime.com`. It successfully loaded source data, a JPEG poster and a partial MP4 response. Provider availability can change; these checks do not guarantee every source or codec will always work. `NativePlaybackTest` is the separate Android integration test for actual Media3 frame rendering, seeking, speed, fullscreen and background pause, using a current real episode ID supplied at execution time.

CI's optional outbound HTTP proxy and truststore are test-environment transport settings. They are not included in app source configuration and do not move parsing or extraction back to the AzNime website.
