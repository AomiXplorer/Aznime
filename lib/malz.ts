import type {
  AnimeCardItem,
  EpisodeSummary,
  MirrorServer,
  QuickSearchItem,
} from './scraper/types';
import { UpstreamError } from './scraper/utils';
import { isBlockedPosterHost, posterUrlWithTitleFallback } from './posters';
import { kvGet, kvSet } from './auth/redis';
import {
  ANISAIL_BASE_URL,
  getAnisailEpisode,
  getAnisailHome,
  getAnisailHomeCache,
  getAnisailLatest,
  getAnisailPopular,
  getAnisailSeries,
  searchAnisail,
  type AnisailCard,
} from './anisail';

export const MALZ_BASE_URL = ANISAIL_BASE_URL;

export const MALZ_PROVIDER_LABEL = 'AnimeSail';

/** Slug AnimeSail diprefix supaya tidak bertabrakan dengan Hidori. */
export const MALZ_ANIME_SLUG_PATTERN = /^(?:sanka|anisail)-(?!ep-)([a-z0-9][a-z0-9-]*)$/i;
export const MALZ_EPISODE_SLUG_PATTERN = /^(?:sanka|anisail)-ep-(.+)-episode-(\d+(?:\.\d+)?)$/i;
export const MALZ_READABLE_EPISODE_SLUG_PATTERN = /^(.+)-episode-(\d+(?:\.\d+)?)$/i;

export function malzAnimeSlug(id: string, title?: string | null): string {
  const cleanId = id.trim().toLowerCase();
  const sourceSlug = cleanId.startsWith('samehadaku--')
    ? `shd--${cleanId.slice('samehadaku--'.length)}`
    : cleanId;
  const titleSlug = title ? slugifyMalzTitle(title) : '';
  return `anisail-${sourceSlug || titleSlug}`;
}

