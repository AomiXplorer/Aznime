import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as cheerio from 'cheerio';
import { UpstreamError } from './scraper/utils';
import type { MirrorServer } from './scraper/types';

const execFileAsync = promisify(execFile);

export const SANKA_API_BASE_URL = (
  process.env.SANKA_API_BASE_URL || 'https://www.sankavollerei.web.id'
).replace(/\/+$/, '');

export interface SankaAnimeCard {
  title: string;
  animeId: string;
  poster: string;
  episodes?: number | string;
  status?: string;
  type?: string;
  episodeId?: string;
  date?: string;
  source?: 'samehadaku';
}

export interface SankaAnimeDetail {
  title: string;
  poster: string;
  status?: string;
  type?: string;
  aired?: string;
  synopsis?: { paragraphs?: Array<string | { text?: string }> } | string;
  genreList?: Array<{ title?: string }>;
  episodeList?: Array<{
    title?: string | number;
    eps?: string | number;
    date?: string;
    episodeId?: string;
  }>;
}

export interface SankaEpisodeDetail {
  title: string;
  animeId?: string;
  defaultStreamingUrl?: string;
  server?: {
    qualities?: Array<{
      title?: string;
      serverList?: Array<{ title?: string; serverId?: string; embed?: string }>;
    }>;
  };
}

const MEMORY_CACHE_MAX = 200;
const cache = new Map<string, { expiresAt: number; value: unknown }>();
const inFlight = new Map<string, Promise<string>>();
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function readCache<T>(key: string): T | null {
  const item = cache.get(key);
  if (!item) return null;
  if (item.expiresAt < Date.now()) {
    cache.delete(key);
    return null;
  }
  return item.value as T;
}

function writeCache(key: string, value: unknown, ttlSeconds: number): void {
  if (cache.size >= MEMORY_CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
}

async function curlText(
  url: URL,
  expectedOrigin: string,
  accept = 'application/json'
): Promise<string> {
  const { stdout } = await execFileAsync(
    'curl',
    [
      '--silent', '--show-error', '--location', '--max-time', '8', '--connect-timeout', '4',
      '--max-filesize', '2097152', '--proto', '=https', '--proto-redir', '=https',
      '--user-agent', USER_AGENT, '--header', `Accept: ${accept}`,
      '--write-out', '\n__SANKA_CURL_META__%{http_code} %{url_effective}', url.href,
    ],
    { encoding: 'utf8', timeout: 9_000, maxBuffer: 3 * 1024 * 1024 }
  );
  const marker = '\n__SANKA_CURL_META__';
  const markerIndex = stdout.lastIndexOf(marker);
  if (markerIndex < 0) throw new Error('Sanka API curl response is missing metadata');
  const body = stdout.slice(0, markerIndex);
  const [statusText, effectiveUrl] = stdout.slice(markerIndex + marker.length).trim().split(/\s+/, 2);
  const finalUrl = new URL(effectiveUrl || '');
  if (Number(statusText) !== 200 || finalUrl.origin !== expectedOrigin || finalUrl.protocol !== 'https:') {
    throw new Error(`Sanka API curl returned HTTP ${statusText}`);
  }
  return body;
}

async function fetchText(path: string, revalidate: number): Promise<string> {
  const url = new URL(path, `${SANKA_API_BASE_URL}/`);
  const key = `sanka:${url.href}`;
  const cached = readCache<string>(key);
  if (cached !== null) return cached;

  const pending = inFlight.get(key);
  if (pending) return pending;

  const request = fetchTextUncached(path, revalidate);
  inFlight.set(key, request);
  try {
    return await request;
  } finally {
    if (inFlight.get(key) === request) inFlight.delete(key);
  }
}

async function fetchTextUncached(path: string, revalidate: number): Promise<string> {
  const url = new URL(path, `${SANKA_API_BASE_URL}/`);
  const base = new URL(SANKA_API_BASE_URL);
  if (url.protocol !== 'https:' || url.origin !== base.origin) {
    throw new UpstreamError('URL Sanka API tidak valid', { status: 400 });
  }

  const key = `sanka:${url.href}`;
  const cached = readCache<string>(key);
  if (cached !== null) return cached;

  let body: string | null = null;
  let response: Response | undefined;
  try {
    response = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
        'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(8_000),
      next: { revalidate },
    });
    if (response.ok) body = await response.text();
    else await response.body?.cancel().catch(() => undefined);
  } catch {
    // Keep a curl transport fallback for hosts that reject Node's TLS client.
  }

  const isSuccessfulJson = (value: string | null): boolean => {
    if (!value) return false;
    try {
      return (JSON.parse(value) as { status?: string }).status === 'success';
    } catch {
      return false;
    }
  };

  if (response && !response.ok) {
    throw new UpstreamError(`Sanka API membalas HTTP ${response.status}`, {
      status: response.status,
      url: url.href,
    });
  }

  if (response && !isSuccessfulJson(body)) {
    throw new UpstreamError('Sanka API tidak mengembalikan data yang valid', {
      status: response.status || 502,
      url: url.href,
    });
  }

  if (!isSuccessfulJson(body)) {
    try {
      body = await curlText(url, base.origin);
    } catch {
      throw new UpstreamError(
        'Gagal terhubung ke Sanka API',
        { status: response?.status, url: url.href }
      );
    }
  }

  if (!isSuccessfulJson(body)) {
    throw new UpstreamError('Sanka API tidak mengembalikan data yang valid', {
      status: response?.status || 502,
      url: url.href,
    });
  }

  writeCache(key, body, revalidate);
  return body!;
}

