import { load } from 'cheerio';

export const SAMEHADAKU_BASE_URL = 'https://v2.samehadaku.how';
const API = '/wp-json';
const ANIME_FIELDS = 'id,slug,link,title,genre,season,studio,featured_media';
const SLUG = /^[\p{L}\p{N}_-]+$/u;
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const;
export type SamehadakuDay = (typeof DAYS)[number];

export interface SamehadakuLatestItem {
  id: number;
  series_id: number;
  series_title: string;
  title: string;
  episode: string;
  url: string;
  thumbnail: string | null;
  published_ago: string;
}

export interface SamehadakuAnime {
  id: number;
  slug: string;
  url: string;
  title: string;
  genre_ids: number[];
  season_ids: number[];
  studio_ids: number[];
  cover_id: number;
}

export interface SamehadakuCatalog {
  items: SamehadakuAnime[];
  page: number;
  total_items: number;
  total_pages: number;
}

export interface SamehadakuEpisode {
  number: string;
  title: string;
  url: string;
  published_label: string;
}

export interface SamehadakuDetail {
  anime: SamehadakuAnime;
  synopsis: string;
  metadata: Record<string, string>;
  episodes: SamehadakuEpisode[];
}

export interface SamehadakuScheduleItem {
  title: string;
  url: string;
  time: string;
}

export type SamehadakuSchedule = Record<SamehadakuDay, SamehadakuScheduleItem[]>;

export interface SamehadakuServer {
  name: string;
  embed_url: string | null;
  selected: boolean;
}

export interface SamehadakuPlayer {
  episode_url: string;
  title: string;
  default_embed_url: string | null;
  servers: SamehadakuServer[];
}

interface RawAnime {
  id: number;
  slug: string;
  link: string;
  title?: { rendered?: string };
  genre?: number[];
  season?: number[];
  studio?: number[];
  featured_media?: number;
  content?: { rendered?: string };
}

interface RawLatest {
  id: number;
  series_id: number;
  series_title?: string;
  title?: string;
  episode?: string | number;
  url?: string;
  thumb?: string;
  time?: string;
}

function cleanText(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

function fragmentText(source: string | undefined): string {
  return load(source ?? '', {}, false).root().text();
}

function requireInteger(value: number, label: string, minimum: number, maximum = Number.MAX_SAFE_INTEGER): void {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${label} harus berupa bilangan bulat antara ${minimum} dan ${maximum}`);
  }
}

function sourceUrl(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value, SAMEHADAKU_BASE_URL);
    if (url.protocol !== 'https:' || url.origin !== SAMEHADAKU_BASE_URL || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

async function request(path: string, accept: 'application/json' | 'text/html', params: Record<string, string | number> = {}): Promise<Response> {
  const url = new URL(path, SAMEHADAKU_BASE_URL);
  url.search = new URLSearchParams(Object.entries(params).map(([key, value]) => [key, String(value)])).toString();
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { 'User-Agent': 'AznimeMetadataClient/1.0', Accept: accept },
      signal: AbortSignal.timeout(30_000),
      next: { revalidate: accept === 'application/json' ? 120 : 180 },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'network error';
    throw new Error(`Gagal menghubungi Samehadaku (${message})`);
  }
  if (new URL(response.url).origin !== SAMEHADAKU_BASE_URL) {
    await response.body?.cancel();
    throw new Error('Samehadaku mengalihkan permintaan ke origin yang tidak diizinkan');
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Samehadaku mengembalikan HTTP ${response.status} untuk ${path}`);
  }
  const actualType = response.headers.get('content-type')?.split(';')[0];
  if (actualType !== accept) {
    await response.body?.cancel();
    throw new Error(`Format respons ${path} berubah (diharapkan ${accept}, diterima ${actualType})`);
  }
  return response;
}

async function getJson<T>(path: string, params: Record<string, string | number> = {}): Promise<{ rows: T[]; headers: Headers }> {
  const response = await request(`${API}${path}`, 'application/json', params);
  const rows: unknown = await response.json();
  if (!Array.isArray(rows)) throw new Error(`Format daftar JSON ${path} berubah`);
  return { rows: rows as T[], headers: response.headers };
}

