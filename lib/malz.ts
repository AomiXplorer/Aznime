import type {
  AnimeCardItem,
  EpisodeSummary,
  MirrorServer,
  QuickSearchItem,
} from './scraper/types';
import { UpstreamError } from './scraper/utils';
import { isBlockedPosterHost, posterUrlWithTitleFallback } from './posters';
import { kvGet, kvSet } from './auth/redis';

export const MALZ_BASE_URL = (
  process.env.MALZ_API_BASE_URL || 'https://malz-official.com/api'
).replace(/\/+$/, '');

export const MALZ_PROVIDER_LABEL = 'Arsip Malz';

/** Slug anime/eps Malz diberi awalan supaya satu rute bisa melayani dua sumber. */
export const MALZ_ANIME_SLUG_PATTERN = /^malz-(?!ep-)([a-z0-9][a-z0-9-]*)$/i;
export const MALZ_EPISODE_SLUG_PATTERN = /^malz-ep-(.+)-episode-(\d+(?:\.\d+)?)$/i;
export const MALZ_READABLE_EPISODE_SLUG_PATTERN = /^(.+)-episode-(\d+(?:\.\d+)?)$/i;

export function malzAnimeSlug(id: string, title?: string | null): string {
  const sourceSlug = id.trim().toLowerCase();
  if (/^[a-z0-9][a-z0-9-]*-\d+$/.test(sourceSlug)) return `malz-${sourceSlug}`;
  const titleSlug = title ? slugifyMalzTitle(title) : '';
  return `malz-${sourceSlug || titleSlug}`;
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
 * Slug episode yang bisa dibaca: `black-clover-episode-136`.
 * ID episode tetap dipakai untuk lookup, tetapi tidak lagi tampil di URL.
 */
export function malzEpisodeSlug(
  id: string,
  seriesTitle?: string | null,
  episodeNumber?: string | null
): string {
  const number = (episodeNumber || '').trim();
  const [sourceSlug] = id.split('#');
  if (/^[a-z0-9][a-z0-9-]*-\d+$/i.test(sourceSlug) && /^\d+(?:\.\d+)?$/.test(number)) {
    return `malz-ep-${sourceSlug}-episode-${number}`;
  }
  const titleSlug = seriesTitle ? slugifyMalzTitle(seriesTitle) : '';
  return titleSlug && /^\d+(?:\.\d+)?$/.test(number)
    ? `malz-ep-${titleSlug}-episode-${number}`
    : `malz-ep-${id.trim()}`;
}

export function malzAnimeIdFromSlug(slug: string): string | null {
  const match = decodeURIComponent(slug).match(MALZ_ANIME_SLUG_PATTERN);
  return match ? match[1] : null;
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
  return match ? `${match[1]}#${match[2]}` : null;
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
}

export interface MalzApiAnime {
  id: string | number;
  seriesId?: string | number;
  title: string;
  slug: string;
  description?: string;
  poster?: string;
  releaseDate?: string;
  status?: string;
  type?: string;
  score?: string | number;
  totalEpisodes?: number;
  genres?: string[];
  studio?: string;
  season?: string | number;
}

interface MalzApiEpisode {
  number: string | number;
  title?: string;
  releaseDate?: string;
}

interface MalzApiSource {
  source?: string;
  type?: string;
  url?: string;
  proxy_url_abs?: string;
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
  ok?: boolean;
  action?: string;
  page?: number;
  total?: number;
  total_pages?: number;
  error?: boolean | string;
  message?: string;
  items?: MalzAnime[];
  populer?: MalzAnime[];
  hangat?: MalzAnime[];
  baru?: MalzAnime[];
  acak?: MalzAnime[];
  tunggu?: MalzAnime[];
  slider?: MalzAnime[];
  detail?: MalzApiAnime;
  episodes?: MalzApiEpisode[];
  total_episodes?: number;
}

interface MalzApiEnvelope {
  ok?: boolean;
  action?: string;
  message?: string;
  items?: MalzApiAnime[];
  detail?: MalzApiAnime;
  episodes?: MalzApiEpisode[];
  total_episodes?: number;
}

export function fromMalzApiAnime(item: MalzApiAnime): MalzAnime {
  const title = String(item.title || '').trim();
  const slug = String(item.slug || '').trim();
  if (!title || !slug) throw new UpstreamError('Data anime Malz tidak memiliki judul atau slug', { status: 502 });
  const releaseDate = String(item.releaseDate || '');
  return {
    id: slug,
    judul: title,
    sinonim: '',
    sinopsis: String(item.description || ''),
    poster: String(item.poster || ''),
    cover: String(item.poster || ''),
    tipe: String(item.type || ''),
    tahun: String(item.season || releaseDate.slice(0, 4) || ''),
    hari: '',
    status: String(item.status || ''),
    genre: Array.isArray(item.genres) ? item.genres.join(',') : '',
    rating: item.score == null ? '' : String(item.score),
    views: '',
    favorit: '',
    studio: String(item.studio || ''),
    tayang: releaseDate,
    selesai: '',
  };
}

function fromMalzApiEpisode(item: MalzApiEpisode, animeId: string): MalzEpisode {
  const number = String(item.number ?? '').trim();
  return {
    id: `${animeId}#${number}`,
    episode: number,
    judul: String(item.title || (number ? `Episode ${number}` : 'Episode')),
    views: '',
    id_anime: animeId,
    tanggal: String(item.releaseDate || ''),
    gambar: '',
  };
}

const MEMORY_CACHE_MAX = 200;
const memoryCache = new Map<string, { value: unknown; expiresAt: number }>();

function readCache<T>(key: string): T | null {
  const entry = memoryCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    memoryCache.delete(key);
    return null;
  }
  return entry.value as T;
}

