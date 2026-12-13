import {
  getDetail,
  getEpisode,
  getHome,
  getOngoing,
  getSchedule,
} from "../scraper";
import type {
  AnimeCardItem,
  EpisodeSummary,
  EpisodeNavLink,
  MirrorServer,
} from "../scraper/types";
import {
  getMalzDetail,
  getMalzStream,
  malzAnimeIdFromSlug,
  malzAnimeSlug,
  malzEpisodeIdFromSlug,
  malzServersToMirrors,
  proxiedVideoMirrors,
  malzToCard,
  malzToEpisodeSummary,
  malzSinonimList,
  malzStatusLabel,
} from "../malz";
import {
  getHidoriTitleIndex,
  getMalzArchivePool,
  mergeAnimeCards,
} from "../sources";
import { withoutAdult } from "../adult";
import { absoluteUrl, SITE_URL } from "../site";
import { episodeNumberFromTitle } from "../episode-format";
import { isEpisodeLocked } from "../auth/episode-policy";
import { MobileError } from "./auth";
export function validMobileSlug(raw: string) {
  if (!/^[a-z0-9][a-z0-9._-]{0,299}$/i.test(raw))
    throw new MobileError(400, "ID anime tidak valid.");
  return raw;
}
function image(raw: string | null | undefined) {
  if (!raw) return null;
  const u = new URL(raw, SITE_URL);
  if (u.origin === SITE_URL && u.pathname === "/api/img")
    u.pathname = "/api/mobile/v1/image";
  else if (
    [
      "v10.hidoristream.online",
      "hidoristream.online",
      "nimegami.id",
      "s4.anilist.co",
    ].includes(u.hostname)
  )
    return absoluteUrl(
      "/api/mobile/v1/image?u=" + encodeURIComponent(u.href) + "&w=400",
    );
  return u.href;
}
export function mobileCard(
  c: Pick<AnimeCardItem, "slug" | "title" | "poster"> & Partial<AnimeCardItem>,
) {
  return {
    id: c.slug,
    title: c.title,
    poster: image(c.poster),
    type: c.type || null,
    status: c.status || null,
    episode: c.episode || null,
    kind: c.kind || "anime",
  };
}
const ep = (e: EpisodeSummary | EpisodeNavLink) => ({
  id: e.slug,
  title: e.title,
  number: e.number || episodeNumberFromTitle(e.title) || null,
});
export async function mobileHome() {
  const [h, o, a, i] = await Promise.allSettled([
    getHome(1),
    getOngoing(1),
    getMalzArchivePool(),
    getHidoriTitleIndex(),
  ]);
  if (h.status === "rejected" && a.status === "rejected")
    throw new MobileError(502, "Beranda sedang tidak tersedia.");
  const home = h.status === "fulfilled" ? h.value : null,
    archive = a.status === "fulfilled" ? a.value : [],
    keys = i.status === "fulfilled" ? i.value : new Set<string>();
  return {
    featured: withoutAdult(home?.featured || [])
      .slice(0, 5)
      .map((f) => ({
        id: f.slug,
        title: f.title,
        poster: image(f.poster),
        type: f.type,
        status: f.status,
        episode: null,
        kind: "anime",
      })),
    latest: withoutAdult(
      mergeAnimeCards(home?.latestRelease || [], archive.slice(0, 8), keys),
    )
      .slice(0, 20)
      .map(mobileCard),
    ongoing: withoutAdult(o.status === "fulfilled" ? o.value.results : [])
      .slice(0, 14)
      .map(mobileCard),
    completed: withoutAdult(home?.completedLatest || [])
      .slice(0, 14)
      .map(mobileCard),
    popular: withoutAdult(home?.popular.weekly || []).map(mobileCard),
  };
}
export async function mobileDetail(slug: string, page = 1) {
  validMobileSlug(slug);
  const id = malzAnimeIdFromSlug(slug),
    perPage = 50;
  if (id) {
    const d = await getMalzDetail(id),
      card = malzToCard(d.anime),
      all = d.episodes
        .map((e) => malzToEpisodeSummary(e, d.anime.judul))
        .sort((a, b) => Number(a.number) - Number(b.number));
    return {
      id: slug,
      title: d.anime.judul,
      poster: image(card.poster),
      synopsis: d.anime.sinopsis,
      altTitles: malzSinonimList(d.anime),
      year: d.anime.tahun,
      status: malzStatusLabel(d.anime.status),
      type: d.anime.tipe,
      rating: d.anime.rating,
      genres: d.genre.map((g) => g.nama),
      totalEpisodes: all.length,
      episodes: all.slice((page - 1) * perPage, page * perPage).map(ep),
      nextPage: page * perPage < all.length ? page + 1 : null,
      recommendations: withoutAdult((d.season || []).map(malzToCard)).map(
        mobileCard,
      ),
    };
  }
  const d = await getDetail(slug),
    all = [...d.episodes].reverse();
  return {
    id: slug,
    title: d.title,
    poster: image(d.poster),
    synopsis: d.synopsis,
    altTitles: (d.altTitle || "").split(","),
    year: d.info["Dirilis"] || d.info["Released"] || "",
    status: d.info.Status,
    type: d.info.Tipe,
    rating: d.rating,
    genres: d.genres.map((g) => g.name),
    totalEpisodes: all.length,
    episodes: all.slice((page - 1) * perPage, page * perPage).map(ep),
    nextPage: page * perPage < all.length ? page + 1 : null,
    recommendations: withoutAdult(d.recommendations).map(mobileCard),
  };
}
function media(servers: MirrorServer[]) {
  return proxiedVideoMirrors(servers)
    .filter((s) => s.available && s.url)
    .map((s) => ({
      name: s.name,
      type: s.type,
      url: s.url
        ? absoluteUrl(s.url).replace(
            SITE_URL + "/api/video?",
            SITE_URL + "/api/mobile/v1/media?",
          )
        : null,
      native: s.type === "hls" || s.type === "video",
      provider: s.provider || null,
    }))
    .sort((a, b) => Number(b.native) - Number(a.native));
}
export async function mobileEpisode(slug: string, signedIn: boolean) {
  validMobileSlug(slug);
  const id = malzEpisodeIdFromSlug(slug);
  if (id) {
    const number = id.slice(id.lastIndexOf("#") + 1);
    if (isEpisodeLocked(number, signedIn))
      throw new MobileError(401, "Episode ini memerlukan login.");
    const s = await getMalzStream(id);
    if (!s.episode) throw new MobileError(404, "Episode tidak ditemukan.");
    const current = s.episode,
      d = await getMalzDetail(current.id_anime),
      at = d.episodes.findIndex((e) => e.id === current.id),
      nav = (n: number) =>
        d.episodes[n]
          ? ep(malzToEpisodeSummary(d.episodes[n], d.anime.judul))
          : null;
    return {
      id: slug,
      title: current.judul,
      number,
      seriesId: malzAnimeSlug(d.anime.id),
      seriesTitle: d.anime.judul,
      poster: image(malzToCard(d.anime).poster),
      servers: media(malzServersToMirrors(s.servers)),
      prev: nav(at + 1),
      next: nav(at - 1),
      webUrl: absoluteUrl("/watch/" + slug),
    };
  }
  const e = await getEpisode(slug),
    number = episodeNumberFromTitle(e.title);
  if (isEpisodeLocked(number, signedIn))
    throw new MobileError(401, "Episode ini memerlukan login.");
  return {
    id: slug,
    title: e.title,
    number,
    seriesId: e.series?.slug,
    seriesTitle: e.series?.title || e.title,
    poster: null,
    servers: media(e.servers),
    prev: e.navigation.prev ? ep(e.navigation.prev) : null,
    next: e.navigation.next ? ep(e.navigation.next) : null,
    webUrl: absoluteUrl("/watch/" + slug),
  };
}
export async function mobileSchedule() {
  return {
    days: Object.entries(await getSchedule()).map(([day, items]) => ({
      day,
      items: items.map((e) => ({
        id: e.slug,
        title: e.title,
        poster: image(e.poster),
        time: e.releaseTime,
        episode: e.episode,
      })),
    })),
  };
}
