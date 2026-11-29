import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { UpstreamError } from './scraper/utils';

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
      serverList?: Array<{ title?: string; serverId?: string }>;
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

async function curlText(url: URL, expectedOrigin: string): Promise<string> {
  const { stdout } = await execFileAsync(
    'curl',
    [
      '--silent', '--show-error', '--location', '--max-time', '18', '--connect-timeout', '8',
      '--max-filesize', '2097152', '--proto', '=https', '--proto-redir', '=https',
      '--user-agent', USER_AGENT, '--header', 'Accept: application/json',
      '--write-out', '\n__SANKA_CURL_META__%{http_code} %{url_effective}', url.href,
    ],
    { encoding: 'utf8', timeout: 20_000, maxBuffer: 3 * 1024 * 1024 }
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
      signal: AbortSignal.timeout(12_000),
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

  if (!isSuccessfulJson(body)) {
    try {
      body = await curlText(url, base.origin);
    } catch {
      throw new UpstreamError(
        response ? `Sanka API membalas HTTP ${response.status}` : 'Gagal terhubung ke Sanka API',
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

export async function searchSanka(query: string, page = 1): Promise<SankaAnimeCard[]> {
  const term = query.trim();
  if (!term) return [];
  const safePage = Math.max(1, Math.min(100, Math.trunc(page) || 1));
  const data = await getData<{ animeList?: SankaAnimeCard[] }>(
    `/anime/search/${encodeURIComponent(term)}${safePage > 1 ? `?page=${safePage}` : ''}`,
    300
  );
  return (data.animeList || []).filter((item) => Boolean(item?.title?.trim() && item?.animeId?.trim()));
}

export async function getSankaAnime(slug: string): Promise<SankaAnimeDetail> {
  return getData<SankaAnimeDetail>(`/anime/anime/${encodeURIComponent(slug)}`, 600);
}

export async function getSankaEpisode(slug: string): Promise<SankaEpisodeDetail> {
  return getData<SankaEpisodeDetail>(`/anime/episode/${encodeURIComponent(slug)}`, 120);
}

export async function getSankaServer(serverId: string): Promise<string> {
  const data = await getData<{ url?: string }>(`/anime/server/${encodeURIComponent(serverId)}`, 120);
  return data.url || '';
}
