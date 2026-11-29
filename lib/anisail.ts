import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { UpstreamError } from './scraper/utils';

const execFileAsync = promisify(execFile);

export const ANISAIL_BASE_URL = (
  process.env.ANISAIL_BASE_URL || 'https://anisail.com'
).replace(/\/+$/, '');

export interface AniSailCard {
  id: string | null;
  title: string;
  url: string;
  thumbnail: string | null;
  slug: string;
  views?: number;
}

export interface AniSailSeries {
  title: string;
  slug: string;
  url: string;
  thumbnail: string | null;
  synopsis: string | null;
  genres: string[];
  episodes: Array<{ episode: number; title: string; url: string }>;
}

export interface AniSailEpisode {
  title: string;
  url: string;
  episode: number | null;
  seriesUrl: string | null;
  servers: Array<{ label: string; embed: string; host: string }>;
}

const MEMORY_CACHE_MAX = 160;
const cache = new Map<string, { expiresAt: number; value: unknown }>();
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
      '--silent',
      '--show-error',
      '--location',
      '--max-time',
      '18',
      '--connect-timeout',
      '8',
      '--max-filesize',
      '2097152',
      '--proto',
      '=https',
      '--proto-redir',
      '=https',
      '--user-agent',
      USER_AGENT,
      '--referer',
      `${ANISAIL_BASE_URL}/`,
      '--header',
      'Accept: text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
      '--header',
      'Accept-Language: id-ID,id;q=0.9,en-US;q=0.8',
      '--write-out',
      '\n__ANISAIL_CURL_META__%{http_code} %{url_effective}',
      url.href,
    ],
    { encoding: 'utf8', timeout: 20_000, maxBuffer: 3 * 1024 * 1024 }
  );
  const marker = '\n__ANISAIL_CURL_META__';
  const markerIndex = stdout.lastIndexOf(marker);
  if (markerIndex < 0) throw new Error('AniSail curl response is missing metadata');
  const body = stdout.slice(0, markerIndex);
  const [statusText, effectiveUrl] = stdout.slice(markerIndex + marker.length).trim().split(/\s+/, 2);
  const status = Number(statusText);
  const finalUrl = new URL(effectiveUrl || '');
  if (status !== 200 || finalUrl.origin !== expectedOrigin || finalUrl.protocol !== 'https:') {
    throw new Error(`AniSail curl returned HTTP ${status}`);
  }
  return body;
}

async function fetchText(path: string, revalidate: number): Promise<string> {
  const url = new URL(path, `${ANISAIL_BASE_URL}/`);
  const base = new URL(ANISAIL_BASE_URL);
  if (url.protocol !== 'https:' || url.origin !== base.origin) {
    throw new UpstreamError('URL AniSail tidak valid', { status: 400 });
  }

  const key = `anisail:${url.href}`;
  const cached = readCache<string>(key);
  if (cached !== null) return cached;

  let response: Response | undefined;
  try {
    response = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
        'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8',
        Referer: `${ANISAIL_BASE_URL}/`,
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(15_000),
      next: { revalidate },
    });
  } catch {
    // Some upstream edge networks reject Node's TLS fingerprint. The scraper
    // attachment uses curl transport, so use the same transport as a fallback.
  }
  if (response?.ok) {
    const body = await response.text();
    writeCache(key, body, revalidate);
    return body;
  }

  if (response && !response.ok) {
    await response.body?.cancel().catch(() => undefined);
    if (![403, 429].includes(response.status)) {
      throw new UpstreamError(`AniSail membalas HTTP ${response.status}`, {
        status: response.status,
        url: url.href,
      });
    }
  }

  try {
    const body = await curlText(url, base.origin);
    writeCache(key, body, revalidate);
    return body;
  } catch {
    throw new UpstreamError('Gagal terhubung ke AniSail', { url: url.href });
  }
}

function decodeHtml(value: string): string {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)));
}

