import { getHome, getEpisode } from "../scraper";
import { database } from "../db/supabase";
import { enqueuePush, pushSettings } from "./notifications";
export async function pollNewReleases() {
  const settings = await pushSettings();
  if (!settings?.enabled || !settings.episodes) return { queued: 0 };
  const items = (await getHome(1)).latestRelease
      .filter((e) => e.kind === "episode" && e.slug)
      .slice(0, 20),
    db = database();
  if (!settings.feed_initialized) {
    if (items.length) {
      const { error } = await db.from("aznime_push_events").upsert(
        items.map((e) => ({
          id: "episode:" + e.slug!,
          category: "episodes",
          title: e.title.slice(0, 120),
          body: "Episode terbaru tersedia.",
          path: "/watch/" + e.slug,
        })),
        { onConflict: "id", ignoreDuplicates: true },
      );
      if (error) throw Error("Release baseline unavailable");
    }
    await pushSettings({ feed_initialized: true });
    return { queued: 0 };
  }
  const { data, error } = items.length
    ? await db
        .from("aznime_push_events")
        .select("id")
        .in(
          "id",
          items.map((e) => "episode:" + e.slug!),
        )
    : { data: [], error: null };
  if (error) throw Error("Release registry unavailable");
  const known = new Set((data || []).map((e) => e.id)),
    fresh = items.filter((e) => !known.has("episode:" + e.slug!));
  let queued = 0;
  for (let n = 0; n < fresh.length; n += 4) {
    const counts = await Promise.all(
      fresh.slice(n, n + 4).map(async (item) => {
        const e = await getEpisode(item.slug!);
        return enqueuePush({
          id: "episode:" + item.slug!,
          category: "episodes",
          animeId: e.series?.slug || undefined,
          title: item.title,
          body: "Episode terbaru sudah tersedia di AzNime.",
          path: "/watch/" + item.slug,
        });
      }),
    );
    queued += counts.reduce((a, b) => a + b, 0);
  }
  return { queued };
}
