import { parseAnimeDetail, parseListing, accessPolicy, type NimegamiCard, type NimegamiDetail } from './scrapers/nimegami.mjs';
import { UpstreamError, looksLikeChallengePage } from './scraper/utils';
import { kvGet, kvSet } from './auth/redis';
import { normalizeTitle } from './anime-title';
import type { MalzAnime, MalzDetailPayload, MalzEpisode, MalzServer, MalzStreamPayload } from './malz';
import { load as loadHtml } from 'cheerio';
import { EnvHttpProxyAgent } from 'undici';
import { batchTitleKeys, nimegamiBatchBoxes, type BatchIdentity } from './batch-downloads';
import { prefetchMediaTail } from './media-tail';

export const NIMEGAMI_BASE_URL = 'https://nimegami.id';
export const NIMEGAMI_SEARCH_PAGE_SIZE = 12;
const pending = new Map<string, Promise<unknown>>();
const memory = new Map<string, { until: number; value: unknown }>();
let berkasDriveAgent: EnvHttpProxyAgent | undefined;

export function berkasDriveDispatcher(): EnvHttpProxyAgent {
  return berkasDriveAgent ??= new EnvHttpProxyAgent({ allowH2: true, requestTls: { allowH2: true } });
}

async function cached<T>(key: string, seconds: number, load: () => Promise<T>): Promise<T> {
  const name = `nimegami:v1:${key}`;
  const hit = memory.get(name);
  if (hit && hit.until > Date.now()) return hit.value as T;
  if (hit) memory.delete(name);
  const inflight = pending.get(name);
  if (inflight) return inflight as Promise<T>;
  const task = (async () => {
    let value: T | undefined;
    try {
      const saved = await kvGet(name);
      if (saved) value = JSON.parse(saved) as T;
    } catch {
      // Provider cache is optional.
    }
    if (value === undefined) {
      value = await load();
      try { await kvSet(name, JSON.stringify(value), seconds); } catch { /* Optional cache. */ }
    }
    if (memory.size >= 150) memory.delete(memory.keys().next().value!);
    memory.set(name, { until: Date.now() + seconds * 1000, value });
    return value;
  })().finally(() => pending.delete(name));
  pending.set(name, task);
  return task;
}

function isBerkasDriveRoute(url: URL): boolean {
  return url.origin === NIMEGAMI_BASE_URL && !url.search && !url.hash &&
    /^\/[a-z0-9][a-z0-9-]*\/streaming\/(?:\d+(?:\.\d+)?|movie)\/(?:\d{3,4}p|original)\/[a-f0-9]{12,64}\/$/i.test(url.pathname);
}

function request(url: URL, berkasDrive: boolean): Promise<Response> {
  return fetch(url, {
    headers: { Accept: 'text/html,application/xml;q=0.9', 'User-Agent': 'Mozilla/5.0 (compatible; Aznime/1.0)' },
    redirect: 'manual',
    cache: 'no-store',
    signal: AbortSignal.timeout(berkasDrive ? 6000 : 8500),
    ...(berkasDrive ? { dispatcher: berkasDriveDispatcher() } : {}),
  });
}

async function page(path: string, berkasDrive = false): Promise<string> {
  let url = new URL(path, NIMEGAMI_BASE_URL);
  for (let redirects = 0; redirects < 4; redirects += 1) {
    const policy = accessPolicy(url);
    if (!policy.allowed && !(berkasDrive && isBerkasDriveRoute(url))) {
      throw new UpstreamError('Rute sumber Nimegami tidak didukung', { status: 400 });
    }
    let response: Response;
    try {
      response = await request(url, berkasDrive);
      /* Halaman streaming BerkasDrive sesekali membalas 5xx sesaat. Satu
         percobaan ulang menghindari episode kehilangan sumber direct-nya. */
      if (berkasDrive && (response.status >= 500 || response.status === 429)) {
        await response.body?.cancel();
        await new Promise((resolve) => setTimeout(resolve, 250));
        response = await request(url, berkasDrive);
      }
    } catch {
      throw new UpstreamError('Nimegami sedang tidak dapat dihubungi', { status: 502 });
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (!location) throw new UpstreamError('Pengalihan Nimegami tidak valid', { status: 502 });
      url = new URL(location, url);
      continue;
    }
    if (!response.ok) throw new UpstreamError('Nimegami gagal memuat halaman', { status: response.status });
    const html = await response.text();
    if (html.length > 10_000_000 || looksLikeChallengePage(html)) {
      throw new UpstreamError('Respons Nimegami tidak valid atau meminta verifikasi', { status: 502 });
    }
    return html;
  }
  throw new UpstreamError('Terlalu banyak pengalihan Nimegami', { status: 502 });
}