async function getHtml(path: string) {
  const response = await request(path, 'text/html');
  return load(await response.text());
}

function mapAnime(row: RawAnime): SamehadakuAnime {
  const url = sourceUrl(row.link);
  if (!url || !row.slug || !Number.isSafeInteger(row.id)) throw new Error('Data anime Samehadaku tidak valid');
  return {
    id: row.id,
    slug: row.slug,
    url,
    title: fragmentText(row.title?.rendered),
    genre_ids: Array.isArray(row.genre) ? row.genre : [],
    season_ids: Array.isArray(row.season) ? row.season : [],
    studio_ids: Array.isArray(row.studio) ? row.studio : [],
    cover_id: Number.isSafeInteger(row.featured_media) ? row.featured_media! : 0,
  };
}

function readTotal(headers: Headers, name: string): number {
  const value = headers.get(name);
  if (!value || !/^\d+$/.test(value)) throw new Error(`Header pagination ${name} tidak tersedia`);
  return Number(value);
}

function uniqueBy<T>(items: T[], keyOf: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = keyOf(item);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function getSamehadakuLatest(page = 1): Promise<SamehadakuLatestItem[]> {
  requireInteger(page, 'page', 1);
  const { rows } = await getJson<RawLatest>('/apk/latest', { page });
  const items = rows.flatMap((row): SamehadakuLatestItem[] => {
    const url = sourceUrl(row.url);
    if (!url || !Number.isSafeInteger(row.id) || !Number.isSafeInteger(row.series_id)) return [];
    return [{
      id: row.id,
      series_id: row.series_id,
      series_title: fragmentText(row.series_title),
      title: fragmentText(row.title),
      episode: String(row.episode ?? ''),
      url,
      thumbnail: sourceUrl(row.thumb || undefined),
      published_ago: cleanText(row.time || ''),
    }];
  });
  return uniqueBy(items, (item) => String(item.id));
}

export async function getSamehadakuCatalog(page = 1, perPage = 20, search = ''): Promise<SamehadakuCatalog> {
  requireInteger(page, 'page', 1);
  requireInteger(perPage, 'per-page', 1, 100);
  const params: Record<string, string | number> = { page, per_page: perPage, _fields: ANIME_FIELDS };
  const query = search.trim();
  if (query) params.search = query;
  const { rows, headers } = await getJson<RawAnime>('/wp/v2/anime', params);
  const items = uniqueBy(rows.map(mapAnime), (item) => String(item.id));
  return {
    items,
    page,
    total_items: readTotal(headers, 'x-wp-total'),
    total_pages: readTotal(headers, 'x-wp-totalpages'),
  };
}

export async function getSamehadakuDetail(slug: string): Promise<SamehadakuDetail> {
  if (typeof slug !== 'string' || !SLUG.test(slug)) throw new Error('Gunakan slug anime, misalnya overlord-iii');
  const { rows } = await getJson<RawAnime>('/wp/v2/anime', { slug, _fields: `${ANIME_FIELDS},content` });
  const row = rows[0];
  if (!row) throw new Error(`Anime tidak ditemukan (${slug})`);

  const $ = await getHtml(`/anime/${encodeURIComponent(slug)}/`);
  const main = $('main').first();
  if (!main.length) throw new Error('Bagian detail anime tidak ditemukan');
  const headings = main.find('h3');
  const fields = headings.filter((_, node) => cleanText($(node).text()).startsWith('Detail Anime'))
    .parent().children('div').children('div').toArray();
  const metadata = Object.fromEntries(fields.flatMap((field) => {
    const spans = $(field).children('span');
    return spans.length === 2 ? [[cleanText(spans.eq(0).text()), cleanText(spans.eq(1).text())]] : [];
  }));
  const links = headings.filter((_, node) => cleanText($(node).text()).startsWith('List Episode'))
    .parent().find('h4 > a').toArray();
  const episodes = links.flatMap((node): SamehadakuEpisode[] => {
    const link = $(node);
    const url = sourceUrl(link.attr('href'));
    if (!url) return [];
    const info = link.parent().parent();
    return [{
      number: cleanText(info.prev('div').children('a').first().text()),
      title: cleanText(link.text()),
      url,
      published_label: cleanText(info.children('span').first().text()),
    }];
  });
  return {
    anime: mapAnime(row),
    synopsis: cleanText(fragmentText(row.content?.rendered)),
    metadata,
    episodes: uniqueBy(episodes, (episode) => episode.url),
  };
}

export async function getSamehadakuSchedule(): Promise<SamehadakuSchedule> {
  const $ = await getHtml('/jadwal-rilis/');
  const result = Object.fromEntries(DAYS.map((day) => [day, []])) as SamehadakuSchedule;
  for (const element of $('main div.result-schedule').toArray()) {
    const group = $(element);
    const day = group.attr('x-show')?.match(/^activeDay\s*===\s*'([a-z]+)'$/)?.[1] as SamehadakuDay | undefined;
    if (!day || !DAYS.includes(day)) continue;
    const items = group.find('div.animposx').toArray().flatMap((node): SamehadakuScheduleItem[] => {
      const card = $(node);
      const link = card.children('a').first();
      const url = sourceUrl(link.attr('href'));
      const title = cleanText(link.find('h2').first().text());
      if (!url || !title) return [];
      return [{ title, url, time: cleanText(card.children('div').children('a').first().text()) }];
    });
    result[day] = uniqueBy([...result[day], ...items], (item) => item.url);
  }
  return result;
}

function episodeSlug(input: string): string {
  if (typeof input !== 'string') throw new Error('Gunakan slug atau URL episode Samehadaku');
  let slug = input.trim();
  if (slug.includes('://')) {
    let url: URL;
    try { url = new URL(slug); } catch { throw new Error('Gunakan URL HTTPS episode Samehadaku tanpa query atau fragmen'); }
    if (url.protocol !== 'https:' || url.origin !== SAMEHADAKU_BASE_URL || url.username || url.password || url.search || url.hash) {
      throw new Error('Gunakan URL HTTPS episode Samehadaku tanpa query atau fragmen');
    }
    try { slug = decodeURIComponent(url.pathname.replace(/^\/|\/$/g, '')); } catch { throw new Error('Slug episode Samehadaku tidak valid'); }
  }
  if (!SLUG.test(slug)) throw new Error('Gunakan slug atau URL episode Samehadaku');
  return slug;
}

function httpsEmbed(value: string | undefined, episodeUrl: string): string | null {
  const source = value?.trim();
  if (!source || source.startsWith('#') || source.startsWith('?')) return null;
  try {
    const url = new URL(source, episodeUrl);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

export async function getSamehadakuPlayer(input: string): Promise<SamehadakuPlayer> {
  const slug = episodeSlug(input);
  const path = `/${encodeURIComponent(slug)}/`;
  const episodeUrl = SAMEHADAKU_BASE_URL + path;
  const $ = await getHtml(path);
  const main = $('main').first();
  const embed = main.find('#pembed, #embed_holder');
  if (!embed.length) throw new Error(`Pemutar tidak ditemukan (${slug})`);
  const servers = main.find('.player-server-btn').toArray().flatMap((node): SamehadakuServer[] => {
    const option = $(node);
    const fragment = load(option.attr('data-embed') ?? '', {}, false);
    const source = fragment('iframe').first().attr('src') || option.attr('data-url');
    const name = cleanText(option.text());
    if (!name) return [];
    return [{ name, embed_url: httpsEmbed(source, episodeUrl), selected: option.hasClass('on') }];
  });
  const uniqueServers = uniqueBy(servers, (server) => server.embed_url || server.name.toLowerCase());
  return {
    episode_url: episodeUrl,
    title: cleanText(main.find('h1').first().text()),
    default_embed_url: httpsEmbed(embed.find('iframe').first().attr('src'), episodeUrl),
    servers: uniqueServers,
  };
}