function writeCache(key: string, value: unknown, ttlSeconds: number): void {
  if (ttlSeconds <= 0) return;
  if (memoryCache.size >= MEMORY_CACHE_MAX) {
    const oldest = memoryCache.keys().next().value;
    if (oldest) memoryCache.delete(oldest);
  }
  memoryCache.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
}

async function malzFetch<T>(path: string, revalidate: number): Promise<T> {
  const url = `${MALZ_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;
  const cacheKey = `malz:${url}`;
  const cached = readCache<T>(cacheKey);
  if (cached !== null) return cached;

  let res: Response;
  try {
    res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(12000),
      next: { revalidate },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error';
    throw new UpstreamError(`Gagal terhubung ke arsip Malz (${msg})`, { url });
  }

  if (!res.ok) {
    throw new UpstreamError(`Arsip Malz membalas HTTP ${res.status}`, { status: res.status, url });
  }

  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new UpstreamError('Arsip Malz mengirim respons yang bukan JSON', { status: 502, url });
  }

  const envelope = json as MalzEnvelope;
  if (envelope && typeof envelope === 'object' && envelope.ok === false) {
    throw new UpstreamError(envelope.message || 'API Malz menolak permintaan', {
      status: 502,
      url,
    });
  }
  if (envelope && typeof envelope === 'object' && (envelope.error === true || envelope.error === 'True')) {
    throw new UpstreamError(envelope.message || 'Arsip Malz menolak permintaan', {
      status: 502,
      url,
    });
  }

  writeCache(cacheKey, json, revalidate);
  return json as T;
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

/**
 * CDN gambar animein menolak hotlink dari domain lain, jadi poster dikirim
 * lewat /api/img yang menyamar sebagai permintaan dari situsnya sendiri.
 */
export function malzImageUrl(url: string | null | undefined): string | null {
  const normalized = normalizeMalzAsset(url);
  if (!normalized) return null;
  try {
    if (new URL(normalized).hostname.toLowerCase() === 'img.anikai.org') return normalized;
  } catch {
    return null;
  }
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

/**
 * Poster Malz lewat /api/img karena CDN-nya menolak hotlink. Host yang kini
 * diblokir Cloudflare ditukar dengan cover AniList pada judul yang sama,
 * sehingga kartunya tetap punya gambar.
 */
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
    url: `${MALZ_BASE_URL}/detail/${anime.id}`,
    kind: 'anime',
    poster: malzPoster(anime),
    type: anime.tipe ? malzTypeLabel(anime.tipe) : null,
    status: anime.status ? malzStatusLabel(anime.status) : null,
    sub: 'Sub',
    episode: null,
    episodeNumber: null,
    isHot: false,
    source: 'malz',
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
    source: 'malz',
    altTitles: card.altTitles,
  };
}

export function malzToEpisodeSummary(
  episode: MalzEpisode,
  seriesTitle?: string | null
): EpisodeSummary {
  const [animeSlug, episodeNumber] = episode.id.split('#');
  const watchUrl =
    animeSlug && episodeNumber
      ? `${MALZ_BASE_URL}/watch/${encodeURIComponent(animeSlug)}?ep=${encodeURIComponent(episodeNumber)}&aud=sub`
      : `${MALZ_BASE_URL}/watch/${encodeURIComponent(animeSlug || episode.id)}?ep=${encodeURIComponent(episode.episode)}&aud=sub`;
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

function safeLimit(limit: number): number {
  return Math.max(1, Math.min(50, Math.trunc(Number.isFinite(limit) ? limit : 20)));
}

function normalizeMalzList(data: MalzApiEnvelope): MalzAnime[] {
  return (data.items || []).flatMap((item) => {
    try {
      return [fromMalzApiAnime(item)];
    } catch {
      return [];
    }
  });
}

export async function getMalzHome(limit = 24): Promise<MalzEnvelope> {
  const data = await malzFetch<MalzApiEnvelope>(`/home?limit=${safeLimit(limit)}`, 600);
  const items = normalizeMalzList(data);
  return { ...data, items, populer: items, hangat: items, baru: items };
}

export async function getMalzRecent(limit = 60): Promise<MalzAnime[]> {
  const data = await malzFetch<MalzApiEnvelope>(`/recent?limit=${safeLimit(limit)}`, 600);
  return normalizeMalzList(data);
}

export async function getMalzTrending(limit = 60): Promise<MalzAnime[]> {
  const data = await malzFetch<MalzApiEnvelope>(`/trending?limit=${safeLimit(limit)}`, 600);
  return normalizeMalzList(data);
}

export async function getMalzSearch(
  query: string,
  page = 0,
  sort: 'views' | 'latest' | 'rating' | 'title' = 'views'
): Promise<MalzAnime[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const safePage = Math.max(0, Math.trunc(page) || 0);
  const params = new URLSearchParams();
  params.set('', trimmed);
  params.set('page', String(Math.min(500, safePage + 1)));
  params.set('limit', '50');
  params.set('sort', sort);
  const data = await malzFetch<MalzApiEnvelope>(`/search?${params.toString()}`, 300);
  return normalizeMalzList(data);
}

export async function getMalzDetail(id: string): Promise<MalzDetailPayload> {
  const clean = id.trim();
  if (!clean || clean.length > 200) throw new UpstreamError('Slug anime Malz tidak valid', { status: 400 });
  const slug = clean.toLowerCase();
  const data = await malzFetch<MalzApiEnvelope>(`/detail/${encodeURIComponent(slug)}`, 900);
  if (!data?.detail?.slug) {
    throw new UpstreamError('Anime tidak ditemukan di arsip Malz', { status: 404 });
  }
  const anime = fromMalzApiAnime(data.detail);
  const episodes = (data.episodes || [])
    .map((episode) => fromMalzApiEpisode(episode, anime.id))
    .sort((a, b) => (Number(b.episode) || 0) - (Number(a.episode) || 0));
  const genre = (data.detail.genres || []).map((name) => ({ id: name, nama: name, grup: 'genre' }));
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
  if (!clean) throw new UpstreamError('ID anime Malz kosong', { status: 400 });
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
  if (!clean) throw new UpstreamError('ID episode Malz kosong', { status: 400 });
  const separator = clean.lastIndexOf('#');
  const slug = separator > 0 ? clean.slice(0, separator) : '';
  const number = separator > 0 ? clean.slice(separator + 1) : '';
  if (!/^[a-z0-9][a-z0-9-]*-\d+$/i.test(slug) || !/^\d+(?:\.\d+)?$/.test(number)) {
    throw new UpstreamError('ID episode Malz tidak valid', { status: 400 });
  }
  const params = new URLSearchParams({ ep: number, aud: 'sub' });
  const data = await malzFetch<{
    ok?: boolean;
    slug?: string;
    episode?: number | string;
    title?: string;
    next?: number | string | null;
    sources?: MalzApiSource[];
    videoAvailable?: boolean;
  }>(`/watch/${encodeURIComponent(slug)}?${params.toString()}`, 300);
  const activeSlug = data.slug || slug;
  const activeNumber = String(data.episode ?? number);
  const episode: MalzEpisode = {
    id: `${activeSlug}#${activeNumber}`,
    episode: activeNumber,
    judul: String(data.title || `Episode ${activeNumber}`),
    views: '',
    id_anime: activeSlug,
    tanggal: '',
    gambar: '',
  };
  const nextNumber = data.next == null ? '' : String(data.next);
  const berikutnya = nextNumber
    ? fromMalzApiEpisode({ number: nextNumber }, activeSlug)
    : null;
  const servers: MalzServer[] = (data.sources || []).flatMap((source, index) => {
    const link = String(source.proxy_url_abs || source.url || '').trim();
    if (!link) return [];
    let host = '';
    try {
      host = new URL(link).hostname;
    } catch {
      return [];
    }
    return [{
      id: `${source.source || 'source'}-${index}`,
      nama: String(source.source || 'Auto'),
      tipe: source.type === 'iframe' ? 'embed' : 'direct',
      kualitas: String(source.type || 'hls').toUpperCase(),
      ukuran_mb: null,
      link,
      host,
      perlu_browser: false,
      format: String(source.type || 'hls').toLowerCase(),
    }];
  });
  return {
    episode,
    berikutnya,
    servers,
    videoTersedia: Boolean(data.videoAvailable || servers.length > 0),
  };
}