export function nimegamiSlug(url: string): string {
  const parsed = new URL(url, NIMEGAMI_BASE_URL);
  const slug = parsed.pathname.split('/').filter(Boolean);
  if (parsed.origin !== NIMEGAMI_BASE_URL || slug.length !== 1 || !/^[a-z0-9][a-z0-9-]{0,199}$/i.test(slug[0])) {
    throw new UpstreamError('Slug Nimegami tidak valid', { status: 400 });
  }
  return slug[0];
}

function baseAnime(id: string, title: string): MalzAnime {
  return {
    id, judul: title, sinonim: '', sinopsis: '', poster: '', cover: '', tipe: '', tahun: '',
    hari: '', status: '', genre: '', rating: '', views: '', favorit: '', studio: '', tayang: '', selesai: '',
  };
}

export function nimegamiCard(item: NimegamiCard): MalzAnime {
  return {
    ...baseAnime(nimegamiSlug(item.url), item.title),
    poster: item.originalThumbnail || item.thumbnail || '',
    cover: item.originalThumbnail || item.thumbnail || '',
    tipe: item.format || '',
    tahun: item.year || '',
    status: item.status || '',
    rating: item.rating == null ? '' : String(item.rating),
  };
}

export function getNimegamiCatalog(pageNumber = 1, sort = 'updated') {
  const number = Math.max(1, Math.trunc(pageNumber) || 1);
  const order = ['updated', 'popular', 'rating', 'title', 'newest'].includes(sort) ? sort : 'updated';
  return cached(`catalog:${order}:${number}`, 180, async () => {
    const path = `/anime/?sort=${order}${number > 1 ? `&page=${number}` : ''}`;
    const parsed = parseListing(await page(path), NIMEGAMI_BASE_URL);
    if (!parsed.items.length && number === 1) throw new UpstreamError('Katalog Nimegami kosong', { status: 502 });
    return { items: parsed.items.map(nimegamiCard), hasNextPage: Boolean(parsed.pagination.nextUrl), page: number };
  });
}

function titleFromSlug(slug: string): string {
  return slug.replace(/-sub-indo(?:-\d+)?$/, '').replace(/-/g, ' ');
}

async function sitemapSlugs(): Promise<string[]> {
  return cached('sitemap', 3600, async () => {
    const xml = await page('/sitemap.xml');
    const slugs = new Set<string>();
    for (const match of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) {
      try {
        const slug = nimegamiSlug(match[1]);
        if (/-sub-indo(?:-\d+)?$/.test(slug)) slugs.add(slug);
      } catch { /* Non-series sitemap entries. */ }
    }
    if (!slugs.size) throw new UpstreamError('Indeks Nimegami kosong', { status: 502 });
    return [...slugs];
  });
}

async function resolveSeriesSlug(input: string): Promise<string> {
  const clean = input.replace(/^samehadaku--/, '').replace(/^shd--/, '');
  nimegamiSlug(`/${clean}/`);
  if (/-sub-indo(?:-\d+)?$/.test(clean)) return clean;
  const key = normalizeTitle(clean.replace(/-\d+$/, '').replace(/-/g, ' '));
  const matches = (await sitemapSlugs()).filter((slug) => normalizeTitle(titleFromSlug(slug)) === key);
  if (matches.length !== 1) throw new UpstreamError('Judul lama belum ditemukan di Nimegami', { status: 404 });
  return matches[0];
}