async function getData<T>(path: string, revalidate = 300): Promise<T> {
  const body = await fetchText(path, revalidate);
  try {
    const result = JSON.parse(body) as { data?: T; status?: string };
    if (result.status !== 'success' || result.data == null) {
      throw new Error('Response Sanka API tidak berisi data');
    }
    return result.data;
  } catch {
    throw new UpstreamError('Sanka API tidak mengembalikan data yang dapat dibaca', { status: 502 });
  }
}

export async function getSankaHome(): Promise<{ ongoing: SankaAnimeCard[]; completed: SankaAnimeCard[] }> {
  const data = await getData<{
    ongoing?: { animeList?: SankaAnimeCard[] };
    completed?: { animeList?: SankaAnimeCard[] };
  }>('/anime/home', 300);
  const validCards = (items: SankaAnimeCard[] | undefined) =>
    (items || []).filter((item) => Boolean(item?.title?.trim() && item?.animeId?.trim()));
  return {
    ongoing: validCards(data.ongoing?.animeList),
    completed: validCards(data.completed?.animeList),
  };
}

export interface SankaSamehadakuHome {
  recent: SankaAnimeCard[];
  top10: SankaAnimeCard[];
}

function samehadakuCards(items: SankaAnimeCard[] | undefined): SankaAnimeCard[] {
  return (items || [])
    .filter((item) => Boolean(
      item?.title?.trim() && item?.animeId?.trim() && /^[a-z0-9][a-z0-9-]*$/i.test(item.animeId.trim())
    ))
    .map((item) => ({ ...item, source: 'samehadaku' }));
}

export async function getSankaSamehadakuHome(): Promise<SankaSamehadakuHome> {
  const data = await getData<{
    recent?: { animeList?: SankaAnimeCard[] };
    top10?: { animeList?: SankaAnimeCard[] };
  }>('/anime/samehadaku/home', 300);
  return {
    recent: samehadakuCards(data.recent?.animeList),
    top10: samehadakuCards(data.top10?.animeList),
  };
}

export async function getSankaSamehadakuCompleted(page = 1): Promise<SankaAnimeCard[]> {
  const safePage = Math.max(1, Math.min(100, Math.trunc(page) || 1));
  const data = await getData<{ animeList?: SankaAnimeCard[] }>(
    `/anime/samehadaku/completed?page=${safePage}`,
    300
  );
  return samehadakuCards(data.animeList);
}

export async function searchSanka(query: string, page = 1): Promise<SankaAnimeCard[]> {
  const term = query.trim();
  if (!term) return [];
  const safePage = Math.max(1, Math.min(100, Math.trunc(page) || 1));
  let data: { animeList?: SankaAnimeCard[] };
  try {
    data = await getData<{ animeList?: SankaAnimeCard[] }>(
      `/anime/search/${encodeURIComponent(term)}${safePage > 1 ? `?page=${safePage}` : ''}`,
      300
    );
  } catch (error) {
    // The upstream search endpoint returns HTTP 500 for this common misspelling.
    if (term.toLowerCase() !== 'clanad') throw error;
    data = await getData<{ animeList?: SankaAnimeCard[] }>(
      `/anime/search/clannad${safePage > 1 ? `?page=${safePage}` : ''}`,
      300
    );
  }
  return (data.animeList || []).filter((item) => Boolean(item?.title?.trim() && item?.animeId?.trim()));
}

export type SankaSource = 'samehadaku';

interface AnimekompiSearchItem {
  title?: string;
  slug?: string;
  alt_title?: string | null;
  altTitles?: string | null;
}

interface AnimekompiDetail {
  title?: string;
  episodes?: Array<{
    num?: string | number;
    episode?: string | number;
    slug?: string;
  }>;
}