export function slugifyMalzTitle(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

/**
 * Slug episode memakai nama seri, dengan prefix sumber untuk mencegah tabrakan.
 */
export function malzEpisodeSlug(
  id: string,
  seriesTitle?: string | null,
  episodeNumber?: string | null
): string {
  const number = (episodeNumber || '').trim();
  const [sourceSlug] = id.split('#');
  const titleSlug = seriesTitle ? slugifyMalzTitle(seriesTitle) : '';
  const safeSlug = /^[a-z0-9][a-z0-9-]*$/i.test(sourceSlug) ? sourceSlug : titleSlug;
  return safeSlug && /^\d+(?:\.\d+)?$/.test(number)
    ? `anisail-ep-${safeSlug}-episode-${number}`
    : `anisail-ep-${id.trim()}`;
}

export function malzAnimeIdFromSlug(slug: string): string | null {
  const match = decodeURIComponent(slug).match(MALZ_ANIME_SLUG_PATTERN);
  if (!match) return null;
  return match[1].startsWith('shd--') ? `samehadaku--${match[1].slice('shd--'.length)}` : match[1];
}

function malzSourceSlug(id: string): string {
  return id.startsWith('samehadaku--') ? id.slice('samehadaku--'.length) : id;
}

const MALZ_ANIME_SLUG_CACHE_PREFIX = 'malz:anime-slug:';
const MALZ_ANIME_SLUG_CACHE_TTL = 60 * 60 * 24 * 90;

/** Cari anime dari daftar katalog Malz tanpa memanggil endpoint search. */
async function findMalzAnimeBySlug(titleSlug: string): Promise<MalzAnime | null> {
  const [recent, trending, home] = await Promise.all([
    getMalzRecent(100).catch(() => []),
    getMalzTrending(100).catch(() => []),
    getMalzHome(100)
      .then((data) => data.items || [])
      .catch(() => []),
  ]);
  for (const anime of [...recent, ...trending, ...home]) {
    if (slugifyMalzTitle(anime.judul) === titleSlug) return anime;
  }
  return null;
}

/**
 * Nama anime Malz bisa dipakai sebagai slug, tapi rute tetap perlu ID asli
 * untuk mengambil detail. Pencarian hanya dilakukan sekali per slug, lalu
 * hasilnya disimpan di Redis supaya request berikutnya tidak memanggil Malz.
 */
export async function resolveMalzAnimeId(slug: string): Promise<string | null> {
  const titleSlug = slugifyMalzTitle(decodeURIComponent(slug));
  if (!titleSlug) return null;
  const cacheKey = `${MALZ_ANIME_SLUG_CACHE_PREFIX}${titleSlug}`;
  try {
    const cached = await kvGet(cacheKey);
    if (cached) return cached;
  } catch {
    // Redis opsional; pencarian langsung tetap jalan.
  }

  const direct = await findMalzAnimeBySlug(titleSlug);
  if (direct) {
    try {
      await kvSet(cacheKey, direct.id, MALZ_ANIME_SLUG_CACHE_TTL);
    } catch {
      // cache opsional
    }
    return direct.id;
  }

  const words = titleSlug.split('-').filter(Boolean);
  const queries = new Set<string>([words.join(' ')]);
  for (const n of [6, 4, 3, 2]) {
    if (words.length > n) queries.add(words.slice(0, n).join(' '));
  }

  let chosen: MalzAnime | undefined;
  for (const query of queries) {
    const candidates = await getMalzSearch(query).catch(() => []);
    chosen = candidates.find((anime) => slugifyMalzTitle(anime.judul) === titleSlug);
    if (chosen) break;
  }
  if (!chosen) return null;

  try {
    await kvSet(cacheKey, chosen.id, MALZ_ANIME_SLUG_CACHE_TTL);
  } catch {
    // abaikan kegagalan cache
  }
  return chosen.id;
}

export function malzEpisodeIdFromSlug(slug: string): string | null {
  const decoded = decodeURIComponent(slug);
  const match = decoded.match(MALZ_EPISODE_SLUG_PATTERN);
  if (!match) return null;
  const sourceSlug = match[1].startsWith('shd--')
    ? `samehadaku--${match[1].slice('shd--'.length)}`
    : match[1];
  return `${sourceSlug}#${match[2]}`;
}

export function malzReadableEpisodeFromSlug(
  slug: string
): { titleSlug: string; number: number } | null {
  const match = decodeURIComponent(slug).match(MALZ_READABLE_EPISODE_SLUG_PATTERN);
  if (!match) return null;
  const titleSlug = match[1].replace(/-+$/g, '');
  const number = Number.parseFloat(match[2]);
  if (!titleSlug || !Number.isFinite(number)) return null;
  return { titleSlug, number };
}

const MALZ_SLUG_CACHE_TTL_SECONDS = 60 * 60 * 24 * 90;

/** Cari ID episode dari slug judul, lalu simpan pemetaannya di Redis. */
export async function resolveMalzEpisodeId(slug: string): Promise<string | null> {
  const parsed = malzReadableEpisodeFromSlug(slug);
  if (!parsed) return null;

  const cacheKey = `malz:ep-slug:${slug}`;
  try {
    const cached = await kvGet(cacheKey);
    if (cached) return cached;
  } catch {
    // Redis tidak tersedia: lanjut ke pencarian.
  }

  const direct = await findMalzAnimeBySlug(parsed.titleSlug);
  const query = parsed.titleSlug.replace(/-/g, ' ');
  const candidates = direct ? [direct] : await getMalzSearch(query).catch(() => []);
  const ranked = direct
    ? [{ anime: direct, score: 2 }]
    : candidates
        .map((anime) => {
          const animeSlug = slugifyMalzTitle(anime.judul);
          const score = animeSlug === parsed.titleSlug ? 2 : 0;
          return { anime, score };
        })
        .filter((item) => item.score > 0)
        .slice(0, 3);

  for (const { anime } of ranked) {
    const firstPage = await getMalzEpisodes(anime.id, 0).catch(() => null);
    if (!firstPage) continue;
    const perPage = firstPage.perHalaman || 30;
    const maxNumber = Number.parseFloat(firstPage.items[0]?.episode || '') || 0;
    const targetPage =
      maxNumber > 0 && maxNumber >= parsed.number
        ? Math.max(0, Math.floor((maxNumber - parsed.number) / perPage))
        : 0;

    const [pageA, pageB] = await Promise.all([
      targetPage === 0 ? Promise.resolve(firstPage) : getMalzEpisodes(anime.id, targetPage).catch(() => null),
      getMalzEpisodes(anime.id, targetPage + 1).catch(() => null),
    ]);

    for (const page of [pageA, pageB]) {
      const match = page?.items.find(
        (episode) => Number.parseFloat(episode.episode) === parsed.number
      );
      if (match) {
        try {
          await kvSet(cacheKey, match.id, MALZ_SLUG_CACHE_TTL_SECONDS);
        } catch {
          // Cache opsional; URL tetap bisa dipakai.
        }
        return match.id;
      }
    }
  }

  return null;
}

export interface MalzAnime {
  id: string;
  judul: string;
  sinonim: string;
  sinopsis: string;
  poster: string;
  cover: string;
  tipe: string;
  tahun: string;
  hari: string;
  status: string;
  genre: string;
  rating: string;
  views: string;
  favorit: string;
  studio: string;
  tayang: string;
  selesai: string;
}

export interface MalzEpisode {
  id: string;
  episode: string;
  judul: string;
  views: string;
  id_anime: string;
  tanggal: string;
  gambar: string;
  sourceSlug?: string;
}

export interface MalzServer {
  id: string;
  nama: string;
  tipe: string;
  kualitas: string;
  ukuran_mb: string | null;
  link: string;
  host: string;
  perlu_browser: boolean;
  format?: string;
}

export interface MalzGenre {
  id: string;
  nama: string;
  grup: string;
}

export interface MalzDetailPayload {
  anime: MalzAnime;
  genre: MalzGenre[];
  episode_terakhir: MalzEpisode | null;
  season: MalzAnime[];
  episodes: MalzEpisode[];
}

export interface MalzEpisodePage {
  items: MalzEpisode[];
  perHalaman: number;
}

export interface MalzStreamPayload {
  episode: MalzEpisode | null;
  berikutnya: MalzEpisode | null;
  servers: MalzServer[];
  videoTersedia: boolean;
}

interface MalzEnvelope {
  items?: MalzAnime[];
  ongoing?: MalzAnime[];
  completed?: MalzAnime[];
  populer?: MalzAnime[];
  hangat?: MalzAnime[];
  baru?: MalzAnime[];
  acak?: MalzAnime[];
  tunggu?: MalzAnime[];
  slider?: MalzAnime[];
}

/** Legacy mapper retained for callers in the existing type-check surface. */
export function fromMalzApiAnime(item: {
  id: string | number;
  seriesId?: string | number;
  title: string;
  slug?: string;
  description?: string;
  poster?: string;
  releaseDate?: string;
  status?: string;
  type?: string;
  score?: number | string;
  totalEpisodes?: number;
  genres?: string[];
  studio?: string;
  season?: string;
}): MalzAnime {
  return {
    id: item.slug || String(item.seriesId ?? item.id),
    judul: item.title,
    sinonim: '',
    sinopsis: item.description || '',
    poster: item.poster || '',
    cover: item.poster || '',
    tipe: item.type || '',
    tahun: item.season || item.releaseDate?.slice(0, 4) || '',
    hari: '',
    status: item.status || '',
    genre: (item.genres || []).join(','),
    rating: item.score == null ? '' : String(item.score),
    views: '',
    favorit: '',
    studio: item.studio || '',
    tayang: item.releaseDate || '',
    selesai: '',
  };
}

function cleanAnisailTitle(title: string): string {
  return title
    .replace(/\s+episode\s+\d+(?:\.\d+)?(?:\s+subtitle indonesia)?\s*$/i, '')
    .replace(/\s+subtitle indonesia\s*$/i, '')
    .trim();
}

function fromAnisailCard(item: AnisailCard): MalzAnime {
  const id = item.slug.replace(/-episode-\d+.*$/i, '').trim();
  const title = cleanAnisailTitle(item.title);
  if (!id || !title) throw new UpstreamError('Data AnimeSail tidak memiliki judul atau slug', { status: 502 });
  return {
    id,
    judul: title,
    sinonim: '',
    sinopsis: '',
    poster: item.thumbnail || '',
    cover: item.thumbnail || '',
    tipe: '',
    tahun: '',
    hari: '',
    status: '',
    genre: '',
    rating: '',
    views: '',
    favorit: '',
    studio: '',
    tayang: '',
    selesai: '',
  };
}

/** Poster/cover Malz kadang ditulis dengan garis miring ganda setelah host. */
export function normalizeMalzAsset(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  const collapsed = trimmed.replace(/([^:/])\/{2,}/g, '$1/');
  try {
    const parsed = new URL(collapsed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/** AnimeSail posters use the shared image proxy and CDN cache. */
export function malzImageUrl(url: string | null | undefined): string | null {
  const normalized = normalizeMalzAsset(url);
  if (!normalized) return null;
  return `/api/img?u=${encodeURIComponent(normalized)}`;
}

export function splitMalzList(raw: string | null | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

const STATUS_LABEL: Record<string, string> = {
  ONGOING: 'Ongoing',
  RELEASING: 'Ongoing',
  FINISHED: 'Completed',
  WAITING: 'Upcoming',
  NOT_YET_RELEASED: 'Upcoming',
  UNKNOWN: 'Unknown',
};

const TYPE_LABEL: Record<string, string> = {
  SERIES: 'TV',
  MOVIE: 'Movie',
  OVA: 'OVA',
  ONA: 'ONA',
  SPECIAL: 'Special',
};

export function malzStatusLabel(status: string): string {
  return STATUS_LABEL[status.trim().toUpperCase()] || status.trim();
}

export function malzTypeLabel(tipe: string): string {
  return TYPE_LABEL[tipe.trim().toUpperCase()] || tipe.trim();
}

export function malzSinonimList(anime: Pick<MalzAnime, 'judul' | 'sinonim'>): string[] {
  return splitMalzList(anime.sinonim).filter(
    (name) => name.toLowerCase() !== anime.judul.trim().toLowerCase()
  );
}

/** AnimeSail thumbnails use the shared image proxy. */
function malzPoster(anime: MalzAnime): string | null {
  const raw = normalizeMalzAsset(anime.poster) || normalizeMalzAsset(anime.cover);
  if (raw && isBlockedPosterHost(raw)) {
    return posterUrlWithTitleFallback(raw, anime.judul.trim(), malzSinonimList(anime)[0] || null);
  }
  return malzImageUrl(anime.poster) || malzImageUrl(anime.cover);
}

export function malzToCard(anime: MalzAnime): AnimeCardItem {
  return {
    postId: anime.id,
    title: anime.judul.trim(),
    seriesTitle: anime.judul.trim(),
    slug: malzAnimeSlug(anime.id, anime.judul),
    url: `${MALZ_BASE_URL}/anime/${encodeURIComponent(anime.id)}/`,
    kind: 'anime',
    poster: malzPoster(anime),
    type: anime.tipe ? malzTypeLabel(anime.tipe) : null,
    status: anime.status ? malzStatusLabel(anime.status) : null,
    sub: 'Sub',
    episode: null,
    episodeNumber: null,
    isHot: false,
    source: 'anisail',
    altTitles: malzSinonimList(anime),
    genres: splitMalzList(anime.genre),
  };
}

export function malzToQuickItem(anime: MalzAnime): QuickSearchItem {
  const card = malzToCard(anime);
  return {
    postId: anime.id,
    title: card.title,
    slug: card.slug,
    url: card.url,
    kind: 'anime',
    poster: card.poster,
    genres: splitMalzList(anime.genre),
    type: card.type,
    latestEpisode: null,
    sub: 'Sub',
    source: 'anisail',
    altTitles: card.altTitles,
  };
}

export function malzToEpisodeSummary(
  episode: MalzEpisode,
  seriesTitle?: string | null
): EpisodeSummary {
  const watchSlug = malzEpisodeSlug(episode.id, seriesTitle, episode.episode);
  const watchUrl = `/watch/${encodeURIComponent(watchSlug)}`;
  return {
    number: episode.episode || null,
    title: episode.judul || `Episode ${episode.episode}`,
    date: episode.tanggal || null,
    slug: malzEpisodeSlug(episode.id, seriesTitle, episode.episode),
    url: watchUrl,
  };
}

function qualityWeight(quality: string): number {
  const match = quality.match(/(\d{3,4})/);
  return match ? Number(match[1]) : 0;
}

/**
 * Server direct Malz adalah MP4 di storages.animein.net yang hanya bisa diambil
 * browser pengunjung (Cloudflare menolak permintaan server). Urutan sengaja
 * diturunkan dari kualitas tertinggi supaya pemutar memilih 1080p/720p lebih dulu.
 */
/**
 * Malz menyimpan berkas video dengan garis miring di dalam nama objek, sehingga
 * tautannya memakai `%2F`. Sebagian browser menormalkannya menjadi `/` dan CDN
 * membalas 400 Bad Request. Tautan video dialihkan ke proksi /api/video supaya
 * encoding asli tetap utuh. HLS tidak diproksi karena segmennya relatif.
 */
export function proxiedVideoUrl(url: string): string {
  return `/api/video?u=${encodeURIComponent(url)}`;
}

export function proxiedVideoMirrors(mirrors: MirrorServer[]): MirrorServer[] {
  return mirrors.map((mirror) => {
    if (mirror.type !== 'video' || !mirror.url) return mirror;
    try {
      if (new URL(mirror.url).hostname.toLowerCase() === 'malz-official.com') return mirror;
    } catch {
      return mirror;
    }
    return { ...mirror, url: proxiedVideoUrl(mirror.url) };
  });
}

export function malzServersToMirrors(servers: MalzServer[]): MirrorServer[] {
  const usable = servers
    .filter((server) => server && server.link)
    .map((server) => {
      const label = [server.nama, server.kualitas].filter(Boolean).join(' ').trim();
      const isDirect = server.tipe === 'direct';
      let sourceUrl = server.link;
      try {
        const parsed = new URL(server.link);
        sourceUrl = parsed.searchParams.get('url') || parsed.href;
      } catch {
        // URLs are validated by the API response mapping before reaching here.
      }
      const isHls = server.format === 'hls' || /\.m3u8(?:$|\?)/i.test(sourceUrl);
      const mirror: MirrorServer = {
        name: label || (isDirect ? 'Direct' : 'Embed'),
        available: true,
        type: isDirect ? (isHls ? 'hls' : 'video') : 'iframe',
        url: server.link,
      };
      return { mirror, quality: qualityWeight(server.kualitas), direct: isDirect };
    });

  usable.sort((a, b) => {
    if (a.direct !== b.direct) return a.direct ? -1 : 1;
    return b.quality - a.quality;
  });

  return usable.map((entry) => entry.mirror);
}

function uniqueAnime(items: MalzAnime[], limit: number): MalzAnime[] {
  const unique = new Map<string, MalzAnime>();
  for (const item of items) {
    if (item.id && item.judul && !unique.has(item.id)) unique.set(item.id, item);
  }
  return [...unique.values()].slice(0, Math.max(0, limit));
}

export async function getMalzHome(limit = 40): Promise<MalzEnvelope> {
  const data = await getAnisailHome(1);
  const ongoing = uniqueAnime(data.cards.map(fromAnisailCard), limit);
  return { items: ongoing, ongoing, completed: [], populer: [], hangat: [], baru: ongoing };
}

export async function getMalzRecent(limit = 60): Promise<MalzAnime[]> {
  const latest = await getAnisailLatest(1);
  return uniqueAnime(latest.cards.map(fromAnisailCard), limit);
}

export async function getMalzTrending(limit = 60): Promise<MalzAnime[]> {
  const [popular, cachedHome, ...latestPages] = await Promise.all([
    getAnisailPopular(),
    getAnisailHomeCache(),
    getAnisailLatest(1),
    getAnisailLatest(2),
    getAnisailLatest(3),
    getAnisailLatest(4),
  ]);
  const byPostId = new Map<string, AnisailCard>();
  for (const card of [...cachedHome.cards, ...latestPages.flatMap((page) => page.cards)]) {
    if (card.id) byPostId.set(String(card.id), card);
  }
  const rankedIds = (popular.data || [])
    .filter((item) => item && item.id)
    .sort((a, b) => Number(b.view) - Number(a.view))
    .map((item) => String(item.id));
  const orderedIds = rankedIds.length ? rankedIds : popular.ids || [];
  return uniqueAnime(
    orderedIds.flatMap((id) => {
      const card = byPostId.get(String(id));
      return card ? [fromAnisailCard(card)] : [];
    }),
    limit
  );
}

export async function getMalzCompleted(limit = 60): Promise<MalzAnime[]> {
  // AnimeSail scraper currently exposes no completed-only listing.
  void limit;
  return [];
}

export async function getMalzSearch(
  query: string,
  page = 0,
  sort: 'views' | 'latest' | 'rating' | 'title' = 'views'
): Promise<MalzAnime[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const safePage = Math.max(0, Math.trunc(page) || 0);
  void sort;
  const data = await searchAnisail(trimmed, Math.min(100, safePage + 1));
  return uniqueAnime(data.results.map(fromAnisailCard), 50);
}

export async function getMalzDetail(id: string): Promise<MalzDetailPayload> {
  const clean = id.trim();
  if (!clean || clean.length > 200) throw new UpstreamError('Slug seri AnimeSail tidak valid', { status: 400 });
  const sourceSlug = malzSourceSlug(clean).replace(/^shd--/, '');
  let detail;
  try {
    detail = await getAnisailSeries(sourceSlug);
  } catch (error) {
    const status = typeof error === 'object' && error !== null && 'status' in error
      ? Number((error as { status?: unknown }).status)
      : undefined;
    if (status !== 404) throw error;
    // Old Sanka links may have a different source slug; resolve them by title.
    const candidates = await searchAnisail(sourceSlug.replace(/-/g, ' '), 1);
    const legacyTitleSlug = slugifyMalzTitle(sourceSlug.replace(/-\d+$/, ''));
    const match = candidates.results.find((item) =>
      item.slug === sourceSlug ||
      slugifyMalzTitle(cleanAnisailTitle(item.title)) === legacyTitleSlug ||
      slugifyMalzTitle(item.slug) === legacyTitleSlug
    );
    if (!match) throw error;
    detail = await getAnisailSeries(match.slug);
  }
  const anime: MalzAnime = {
    id: clean,
    judul: cleanAnisailTitle(detail.title || clean),
    sinonim: '',
    sinopsis: detail.synopsis || '',
    poster: detail.thumbnail || '',
    cover: detail.thumbnail || '',
    tipe: '',
    tahun: '',
    hari: '',
    status: '',
    genre: (detail.genres || []).join(','),
    rating: '',
    views: '',
    favorit: '',
    studio: '',
    tayang: '',
    selesai: '',
  };
  const episodes = (detail.episodes || [])
    .map((item) => {
      const fromTitle = String(item.title || '').match(/episode\s+(\d+(?:\.\d+)?)/i)?.[1];
      const number = String(item.episode ?? fromTitle ?? '').trim();
      const title = typeof item.title === 'string' && /episode/i.test(item.title)
        ? item.title.replace(/\s+subtitle indonesia\s*$/i, '').trim()
        : `Episode ${number}`;
      return {
      id: `${anime.id}#${number}`,
      episode: number,
      judul: title || `Episode ${number}`,
      views: '',
      id_anime: anime.id,
      tanggal: '',
      gambar: '',
      sourceSlug: item.url || '',
    };
    })
    .filter((episode) => /^\d+(?:\.\d+)?$/.test(episode.episode))
    .sort((a, b) => (Number(b.episode) || 0) - (Number(a.episode) || 0));
  const genre = (detail.genres || []).map((name) => ({ id: name, nama: name, grup: 'genre' }));
  return {
    anime,
    genre,
    episode_terakhir: episodes[0] || null,
    season: [],
    episodes,
  };
}

export async function getMalzEpisodes(id: string, page = 0): Promise<MalzEpisodePage> {
  const clean = id.trim();
  if (!clean) throw new UpstreamError('ID anime AnimeSail kosong', { status: 400 });
  const safePage = Math.max(0, Math.trunc(page) || 0);
  const detail = await getMalzDetail(clean);
  const perHalaman = 30;
  const start = safePage * perHalaman;
  return { items: detail.episodes.slice(start, start + perHalaman), perHalaman };
}

export async function getMalzMinimumEpisode(
  id: string,
  highestEpisode: number,
  perPage: number
): Promise<number | null> {
  if (!Number.isFinite(highestEpisode) || highestEpisode <= 0 || perPage <= 0) return null;
  const detail = await getMalzDetail(id);
  const numbers = detail.episodes
    .map((episode) => Number(episode.episode))
    .filter((number) => Number.isFinite(number) && number > 0);
  return numbers.length > 0 ? Math.min(...numbers) : null;
}

export async function getMalzStream(episodeId: string): Promise<MalzStreamPayload> {
  const clean = episodeId.trim();
  if (!clean) throw new UpstreamError('ID episode AnimeSail kosong', { status: 400 });
  const separator = clean.lastIndexOf('#');
  const slug = separator > 0 ? clean.slice(0, separator) : '';
  const number = separator > 0 ? clean.slice(separator + 1) : '';
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(slug) || !/^\d+(?:\.\d+)?$/.test(number)) {
    throw new UpstreamError('ID episode AnimeSail tidak valid', { status: 400 });
  }
  const detail = await getMalzDetail(slug);
  const listing = detail.episodes.find((item) => Number(item.episode) === Number(number));
  if (!listing?.sourceSlug) {
    throw new UpstreamError('Episode tidak ditemukan di AnimeSail', { status: 404 });
  }
  const data = await getAnisailEpisode(listing.sourceSlug);
  const activeNumber = number;
  const episode: MalzEpisode = {
    id: `${slug}#${activeNumber}`,
    episode: activeNumber,
    judul: String(data.title || listing.judul || `Episode ${activeNumber}`),
    views: '',
    id_anime: slug,
    tanggal: listing.tanggal,
    gambar: '',
    sourceSlug: listing.sourceSlug,
  };
  const servers = data.servers.flatMap((server, index) => {
    const link = server.embed.trim();
    if (!link || !/^abyss(?:\s|$)/i.test(server.label || '')) return [];
    try {
      const parsed = new URL(link);
      if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'player.abyssplayer.com' || parsed.username || parsed.password) {
        return [];
      }
      const quality = (server.label || '').match(/\b(\d{3,4}p)\b/i)?.[1]?.toLowerCase() || '';
      return [{
        id: `anisail-abyss-${index}`,
        nama: 'Abyss',
        tipe: 'embed',
        kualitas: quality || 'Embed',
        ukuran_mb: null,
        link: parsed.href,
        host: parsed.hostname.toLowerCase(),
        perlu_browser: true,
        format: 'iframe',
      }];
    } catch {
      return [];
    }
  });
  const seenLinks = new Set<string>();
  const uniqueServers = servers
    .filter((server) => {
      if (seenLinks.has(server.link)) return false;
      seenLinks.add(server.link);
      return true;
    });
  return {
    episode,
    berikutnya: null,
    servers: uniqueServers,
    videoTersedia: uniqueServers.length > 0,
  };
}