export function mapNimegamiDetail(slug: string, data: NimegamiDetail): MalzDetailPayload {
  const metadata = data.metadata;
  const anime: MalzAnime = {
    ...baseAnime(slug, metadata.Judul || data.title.replace(/^Nonton\s+/i, '').replace(/\s+Episode\s+\d.*$/i, '').replace(/\s+Subtitle Indonesia$/i, '')),
    sinonim: [data.englishTitle, metadata['Judul alternatif']].filter(Boolean).join(', '),
    sinopsis: data.synopsis || '',
    poster: data.originalThumbnail || data.thumbnail || '',
    cover: data.banner || data.originalThumbnail || '',
    tipe: metadata.Tipe || '',
    tahun: (metadata.Musim || metadata['Mulai tayang'] || '').match(/(?:19|20)\d{2}/)?.[0] || '',
    status: metadata.Status || '',
    genre: data.genres.map((genre) => genre.name).join(','),
    rating: data.rating == null ? '' : String(data.rating),
    studio: metadata.Studio || '',
    tayang: metadata['Mulai tayang'] || '',
    selesai: metadata['Selesai tayang'] || '',
  };
  const byNumber = new Map<string, MalzEpisode>();
  for (const item of data.episodes) {
    const number = String(item.number);
    if (item.type !== 'episode' || !/^\d+(?:\.\d+)?$/.test(number)) continue;
    byNumber.set(number, {
      id: `${slug}#${number}`, id_anime: slug, episode: number,
      judul: item.title || `Episode ${number}`, views: '', tanggal: '', gambar: '',
    });
  }
  // Movie sources can describe a single feature without an episode number.
  if (!byNumber.size && /movie|film/i.test(metadata.Tipe || '') && data.iframeSources.some((source) => source.episode == null)) {
    byNumber.set('1', { id: `${slug}#1`, id_anime: slug, episode: '1', judul: data.title, views: '', tanggal: '', gambar: '' });
  }
  const episodes = [...byNumber.values()].sort((a, b) => Number(b.episode) - Number(a.episode));
  return {
    anime, episodes, episode_terakhir: episodes[0] || null, season: [],
    genre: data.genres.map((genre) => ({ id: genre.name, nama: genre.name, grup: 'genre' })),
  };
}

async function rawDetail(input: string) {
  const slug = await resolveSeriesSlug(input.trim());
  return cached(`detail:${slug}`, 300, async () => {
    const parsed = parseAnimeDetail(await page(`/${slug}/`), `${NIMEGAMI_BASE_URL}/${slug}/`);
    return { slug, parsed };
  });
}

export async function getNimegamiDetail(input: string): Promise<MalzDetailPayload> {
  const { slug, parsed } = await rawDetail(input);
  return mapNimegamiDetail(slug, parsed);
}

export async function getNimegamiBatch(input: string) {
  const { slug, parsed } = await rawDetail(input);
  const anime = mapNimegamiDetail(slug, parsed).anime;
  return {
    identity: {
      title: anime.judul,
      altTitles: [parsed.englishTitle || '', ...(parsed.metadata['Judul alternatif'] || '').split(',')],
      year: anime.tahun, type: anime.tipe,
    },
    boxes: nimegamiBatchBoxes(parsed),
  };
}

export async function findNimegamiBatchCandidates(identity: BatchIdentity): Promise<string[]> {
  const keys = batchTitleKeys(identity);
  const candidates = (await sitemapSlugs()).map((slug) => ({ slug, key: normalizeTitle(titleFromSlug(slug)) }));
  return candidates.filter(({ key }) => keys.some((target) => key === target ||
    (key.length >= 6 && key.split(' ').every((word) => target.split(' ').includes(word)))))
    .sort((a, b) => Number(keys.includes(b.key)) - Number(keys.includes(a.key)))
    .slice(0, 4).map(({ slug }) => slug);
}

/* Sebagian host mengunci halamannya lewat CSP `frame-ancestors`/X-Frame-Options
   ke nimegami.id saja, jadi di aplikasi mana pun iframe-nya selalu berakhir
   "ERR_BLOCKED_BY_RESPONSE". Untuk host seperti ini pemutar menawarkan tombol
   buka di browser, bukan iframe kosong. */
const FRAME_BLOCKED_HOSTS = new Set(['workers-anime.berkasdrive.com', 'desustream.net']);

function frameBlockedHost(host: string): boolean {
  return FRAME_BLOCKED_HOSTS.has(host.replace(/^www\./, ''));
}

/** Kebijakan bingkai dari header balasan; `null` kalau tidak bisa dipastikan. */
function framePolicy(headers: Headers): boolean | null {
  const xfo = (headers.get('x-frame-options') || '').toLowerCase();
  if (xfo.includes('deny') || xfo.includes('sameorigin')) return false;
  const csp = (headers.get('content-security-policy') || '').toLowerCase();
  const ancestors = /frame-ancestors([^;]*)/.exec(csp)?.[1];
  if (!ancestors) return null;
  return ancestors.includes('*') ? true : false;
}