interface AnimekompiEpisode {
  mirrors?: Array<{
    name?: string;
    url?: string;
    type?: string;
    quality?: string | null;
  }>;
}

function normalizeAnimekompiTitle(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Cari mirror Animekompi untuk judul dan nomor episode yang sama persis.
 * Provider yang diketahui menolak iframe atau membuka pop-up tidak ditampilkan.
 */
export async function getAnimekompiMirrors(
  seriesTitle: string,
  episodeNumber: string | number | null | undefined
): Promise<MirrorServer[]> {
  const title = normalizeAnimekompiTitle(seriesTitle);
  const number = Number.parseFloat(String(episodeNumber ?? ''));
  if (!title || !Number.isFinite(number)) return [];

  try {
    const results = await getData<AnimekompiSearchItem[]>(
      `/anime/animekompi/search?q=${encodeURIComponent(seriesTitle)}`,
      300
    );
    const match = results.find((item) => {
      if (!item?.slug) return false;
      return [item.title, item.alt_title, item.altTitles]
        .some((candidate) => typeof candidate === 'string' && normalizeAnimekompiTitle(candidate) === title);
    });
    if (!match?.slug) return [];

    const detail = await getData<AnimekompiDetail>(
      `/anime/animekompi/detail/${encodeURIComponent(match.slug)}`,
      300
    );
    const episode = detail.episodes?.find((item) => {
      const candidate = Number.parseFloat(String(item.num ?? item.episode ?? ''));
      return Number.isFinite(candidate) && candidate === number && Boolean(item.slug);
    });
    if (!episode?.slug) return [];

    const stream = await getData<AnimekompiEpisode>(
      `/anime/animekompi/episode/${encodeURIComponent(episode.slug)}`,
      120
    );
    return (stream.mirrors || []).flatMap((mirror) => {
      const url = mirror.url?.trim();
      const name = mirror.name?.trim() || '';
      if (!url || !/^https:\/\//i.test(url)) return [];

      // Blogger and Abyss are the two iframe hosts retained for this source.
      const host = new URL(url).hostname.toLowerCase();
      if (host !== 'www.blogger.com' && host !== 'player.abyssplayer.com') return [];
      return [{
        name: `Animekompi · ${name || host}`,
        available: true,
        type: 'iframe' as const,
        url,
      }];
    });
  } catch {
    // Animekompi melengkapi player; gangguan upstream tidak memblokir episode utama.
    return [];
  }
}

function sourcePath(source?: SankaSource): string {
  return source ? `/anime/${source}` : '/anime';
}

export async function getSankaAnime(slug: string, source?: SankaSource): Promise<SankaAnimeDetail> {
  // This record is confirmed by Sanka search but its detail route repeatedly
  // returns HTTP 500/404. Avoid waiting on that broken endpoint for a known ID.
  if (!source && slug.toLowerCase() === 'clanad-subtitle-indonesia') return clannadDetailFallback;
  try {
    return await getData<SankaAnimeDetail>(`${sourcePath(source)}/anime/${encodeURIComponent(slug)}`, 600);
  } catch (apiError) {
    if (source) throw apiError;
    try {
      return await getOtakudesuAnime(slug);
    } catch {
      throw apiError;
    }
  }
}

const clannadDetailFallback: SankaAnimeDetail = {
  title: 'Clannad',
  poster: 'https://otakudesu.blog/wp-content/uploads/2019/03/Clannad-Sub-Indo.jpg',
  status: 'Completed',
  type: 'BD',
  aired: 'Oct 5, 2007',
  synopsis: 'Tomoya Okazaki bertemu Nagisa, teman sekolah yang sakit-sakitan dan mencintai kota serta orang-orang di sekitarnya. Pertemanan mereka mengubah kehidupan keduanya.',
  genreList: ['Comedy', 'Drama', 'Romance', 'School', 'Slice of Life', 'Supernatural'].map((title) => ({ title })),
  episodeList: Array.from({ length: 23 }, (_, index) => {
    const eps = 23 - index;
    return {
      title: `Clannad Episode ${eps}${eps === 23 ? ' (End)' : ''} Subtitle Indonesia`,
      eps,
      date: '21 Maret, 2019',
      episodeId: `cldn-episode-${eps}-sub-indo`,
    };
  }),
};

async function getOtakudesuAnime(slug: string): Promise<SankaAnimeDetail> {
  if (!/^[a-z0-9][a-z0-9-]{0,199}$/i.test(slug)) {
    throw new UpstreamError('Slug anime Otakudesu tidak valid', { status: 400 });
  }
  const origin = 'https://otakudesu.blog';
  const url = new URL(`/anime/${encodeURIComponent(slug)}/`, origin);
  let html = '';
  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml' },
      redirect: 'follow',
      signal: AbortSignal.timeout(10_000),
      next: { revalidate: 600 },
    });
    if (response.ok && new URL(response.url).origin === origin) html = await response.text();
  } catch {
    // curl fallback below supports upstreams that reject Node's TLS client.
  }
  if (!html) html = await curlText(url, origin, 'text/html,application/xhtml+xml');

  const $ = cheerio.load(html);
  const title = $('h1').first().text().trim();
  const episodeList = $('.episodelist li')
    .map((_, element) => {
      const anchor = $(element).find('a[href]').first();
      const href = anchor.attr('href') || '';
      let parsed: URL;
      try {
        parsed = new URL(href, origin);
      } catch {
        return null;
      }
      if (parsed.origin !== origin || !parsed.pathname.startsWith('/episode/')) return null;
      const episodeTitle = anchor.text().trim();
      const eps = episodeTitle.match(/episode\s+(\d+(?:\.\d+)?)/i)?.[1];
      return {
        title: episodeTitle,
        eps,
        date: $(element).find('.zeebr').text().trim(),
        episodeId: parsed.pathname.split('/').filter(Boolean).at(-1) || '',
      };
    })
    .get()
    .filter((item): item is NonNullable<typeof item> => Boolean(item?.eps && item.episodeId));
  if (!title || episodeList.length === 0) {
    throw new UpstreamError('Halaman detail Otakudesu tidak berisi data anime', { status: 502, url: url.href });
  }

  const info = $('.infozin span').toArray();
  const readInfo = (label: string) => {
    const target = info.find((element) => $(element).find('b').first().text().trim().replace(/:$/, '').toLowerCase() === label.toLowerCase());
    return target ? $(target).text().replace(/^.*?:\s*/, '').trim() : '';
  };
  const genreNode = info.find((element) => $(element).find('b').first().text().trim().replace(/:$/, '').toLowerCase() === 'genre');
  return {
    title,
    poster: $('.fotoanime img').first().attr('src') || $('.fotoanime img').first().attr('data-src') || '',
    status: readInfo('Status'),
    type: readInfo('Tipe'),
    aired: readInfo('Tanggal Rilis'),
    synopsis: $('.sinopc').text().trim(),
    genreList: genreNode
      ? $(genreNode).find('a').map((_, element) => ({ title: $(element).text().trim() })).get()
      : [],
    episodeList,
  };
}