function stripTags(value: string): string {
  return decodeHtml(value.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function absoluteUrl(value: string): string {
  try {
    const url = new URL(decodeHtml(value), `${ANISAIL_BASE_URL}/`);
    return url.protocol === 'https:' ? url.href : '';
  } catch {
    return '';
  }
}

function slugFromUrl(value: string): string {
  try {
    return new URL(value).pathname.split('/').filter(Boolean).at(-1) || '';
  } catch {
    return '';
  }
}

export function parseAniSailCards(html: string): AniSailCard[] {
  const cards: AniSailCard[] = [];
  const seen = new Set<string>();
  const articles = html.match(/<article\b[^>]*>[\s\S]*?<\/article>/gi) || [];
  for (const article of articles) {
    const link = article.match(/<a\b[^>]*href=["']([^"']+)["'][^>]*>/i);
    if (!link) continue;
    const url = absoluteUrl(link[1]);
    if (!url || new URL(url).origin !== new URL(ANISAIL_BASE_URL).origin || seen.has(url)) continue;
    const titleAttr = article.match(/<a\b[^>]*\btitle=["']([^"']*)["'][^>]*>/i)?.[1];
    const heading = article.match(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i)?.[1] || '';
    const title = stripTags(titleAttr || heading);
    const image = article.match(/<img\b[^>]*\b(?:src|data-src|data-lazy-src)=["']([^"']+)["']/i)?.[1];
    const id = article.match(/\bdata-id=["'](\d+)["']/i)?.[1] || null;
    if (!title) continue;
    seen.add(url);
    cards.push({
      id,
      title,
      url,
      thumbnail: image ? absoluteUrl(image) || null : null,
      slug: slugFromUrl(url),
    });
  }
  return cards;
}

function parseEpisodeLinks(html: string): AniSailSeries['episodes'] {
  const episodes: AniSailSeries['episodes'] = [];
  const seen = new Set<string>();
  const links = /<a\b[^>]*href=["']([^"']*episode-\d+[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
  for (const match of html.matchAll(links)) {
    const url = absoluteUrl(match[1]);
    const slug = slugFromUrl(url);
    const number = Number(slug.match(/episode-(\d+)/i)?.[1]);
    if (!url || !Number.isFinite(number) || seen.has(url)) continue;
    seen.add(url);
    episodes.push({ episode: number, title: stripTags(match[2]), url });
  }
  return episodes.sort((a, b) => a.episode - b.episode);
}

export function parseAniSailSeries(html: string, url: string): AniSailSeries {
  const title = stripTags(
    html.match(/<h1\b[^>]*\bclass=["'][^"']*entry-title[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i)?.[1] ||
      html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || ''
  );
  const thumbnail =
    html.match(/<div\b[^>]*class=["'][^"']*entry-content serial-info[^"']*[\s\S]{0,700}?<img\b[^>]*\bsrc=["']([^"']+)["']/i)?.[1] ||
    html.match(/<img\b[^>]*class=["'][^"']*wp-post-image[^"']*["'][^>]*\bsrc=["']([^"']+)["']/i)?.[1] || '';
  const genres: string[] = [];
  const baseHost = new URL(ANISAIL_BASE_URL).hostname.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const genreLinks = new RegExp(`<a[^>]+href=["']https?:\\/\\/${baseHost}\\/genres\\/([^"']+)["'][^>]*>([^<]+)<\\/a>`, 'gi');
  for (const match of html.matchAll(genreLinks)) {
    const name = stripTags(match[2]);
    if (name && !genres.includes(name)) genres.push(name);
  }
  const synopsisBlock = html.match(/<div class=["']entry-content serial-info["']>([\s\S]{0,5000})/i)?.[1] || '';
  const synopsis = (synopsisBlock.match(/<p\b[^>]*>([\s\S]*?)<\/p>/gi) || [])
    .map(stripTags)
    .find((paragraph) => paragraph.length > 40 && !/nonton streaming|download gratis/i.test(paragraph)) || '';
  return {
    title,
    slug: slugFromUrl(url),
    url,
    thumbnail: thumbnail ? absoluteUrl(thumbnail) || null : null,
    synopsis: synopsis || null,
    genres,
    episodes: parseEpisodeLinks(html),
  };
}

function decodeBase64(value: string): string {
  try {
    return Buffer.from(value.trim(), 'base64').toString('utf8');
  } catch {
    return '';
  }
}

function parseEmbed(html: string): string {
  const src = html.match(/<iframe\b[^>]*\bsrc=["']([^"']+)["']/i)?.[1];
  const url = src ? absoluteUrl(src) : '';
  if (!url) return '';
  const parsed = new URL(url);
  if (parsed.username || parsed.password || parsed.hostname === 'localhost' || parsed.hostname.endsWith('.localhost')) return '';
  return url;
}

export function parseAniSailEpisode(html: string, url: string): AniSailEpisode {
  const title = stripTags(
    html.match(/<h1\b[^>]*\bclass=["'][^"']*entry-title[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i)?.[1] ||
      html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || ''
  );
  const seriesHref = html.match(/href=["']([^"']+\/anime\/[^"']+)["'][^>]*itemprop=["']item["']/i)?.[1];
  const seriesUrl = seriesHref ? absoluteUrl(seriesHref) || null : null;
  const serverData: Array<{ label: string; embed: string }> = [];
  const defaultData = html.match(/id=["']pembed["'][\s\S]{0,400}?data-default=["']([^"']+)["']/i)?.[1];
  if (defaultData) {
    const embed = parseEmbed(decodeBase64(defaultData));
    if (embed) serverData.push({ label: 'default', embed });
  }
  const select = html.match(/<select\b[^>]*class=["'][^"']*\bmirror\b[^"']*["'][^>]*>([\s\S]*?)<\/select>/i)?.[1] || '';
  for (const option of select.matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi)) {
    const encoded = option[1].match(/\bdata-em=["']([^"']+)["']/i)?.[1];
    const embed = encoded ? parseEmbed(decodeBase64(encoded)) : '';
    if (embed && !serverData.some((server) => server.embed === embed)) {
      serverData.push({ label: stripTags(option[2]) || 'Server', embed });
    }
  }
  const episode = Number(new URL(url).pathname.match(/episode-(\d+)/i)?.[1]);
  return {
    title,
    url,
    episode: Number.isFinite(episode) ? episode : null,
    seriesUrl,
    servers: serverData.map((server) => ({ ...server, host: new URL(server.embed).hostname.toLowerCase() })),
  };
}

export async function getAniSailHome(): Promise<AniSailCard[]> {
  try {
    const raw = JSON.parse(await fetchText('/wp-content/cache/homepage-cache.json', 300)) as { html?: string };
    const cards = parseAniSailCards(raw.html || '');
    if (cards.length) return cards;
  } catch {
    // Cache homepage can disappear; use the live listing below.
  }
  return parseAniSailCards(await fetchText('/', 180));
}

export async function getAniSailRecent(): Promise<AniSailCard[]> {
  return parseAniSailCards(await fetchText('/rilisan-anime-terbaru/', 180));
}

export async function searchAniSail(query: string, page = 1): Promise<AniSailCard[]> {
  const params = new URLSearchParams({ s: query.trim(), paged: String(Math.max(1, Math.min(500, Math.trunc(page) || 1))) });
  return parseAniSailCards(await fetchText(`/?${params}`, 180));
}

export async function getAniSailPopular(): Promise<Array<{ card: AniSailCard; views: number }>> {
  const [raw, cards] = await Promise.all([
    fetchText('/wp-content/cache/popular_anime.json', 120),
    getAniSailHome(),
  ]);
  const popularity = JSON.parse(raw) as { data?: Array<{ id?: string | number; view?: string | number }> };
  const byId = new Map(cards.filter((card) => card.id).map((card) => [card.id!, card]));
  const out: Array<{ card: AniSailCard; views: number }> = [];
  const seen = new Set<string>();
  for (const item of popularity.data || []) {
    const card = byId.get(String(item.id || ''));
    if (!card || seen.has(card.url)) continue;
    seen.add(card.url);
    out.push({ card, views: Number(item.view) || 0 });
  }
  return out.sort((a, b) => b.views - a.views);
}

export async function getAniSailSeries(slug: string): Promise<AniSailSeries> {
  const safeSlug = slug.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,199}$/.test(safeSlug)) {
    throw new UpstreamError('Slug AniSail tidak valid', { status: 400 });
  }
  const url = `${ANISAIL_BASE_URL}/anime/${encodeURIComponent(safeSlug)}/`;
  const data = parseAniSailSeries(await fetchText(`/anime/${encodeURIComponent(safeSlug)}/`, 600), url);
  if (!data.title) throw new UpstreamError('Seri AniSail tidak ditemukan', { status: 404, url });
  return data;
}

export async function getAniSailEpisode(slug: string): Promise<AniSailEpisode> {
  const safeSlug = slug.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,199}$/.test(safeSlug)) {
    throw new UpstreamError('Slug episode AniSail tidak valid', { status: 400 });
  }
  const url = `${ANISAIL_BASE_URL}/${encodeURIComponent(safeSlug)}/`;
  const data = parseAniSailEpisode(await fetchText(`/${encodeURIComponent(safeSlug)}/`, 120), url);
  if (!data.title) throw new UpstreamError('Episode AniSail tidak ditemukan', { status: 404, url });
  return data;
}