export function nimegamiServers(data: NimegamiDetail, number: string): MalzServer[] {
  const links = new Set<string>();
  const movie = /movie|film/i.test(data.metadata.Tipe || '') && data.episodes.length === 0;
  return data.iframeSources.flatMap((source, index) => {
    if (source.episode != null && Number(source.episode) !== Number(number)) return [];
    if (source.episodeType && source.episodeType !== 'episode' && !(movie && source.episodeType === 'movie')) return [];
    if (source.episode == null && data.episodes.length > 1) return [];
    let url: URL;
    try { url = new URL(source.iframeUrl); } catch { return []; }
    if (url.protocol !== 'https:' || url.username || url.password || url.origin === NIMEGAMI_BASE_URL || links.has(url.href)) return [];
    // Only public embed links are eligible. Download and internal streaming routes stay out.
    links.add(url.href);
    return [{
      id: `nimegami-${index}`, nama: source.provider || url.hostname, tipe: 'embed',
      kualitas: source.quality || 'Embed', ukuran_mb: null, link: url.href,
      host: url.hostname, perlu_browser: true,
      format: frameBlockedHost(url.hostname) ? 'external' : 'iframe',
    }];
  });
}

/* Sumber embed Nimegami (Komikcast, HiAnime) berasal dari tautan pihak ketiga
   yang bisa hilang kapan saja. Halaman "video removed" tetap tampil sebagai
   iframe kosong di pemutar, jadi penonton melihat sumber yang tidak pernah
   bisa diputar. Pemeriksaan ringan di bawah menandai yang benar-benar mati. */
const DEAD_EMBED_MARKERS = [
  /video has left the building/i,
  /novideo\.mp4/i,
  /video (?:was |has been )?removed/i,
  /(?:file|video) (?:was |has been )?(?:removed|deleted|taken down)/i,
  /(?:this )?(?:video|file) is (?:no longer|not) available/i,
];
const PLAYER_MARKUP = /<video\b|jwplayer|videojs|hls\.js|\.m3u8|dplayer|plyr|player\.php/i;
const NESTED_FRAME = /<iframe[^>]+src=["']([^"']+)["']/i;

/**
 * Sebagian host hanya membungkus host lain dengan satu iframe (mis. desudrive
 * memuat yourupload). Ikuti satu tingkat lagi supaya tautan mati di dalamnya
 * ikut terdeteksi. `null` berarti tidak bisa dipastikan, dan sumbernya tetap
 * ditampilkan.
 */