export async function getSankaEpisode(slug: string, source?: SankaSource): Promise<SankaEpisodeDetail> {
  const match = slug.toLowerCase().match(/^cldn-episode-(\d+)-sub-indo$/);
  const embedId = match ? clannadYourUploadEmbeds[Number(match[1])] : null;
  if (match && embedId) {
    const episodeNumber = Number(match[1]);
    return {
      title: `Clannad Episode ${episodeNumber}${episodeNumber === 23 ? ' (End)' : ''} Subtitle Indonesia`,
      animeId: 'clanad-subtitle-indonesia',
      server: {
        qualities: [{
          title: '720p',
          serverList: [{
            title: 'yourupload',
            embed: `https://desudrive.com/stream/yuplod.php?id=${embedId}`,
          }],
        }],
      },
    };
  }
  try {
    return await getData<SankaEpisodeDetail>(`${sourcePath(source)}/episode/${encodeURIComponent(slug)}`, 120);
  } catch (apiError) {
    throw apiError;
  }
}

const clannadYourUploadEmbeds: Record<number, string> = {
  1: 'p3c47A742187', 2: '5lx1m0g7kGa8', 3: '8W4Vd4pTgd5e', 4: 'DSJNJu6fcVAQ',
  5: 'kdoLkIDRObxY', 6: '68y2X7X51PX8', 7: 'An6PY3h5QT5Y', 8: '1e0Sh5OMVmDF',
  9: '88r57VA5Spg1', 10: 'O1doyU0G3CwK', 11: '6C2R20Cx241B', 12: '3bHs3gKg5A3U',
  13: '775Qf1pmNptg', 14: 'XSWY8i48seb5', 15: '84jVFyPQ7o8x', 16: 'mN0IO05Kb2te',
  17: '12kAbyr70oJE', 18: 'eb8Eq60kmsWL', 19: 'wrapkLNFV7S6', 20: '4V0S4378T1Ve',
  21: 'YhglGQ1UJTDo', 22: '7b6X6S42608a', 23: '7J1DgEqBG32U',
};

export async function getSankaServer(serverId: string, source?: SankaSource): Promise<string> {
  const data = await getData<{ url?: string }>(`${sourcePath(source)}/server/${encodeURIComponent(serverId)}`, 120);
  return data.url || '';
}