async function embedIsDead(url: string, depth = 0): Promise<boolean | null> {
  if (!/^https:\/\//i.test(url)) return null;
  let response: Response;
  try {
    response = await fetch(url, {
      headers: {
        Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
        'User-Agent': 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
      },
      redirect: 'follow',
      cache: 'no-store',
      signal: AbortSignal.timeout(2500),
    });
  } catch {
    return null;
  }
  if (response.status === 404 || response.status === 410) {
    await response.body?.cancel();
    return true;
  }
  if (!response.ok) {
    await response.body?.cancel();
    return null;
  }
  if (!/html/i.test(response.headers.get('content-type') || '')) {
    await response.body?.cancel();
    return null;
  }
  /* Kebijakan bingkai hanya dipercaya dari balasan yang benar-benar berhasil;
     halaman 403 bisa saja milik bot-blocker, bukan halaman pemutarnya. */
  const policy = framePolicy(response.headers);
  if (policy !== null) rememberFrameVerdict(url, policy);
  let html: string;
  try { html = (await response.text()).slice(0, 200_000); } catch { return null; }
  if (DEAD_EMBED_MARKERS.some((marker) => marker.test(html))) return true;
  if (PLAYER_MARKUP.test(html)) return false;
  if (depth >= 1) return null;
  const nested = NESTED_FRAME.exec(html)?.[1];
  if (!nested) return /<iframe\b/i.test(html) ? null : true;
  try {
    return await embedIsDead(new URL(nested, url).toString(), depth + 1);
  } catch {
    return null;
  }
}

/* APK tidak punya Redis, jadi jawaban pemeriksaan embed disimpan di memori
   proses juga. Tanpa ini setiap episode memeriksa ulang semua embed dan daftar
   server baru muncul setelah pemeriksaan itu selesai. */
const embedVerdicts = new Map<string, { until: number; dead: boolean }>();
const frameVerdicts = new Map<string, { until: number; frameable: boolean }>();
const EMBED_TTL = 6 * 60 * 60 * 1000;
const EMBED_BUDGET = 900;

function rememberFrameVerdict(url: string, frameable: boolean) {
  if (frameVerdicts.size >= 400) frameVerdicts.delete(frameVerdicts.keys().next().value!);
  frameVerdicts.set(url, { until: Date.now() + EMBED_TTL, frameable });
}

function savedFrameVerdict(url: string): boolean | null {
  const hit = frameVerdicts.get(url);
  if (!hit) return null;
  if (hit.until <= Date.now()) { frameVerdicts.delete(url); return null; }
  return hit.frameable;
}

function savedEmbedVerdict(url: string): boolean | null {
  const hit = embedVerdicts.get(url);
  if (!hit) return null;
  if (hit.until <= Date.now()) { embedVerdicts.delete(url); return null; }
  return hit.dead;
}

async function embedIsDeadCached(url: string): Promise<boolean | null> {
  const known = savedEmbedVerdict(url);
  if (known !== null) return known;
  const result = await embedIsDead(url);
  /* Hanya jawaban pasti yang disimpan, supaya gangguan sesaat tidak membuat
     sumber sehat hilang selama berjam-jam. */
  if (result === null) return null;
  if (embedVerdicts.size >= 400) embedVerdicts.delete(embedVerdicts.keys().next().value!);
  embedVerdicts.set(url, { until: Date.now() + EMBED_TTL, dead: result });
  try { await kvSet(`nimegami:v1:embed:${url}`, JSON.stringify(result), 21600); } catch { /* Cache opsional. */ }
  return result;
}

async function embedServers(data: NimegamiDetail, number: string): Promise<MalzServer[]> {
  const servers = nimegamiServers(data, number);
  if (!servers.length) return servers;
  const checks = servers.map(async (server) => {
    const key = `nimegami:v1:embed:${server.link}`;
    try {
      const saved = await kvGet(key);
      if (saved) {
        const dead = JSON.parse(saved) as boolean;
        embedVerdicts.set(server.link, { until: Date.now() + EMBED_TTL, dead });
        return dead;
      }
    } catch { /* Cache opsional. */ }
    return embedIsDeadCached(server.link).catch(() => null);
  });
  /* Sumber embed hanya ditahan kalau pemeriksaannya sudah selesai. Menunggu
     semuanya membuat daftar server (termasuk BerkasDrive) tertahan sampai
     beberapa detik; sisa pemeriksaan berjalan di latar dan dipakai pada
     kunjungan berikutnya. */
  await Promise.race([Promise.all(checks), new Promise((resolve) => setTimeout(resolve, EMBED_BUDGET))]);
  return servers
    .filter((server) => savedEmbedVerdict(server.link) !== true)
    .map((server) => (savedFrameVerdict(server.link) === false && server.format !== 'external'
      ? { ...server, format: 'external' }
      : server));
}

export function berkasDriveStreamUrl(html: string): string {
  const raw = loadHtml(html)('[data-src][data-media-id]').attr('data-src');
  let url: URL;
  try { url = new URL(raw || ''); } catch {
    throw new UpstreamError('Tautan video BerkasDrive belum tersedia', { status: 502 });
  }
  if (url.protocol !== 'https:' || url.hostname !== 'stream-stor.berkasdrive.com' ||
      url.port || url.username || url.password || !/^\/v\/[A-Za-z0-9._-]+$/.test(url.pathname)) {
    throw new UpstreamError('Tautan video BerkasDrive tidak valid', { status: 502 });
  }
  return url.href;
}

async function berkasDriveServers(data: NimegamiDetail, slug: string, number: string): Promise<MalzServer[]> {
  const links = new Map<string, { url: string; quality: string; id: string }>();
  for (const source of data.downloads) {
    if (!/^BerkasDrive(?:\s|\(|$)/i.test(source.provider || '') || source.kind !== 'episode' ||
        source.episodeType !== 'episode' || Number(source.episode) !== Number(number) || !source.playUrl) continue;
    let url: URL;
    try { url = new URL(source.playUrl, NIMEGAMI_BASE_URL); } catch { continue; }
    const path = url.pathname.split('/');
    if (!isBerkasDriveRoute(url) || path[1] !== slug || Number(path[3]) !== Number(number)) continue;
    links.set(url.href, { url: url.href, quality: source.quality || 'Original', id: source.id || String(links.size) });
  }
  const resolved = await Promise.allSettled([...links.values()].slice(0, 6).map(async (source, position): Promise<MalzServer> => {
    /* Tautan stream stabil selama sesi menonton; 10 menit membuat pindah
       episode lalu kembali, atau memilih kualitas lain, tidak mengulang
       permintaan ke Nimegami. Kalau tautannya ternyata sudah tidak berlaku,
       proksi media membuang cache-nya sendiri. */
    const link = await cached(`berkasdrive:${slug}:${number}:${source.id}`, 600, async () =>
      berkasDriveStreamUrl(await page(source.url, true)));
    /* Kualitas pertama adalah yang langsung diputar, jadi ekornya disiapkan
       begitu tautannya ada, tanpa menunggu kualitas lain selesai. */
    if (position === 0) void prefetchMediaTail(link);
    return {
      id: `nimegami-berkasdrive-${source.id}`, nama: 'BerkasDrive', tipe: 'direct',
      kualitas: source.quality, ukuran_mb: null, link, host: 'stream-stor.berkasdrive.com',
      perlu_browser: false, format: 'mp4',
    };
  }));
  const servers = resolved.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []);
  /* Berkas BerkasDrive menaruh `moov` di akhir berkas. Siapkan ekornya sekarang
     selagi halaman masih dirender supaya pemutar tidak menunggu saat mulai. */
  if (servers.length) void prefetchMediaTail(servers[0].link);
  return servers;
}

export async function getNimegamiStream(episodeId: string): Promise<MalzStreamPayload> {
  return cached(`stream:${episodeId}`, 90, () => resolveNimegamiStream(episodeId));
}

async function resolveNimegamiStream(episodeId: string): Promise<MalzStreamPayload> {
  const separator = episodeId.lastIndexOf('#');
  const input = episodeId.slice(0, separator);
  const number = episodeId.slice(separator + 1);
  if (separator < 1 || !/^\d+(?:\.\d+)?$/.test(number)) throw new UpstreamError('ID episode Nimegami tidak valid', { status: 400 });
  const { slug, parsed } = await rawDetail(input);
  const detail = mapNimegamiDetail(slug, parsed);
  const index = detail.episodes.findIndex((item) => Number(item.episode) === Number(number));
  if (index < 0) throw new UpstreamError('Episode tidak ditemukan di Nimegami', { status: 404 });
  /* Sumber direct dan embed disiapkan bersamaan; sebelumnya embed baru
     diperiksa setelah semua halaman BerkasDrive selesai. */
  const [direct, embeds] = await Promise.all([
    berkasDriveServers(parsed, slug, number),
    embedServers(parsed, number),
  ]);
  const servers = [...direct, ...embeds];
  return { episode: detail.episodes[index], berikutnya: detail.episodes[index - 1] || null, servers, videoTersedia: servers.length > 0 };
}

export async function searchNimegami(query: string, pageNumber = 0): Promise<MalzAnime[]> {
  const terms = normalizeTitle(query).split(' ').filter(Boolean);
  if (!terms.length) return [];
  // Search the public sitemap locally. The source's blocked query routes are never requested.
  const matches = (await sitemapSlugs())
    .map((slug) => ({ slug, title: normalizeTitle(titleFromSlug(slug)) }))
    .filter((item) => terms.every((term) => item.title.includes(term)))
    .sort((a, b) => Number(b.title === terms.join(' ')) - Number(a.title === terms.join(' ')) || a.title.localeCompare(b.title));
  const start = Math.max(0, Math.trunc(pageNumber) || 0) * NIMEGAMI_SEARCH_PAGE_SIZE;
  const selected = matches.slice(start, start + NIMEGAMI_SEARCH_PAGE_SIZE);
  const results: MalzAnime[] = [];
  for (let offset = 0; offset < selected.length; offset += 4) {
    const group = await Promise.allSettled(selected.slice(offset, offset + 4).map(async ({ slug }) => (await getNimegamiDetail(slug)).anime));
    for (const result of group) if (result.status === 'fulfilled') results.push(result.value);
  }
  return results;
}
