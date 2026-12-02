import * as cheerio from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import type { AnyNode } from 'domhandler';
import type {
  AnimeCardItem,
  AnimeDetail,
  DownloadBox,
  DownloadLink,
  DownloadQuality,
  EpisodeData,
  EpisodeNavLink,
  EpisodeSummary,
  GenreRef,
  LinkKind,
  MirrorServer,
  PaginationInfo,
  QuickSearchItem,
} from './scraper/types';
import {
  UpstreamError,
  cleanAnimeTitle,
  looksLikeChallengePage,
} from './scraper/utils';

export const ANIMASU_BASE_URL = (
  process.env.ANIMASU_BASE_URL || 'https://animasu.love'
).replace(/\/+$/, '');

const ANIMASU_HOST = (() => {
  try {
    return new URL(ANIMASU_BASE_URL).hostname.toLowerCase();
  } catch {
    return 'animasu.love';
  }
})();

const TRANSLATE_PROXY_HOST = `${ANIMASU_HOST.replace(/\./g, '-')}.translate.goog`;

const USER_AGENTS = [
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
];

export const ANIMASU_ANIME_SLUG_PATTERN = /^animasu-(?!ep-)([a-z0-9][a-z0-9-]*)$/i;
export const ANIMASU_EPISODE_SLUG_PATTERN = /^animasu-ep-([a-z0-9][a-z0-9-]*)$/i;

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function animasuAnimeSlug(rawSlug: string): string {
  const clean = rawSlug
    .trim()
    .replace(/^animasu-(?:ep-)?/i, '')
    .replace(/^\/+|\/+$/g, '')
    .toLowerCase();
  return `animasu-${clean}`;
}

export function animasuEpisodeSlug(rawSlug: string): string {
  const clean = rawSlug
    .trim()
    .replace(/^animasu-(?:ep-)?/i, '')
    .replace(/^\/+|\/+$/g, '')
    .toLowerCase();
  return `animasu-ep-${clean}`;
}

export function animasuAnimeIdFromSlug(slug: string): string | null {
  const match = safeDecode(slug).match(ANIMASU_ANIME_SLUG_PATTERN);
  return match ? match[1] : null;
}

export function animasuEpisodeIdFromSlug(slug: string): string | null {
  const match = safeDecode(slug).match(ANIMASU_EPISODE_SLUG_PATTERN);
  return match ? match[1] : null;
}

/**
 * Mengembalikan URL hasil proksi Google Translate (*.translate.goog) kembali ke
 * domain asli Animasu agar slug dan tautan tetap konsisten.
 */
function unwrapTranslateProxyUrl(parsed: URL): URL {
  if (parsed.hostname.toLowerCase() !== TRANSLATE_PROXY_HOST) return parsed;
  const restored = new URL(parsed.toString());
  restored.hostname = ANIMASU_HOST;
  restored.protocol = 'https:';
  restored.searchParams.delete('_x_tr_sl');
  restored.searchParams.delete('_x_tr_tl');
  restored.searchParams.delete('_x_tr_hl');
  restored.searchParams.delete('_x_tr_pto');
  return restored;
}

function toTranslateProxyUrl(target: URL): URL {
  const proxied = new URL(target.toString());
  proxied.protocol = 'https:';
  proxied.hostname = TRANSLATE_PROXY_HOST;
  proxied.searchParams.set('_x_tr_sl', 'id');
  proxied.searchParams.set('_x_tr_tl', 'id');
  proxied.searchParams.set('_x_tr_hl', 'id');
  return proxied;
}

function normalizeAnimasuUrl(href: string | null | undefined): string | null {
  if (!href) return null;
  const trimmed = href.trim();
  if (!trimmed || trimmed.startsWith('javascript:') || trimmed.startsWith('#')) {
    return null;
  }
  try {
    const resolved = trimmed.startsWith('//')
      ? new URL(`https:${trimmed}`)
      : new URL(trimmed, `${ANIMASU_BASE_URL}/`);
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return null;
    return unwrapTranslateProxyUrl(resolved).toString();
  } catch {
    return null;
  }
}

function validateAnimasuTargetUrl(href: string | null | undefined): URL {
  const normalized = normalizeAnimasuUrl(href);
  if (!normalized) {
    throw new UpstreamError('URL Animasu tidak valid', { status: 400 });
  }
  const parsed = new URL(normalized);
  const host = parsed.hostname.toLowerCase();
  if (
    host !== ANIMASU_HOST &&
    host !== `www.${ANIMASU_HOST}` &&
    host !== TRANSLATE_PROXY_HOST
  ) {
    throw new UpstreamError('Host target Animasu tidak diizinkan', {
      status: 400,
      url: parsed.toString(),
    });
  }
  return parsed;
}

function extractRawSlug(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const pathname = new URL(url, `${ANIMASU_BASE_URL}/`).pathname.replace(/^\/+|\/+$/g, '');
    const parts = pathname.split('/').filter(Boolean);
    if (!parts.length) return null;
    return safeDecode(parts[parts.length - 1]).toLowerCase();
  } catch {
    return url.replace(/^\/+|\/+$/g, '').toLowerCase() || null;
  }
}

function inferAnimasuKind(url: string | null | undefined): LinkKind {
  if (!url) return 'anime';
  try {
    const pathname = new URL(url, `${ANIMASU_BASE_URL}/`).pathname.toLowerCase();
    if (pathname.startsWith('/anime/')) return 'anime';
    if (pathname.startsWith('/nonton-') || /-episode-\d+/i.test(pathname)) return 'episode';
  } catch {
    if (url.includes('/anime/')) return 'anime';
  }
  return 'episode';
}

/**
 * Mendeteksi halaman blokir WAF/anti-bot ("Request blocked", Cloudflare,
 * Imunify360, Sucuri, Wordfence) meskipun server membalas HTTP 200 atau 403.
 */
export function isAnimasuBlockedResponse(body: string, status = 200): boolean {
  if (looksLikeChallengePage(body)) return true;
  const sample = body.slice(0, 8192).toLowerCase();
  if (
    sample.includes('request blocked') ||
    sample.includes('access denied') ||
    sample.includes('you have been blocked') ||
    sample.includes('sorry, you have been blocked') ||
    sample.includes('imunify360') ||
    sample.includes('bot-protection') ||
    sample.includes('sucuri website firewall') ||
    sample.includes('generated by wordfence') ||
    sample.includes('error 1020')
  ) {
    return true;
  }
  if ((status === 403 || status === 429 || status === 503) && body.trim().length < 2048) {
    return true;
  }
  return false;
}

interface CacheEntry {
  body: string;
  url: string;
  expiresAt: number;
}

const CACHE_MAX = 180;
const htmlCache = new Map<string, CacheEntry>();
const inflightRequests = new Map<string, Promise<{ body: string; url: string }>>();

let lastRequestAt = 0;
const MIN_REQUEST_GAP_MS = 250;

function readCache(key: string): CacheEntry | null {
  const hit = htmlCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    htmlCache.delete(key);
    return null;
  }
  return hit;
}

function writeCache(key: string, entry: CacheEntry): void {
  if (htmlCache.size >= CACHE_MAX) {
    const oldest = htmlCache.keys().next().value;
    if (oldest) htmlCache.delete(oldest);
  }
  htmlCache.set(key, entry);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function paceRequests(): Promise<void> {
  const now = Date.now();
  const wait = lastRequestAt + MIN_REQUEST_GAP_MS - now;
  lastRequestAt = Math.max(now, lastRequestAt + MIN_REQUEST_GAP_MS);
  if (wait > 0) await sleep(wait);
}

function buildBrowserHeaders(attempt: number, referer: string): Record<string, string> {
  const ua = USER_AGENTS[attempt % USER_AGENTS.length];
  const isMobile = ua.includes('Android');
  return {
    'User-Agent': ua,
    Accept:
      'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
    'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
    'Cache-Control': 'no-cache',
    Pragma: 'no-cache',
    Referer: referer,
    'Upgrade-Insecure-Requests': '1',
    'Sec-Fetch-Dest': 'document',
    'Sec-Fetch-Mode': 'navigate',
    'Sec-Fetch-Site': 'same-origin',
    'Sec-Fetch-User': '?1',
    'sec-ch-ua-mobile': isMobile ? '?1' : '?0',
    'sec-ch-ua-platform': isMobile ? '"Android"' : '"Windows"',
  };
}

async function attemptFetchHtml(
  requestUrl: URL,
  attempt: number,
  revalidate: number
): Promise<{ ok: boolean; status: number; body: string; finalUrl: string; blocked: boolean }> {
  await paceRequests();
  const referer =
    requestUrl.hostname === TRANSLATE_PROXY_HOST
      ? `https://${TRANSLATE_PROXY_HOST}/`
      : `${ANIMASU_BASE_URL}/`;

  const res = await fetch(requestUrl.toString(), {
    headers: buildBrowserHeaders(attempt, referer),
    redirect: 'follow',
    signal: AbortSignal.timeout(15000),
    next: revalidate > 0 ? { revalidate } : { revalidate: 0 },
  });

  const body = await res.text();
  const blocked = isAnimasuBlockedResponse(body, res.status);
  const finalUrl = normalizeAnimasuUrl(res.url) || requestUrl.toString();

  return {
    ok: res.ok && !blocked && body.trim().length > 0,
    status: res.status,
    body,
    finalUrl,
    blocked,
  };
}

async function fetchAnimasuHtml(
  pathOrUrl: string,
  revalidate = 300
): Promise<{ $: CheerioAPI; url: string }> {
  const targetUrl = validateAnimasuTargetUrl(pathOrUrl);
  const cacheKey = targetUrl.toString();

  if (revalidate > 0) {
    const cached = readCache(cacheKey);
    if (cached) {
      return { $: cheerio.load(cached.body), url: cached.url };
    }
  }

  const existingInflight = inflightRequests.get(cacheKey);
  if (existingInflight) {
    const shared = await existingInflight;
    return { $: cheerio.load(shared.body), url: shared.url };
  }

  const task = (async (): Promise<{ body: string; url: string }> => {
    let lastStatus = 502;
    let wasBlocked = false;

    // 1. Percobaan langsung ke domain utama (maks 2 kali dengan jeda & rotasi header)
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (attempt > 0) await sleep(450 * attempt);
      try {
        const res = await attemptFetchHtml(targetUrl, attempt, revalidate);
        lastStatus = res.status;
        wasBlocked = res.blocked;
        if (res.ok) {
          if (revalidate > 0) {
            writeCache(cacheKey, {
              body: res.body,
              url: res.finalUrl,
              expiresAt: Date.now() + revalidate * 1000,
            });
          }
          return { body: res.body, url: res.finalUrl };
        }
        // Jika 404 asli (bukan blokir WAF), langsung berhenti tanpa buang waktu retry
        if (res.status === 404 && !res.blocked) {
          throw new UpstreamError('Halaman tidak ditemukan di Animasu', {
            status: 404,
            url: cacheKey,
          });
        }
      } catch (err) {
        if (err instanceof UpstreamError && err.isNotFound) throw err;
      }
    }

    // 2. Fallback otomatis lewat proksi Google Translate jika origin membalas "Request blocked" / 403
    if (targetUrl.hostname.toLowerCase() !== TRANSLATE_PROXY_HOST) {
      try {
        const proxyUrl = toTranslateProxyUrl(targetUrl);
        const proxyRes = await attemptFetchHtml(proxyUrl, 1, revalidate);
        if (proxyRes.ok) {
          if (revalidate > 0) {
            writeCache(cacheKey, {
              body: proxyRes.body,
              url: cacheKey,
              expiresAt: Date.now() + revalidate * 1000,
            });
          }
          return { body: proxyRes.body, url: cacheKey };
        }
        if (proxyRes.blocked) wasBlocked = true;
      } catch {
        // Abaikan kegagalan proksi cadangan dan lempar error terstruktur di bawah
      }
    }

    if (wasBlocked) {
      throw new UpstreamError(
        'Animasu memblokir permintaan sementara (Request blocked / WAF). Coba lagi beberapa saat lagi.',
        { status: 503, url: cacheKey }
      );
    }

    throw new UpstreamError(`Animasu membalas HTTP ${lastStatus}`, {
      status: lastStatus,
      url: cacheKey,
    });
  })().finally(() => {
    inflightRequests.delete(cacheKey);
  });

  inflightRequests.set(cacheKey, task);
  const resolved = await task;
  return { $: cheerio.load(resolved.body), url: resolved.url };
}

function parsePoster($: CheerioAPI, container: AnyNode | string): string | null {
  const root = $(container);
  const img = root.find('img').not('noscript img').first();
  const candidates = [
    img.attr('data-src'),
    img.attr('data-lazy-src'),
    img.attr('data-original'),
    img.attr('src'),
  ];
  for (const candidate of candidates) {
    if (candidate && !candidate.startsWith('data:image/')) {
      const normalized = normalizeAnimasuUrl(candidate);
      if (normalized) return normalized;
    }
  }
  const noscriptHtml = root.find('noscript').first().html();
  if (noscriptHtml) {
    const $ns = cheerio.load(noscriptHtml);
    const nsSrc = $ns('img').attr('src');
    if (nsSrc) return normalizeAnimasuUrl(nsSrc);
  }
  return null;
}

export function parseAnimasuCards($: CheerioAPI): AnimeCardItem[] {
  const seen = new Set<string>();
  const items: AnimeCardItem[] = [];

  $('.listupd article, .bs .bsx').each((_, node) => {
    const $node = $(node);
    const $a = $node.is('a') ? $node : $node.find('.bsx > a, a[href]').first();
    const url = normalizeAnimasuUrl($a.attr('href'));
    if (!url || seen.has(url)) return;

    const pathname = (() => {
      try {
        return new URL(url).pathname.replace(/\/+$/, '');
      } catch {
        return '';
      }
    })();
    if (!pathname || pathname === '/anime' || pathname === '/daftar-anime') return;
    seen.add(url);

    const rawSlug = extractRawSlug(url);
    if (!rawSlug) return;

    const kind = inferAnimasuKind(url);
    const titleFromBadge =
      $node.find('.tt').clone().children().remove().end().text().trim() ||
      $node.find('.eggtitle').first().text().trim();
    const rawTitle = (
      titleFromBadge ||
      $a.attr('title') ||
      $node.find('img').first().attr('alt') ||
      ''
    )
      .replace(/^Nonton Anime\s+/i, '')
      .trim();

    if (!rawTitle) return;

    const episodeText =
      $node.find('.eggepisode, .bt .epx, .epx').first().text().trim() || null;
    const epMatch = episodeText ? episodeText.match(/(\d+(?:\.\d+)?)/) : null;
    const type = $node.find('.eggtype, .typez').first().text().trim() || null;
    const status = $node.find('.status').first().text().trim() || null;
    const sub = $node.find('.sb').first().text().trim() || 'Sub';
    const isHot = $node.find('.hotbadge').length > 0;
    const poster = parsePoster($, node);
    const cleaned = cleanAnimeTitle(rawTitle) || rawTitle;

    items.push({
      postId: $a.attr('rel') || rawSlug,
      title: cleaned,
      seriesTitle: cleaned,
      slug: kind === 'episode' ? animasuEpisodeSlug(rawSlug) : animasuAnimeSlug(rawSlug),
      url,
      kind,
      poster,
      type,
      status,
      sub,
      episode: episodeText,
      episodeNumber: epMatch ? Number.parseFloat(epMatch[1]) : null,
      isHot,
      source: 'animasu',
      isBatch: /^batch/i.test(rawTitle),
    });
  });

  return items;
}

export function parseAnimasuPagination($: CheerioAPI, currentPage = 1): PaginationInfo {
  const nextHref = $('.hpage a.r, .pagination a.next, a.next.page-numbers').first().attr('href') || null;
  const prevHref = $('.hpage a.l, .pagination a.prev, a.prev.page-numbers').first().attr('href') || null;

  let totalPages: number | null = null;
  $('.pagination .page-numbers').each((_, el) => {
    const n = Number.parseInt($(el).text().trim(), 10);
    if (!Number.isNaN(n) && (totalPages === null || n > totalPages)) {
      totalPages = n;
    }
  });

  return {
    currentPage,
    totalPages,
    hasNextPage: Boolean(nextHref),
    hasPrevPage: Boolean(prevHref) || currentPage > 1,
    nextPage: nextHref ? currentPage + 1 : null,
    prevPage: currentPage > 1 ? currentPage - 1 : null,
  };
}

export async function getAnimasuHome(page = 1): Promise<AnimeCardItem[]> {
  const safePage = Math.max(1, Math.trunc(page) || 1);
  const path = safePage === 1 ? '/' : `/page/${safePage}/`;
  const { $ } = await fetchAnimasuHtml(path, 300);
  return parseAnimasuCards($);
}

export async function getAnimasuCatalog(page = 1): Promise<AnimeCardItem[]> {
  const safePage = Math.max(1, Math.trunc(page) || 1);
  const path = safePage === 1 ? '/anime/' : `/anime/?page=${safePage}`;
  const { $ } = await fetchAnimasuHtml(path, 300);
  const cards = parseAnimasuCards($);
  if (cards.length > 0 || safePage === 1) return cards;
  const fallback = await fetchAnimasuHtml(`/anime/page/${safePage}/`, 300);
  return parseAnimasuCards(fallback.$);
}

export async function searchAnimasu(query: string, page = 1): Promise<AnimeCardItem[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const safePage = Math.max(1, Math.trunc(page) || 1);
  const path =
    safePage === 1
      ? `/?s=${encodeURIComponent(trimmed)}`
      : `/page/${safePage}/?s=${encodeURIComponent(trimmed)}`;
  const { $ } = await fetchAnimasuHtml(path, 120);
  return parseAnimasuCards($);
}

export function animasuToQuickItem(card: AnimeCardItem): QuickSearchItem {
  return {
    postId: card.postId || card.slug || card.title,
    title: card.title,
    slug: card.slug,
    url: card.url,
    kind: card.kind,
    poster: card.poster,
    genres: card.genres || [],
    type: card.type,
    latestEpisode: card.episode,
    sub: card.sub,
    source: 'animasu',
    isBatch: card.isBatch,
    altTitles: card.altTitles,
  };
}

export async function searchAnimasuQuick(query: string): Promise<QuickSearchItem[]> {
  const cards = await searchAnimasu(query, 1);
  return cards.map(animasuToQuickItem);
}

function parseAnimasuDownloads($: CheerioAPI): DownloadBox[] {
  const boxes: DownloadBox[] = [];

  $('.soraddlx').each((_, box) => {
    const title = $(box).find('.sorattlx h3, .sorattlx').first().text().trim();
    const qualities: DownloadQuality[] = [];

    $(box)
      .find('.soraurlx')
      .each((_, row) => {
        const quality = $(row).find('strong').first().text().trim();
        const links: DownloadLink[] = [];

        $(row)
          .find('a')
          .each((_, a) => {
            const host = $(a).text().trim();
            const href = normalizeAnimasuUrl($(a).attr('href'));
            if (href) {
              links.push({ host: host || 'Download', url: href });
            }
          });

        if (quality || links.length) {
          qualities.push({ quality: quality || 'Unknown', links });
        }
      });

    if (title || qualities.length) {
      boxes.push({ title: title || 'Unduh Episode', qualities });
    }
  });

  return boxes;
}

export async function getAnimasuDetail(slugOrUrl: string): Promise<AnimeDetail> {
  const rawId = animasuAnimeIdFromSlug(slugOrUrl) || slugOrUrl;
  const targetUrl = rawId.startsWith('http')
    ? rawId
    : `${ANIMASU_BASE_URL}/anime/${encodeURIComponent(
        safeDecode(rawId).replace(/^\/+|\/+$/g, '').replace(/^anime\//i, '')
      )}/`;

  const { $, url } = await fetchAnimasuHtml(targetUrl, 300);

  const rawTitle =
    $('h1.entry-title, .infox h1').first().text().trim() ||
    extractRawSlug(url) ||
    'Anime';
  const title = cleanAnimeTitle(rawTitle) || rawTitle;
  const altTitle = $('.alter, .mindesc').first().text().trim() || null;
  const rating =
    $('.rating strong').first().text().replace(/Rating/i, '').trim() || null;
  const poster = parsePoster($, '.thumb, .ime');
  const synopsis =
    $('.entry-content[itemprop="description"], .synp .entry-content, .entry-content p')
      .first()
      .text()
      .trim() || null;

  const info: Record<string, string> = {};
  $('.infox .spe span').each((_, span) => {
    const fullText = $(span).text().trim();
    const colonIdx = fullText.indexOf(':');
    if (colonIdx !== -1) {
      const key = fullText.slice(0, colonIdx).trim();
      const val = fullText.slice(colonIdx + 1).trim();
      if (key && val) info[key] = val;
    }
  });

  const genres: GenreRef[] = [];
  $(".genxed a, .spe a[rel='tag']").each((_, a) => {
    const gUrl = normalizeAnimasuUrl($(a).attr('href'));
    const name = $(a).text().trim();
    if (name) {
      genres.push({
        name,
        slug: extractRawSlug(gUrl),
        url: gUrl,
      });
    }
  });

  const seenEp = new Set<string>();
  const episodes: EpisodeSummary[] = [];

  $('.eplister ul li, #daftarepisode li, .episodelist ul li').each((_, li) => {
    const $li = $(li);
    const $a = $li.find('a').first();
    const epUrl = normalizeAnimasuUrl($a.attr('href'));
    if (!epUrl || seenEp.has(epUrl)) return;
    seenEp.add(epUrl);

    const rawEpSlug = extractRawSlug(epUrl);
    if (!rawEpSlug) return;

    const epSlugMatch = rawEpSlug.match(/episode-(\d+(?:\.\d+)?)/i);
    const number =
      $li.find('.epl-num').text().trim() ||
      (epSlugMatch ? epSlugMatch[1] : null);

    let epTitle =
      $li.find('.epl-title').text().trim() ||
      $a.text().replace(/\s+/g, ' ').trim();
    if (!epTitle || /^(tonton|watch)$/i.test(epTitle)) {
      epTitle = number ? `Episode ${number}` : rawEpSlug.replace(/-/g, ' ');
    }
    const date = $li.find('.epl-date, .date').text().trim() || null;

    episodes.push({
      number,
      title: epTitle,
      date,
      slug: animasuEpisodeSlug(rawEpSlug),
      url: epUrl,
    });
  });

  const batchDownloads = parseAnimasuDownloads($);
  const recommendations = parseAnimasuCards($).filter((card) => card.url !== url);
  const canonicalSlug = extractRawSlug(url);

  return {
    title,
    altTitle,
    slug: canonicalSlug ? animasuAnimeSlug(canonicalSlug) : null,
    url,
    poster,
    rating,
    synopsis,
    info,
    genres,
    totalEpisodes: episodes.length,
    episodes,
    batchDownloads,
    recommendations,
  };
}

export function decodeAnimasuMirrorOption(
  name: string,
  encodedValue: string
): MirrorServer {
  const cleanName = name.trim() || 'Mirror';
  const raw = encodedValue.trim();
  if (!raw) {
    return {
      name: cleanName,
      available: false,
      type: 'unavailable',
      url: null,
      message: 'Server tidak tersedia',
    };
  }

  let decoded = raw;
  if (!/^https?:\/\//i.test(raw) && !raw.startsWith('//') && !raw.startsWith('<')) {
    try {
      const candidate = Buffer.from(raw, 'base64').toString('utf8').trim();
      if (candidate) decoded = candidate;
    } catch {
      decoded = raw;
    }
  }

  if (/^https?:\/\//i.test(decoded) || decoded.startsWith('//')) {
    const directUrl = normalizeAnimasuUrl(decoded);
    if (directUrl) {
      const isHls = /\.m3u8(\?|$)/i.test(directUrl);
      const isDirectFile = /\.(mp4|webm|mkv)(\?|$)/i.test(directUrl);
      return {
        name: cleanName,
        available: true,
        type: isHls ? 'hls' : isDirectFile ? 'video' : 'iframe',
        url: directUrl,
      };
    }
  }

  const $m = cheerio.load(decoded);
  const iframeSrc = normalizeAnimasuUrl(
    $m('iframe').attr('src') || $m('iframe').attr('data-src')
  );
  if (iframeSrc) {
    return {
      name: cleanName,
      available: true,
      type: 'iframe',
      url: iframeSrc,
    };
  }

  const videoSrc = normalizeAnimasuUrl(
    $m('video source').attr('src') || $m('video').attr('src')
  );
  if (videoSrc) {
    const isHls = /\.m3u8(\?|$)/i.test(videoSrc);
    return {
      name: cleanName,
      available: true,
      type: isHls ? 'hls' : 'video',
      url: videoSrc,
    };
  }

  const msg = $m.text().trim() || 'Server tidak tersedia';
  return {
    name: cleanName,
    available: false,
    type: 'unavailable',
    url: null,
    message: msg,
  };
}

export async function getAnimasuEpisode(slugOrUrl: string): Promise<EpisodeData> {
  const rawId = animasuEpisodeIdFromSlug(slugOrUrl) || slugOrUrl;
  const targetUrl = rawId.startsWith('http')
    ? rawId
    : `${ANIMASU_BASE_URL}/${encodeURIComponent(
        safeDecode(rawId).replace(/^\/+|\/+$/g, '')
      )}/`;

  const { $, url } = await fetchAnimasuHtml(targetUrl, 120);

  const title = $('h1.entry-title, .infox h1').first().text().trim();
  const defaultEmbed = normalizeAnimasuUrl(
    $('#embed_holder iframe, #pembed iframe, .player-embed iframe')
      .first()
      .attr('src') ||
      $('#embed_holder iframe, #pembed iframe, .player-embed iframe')
        .first()
        .attr('data-src')
  );

  const servers: MirrorServer[] = [];
  $('select.mirror option, .mirror option').each((_, opt) => {
    const name = $(opt).text().trim();
    const val = $(opt).attr('value')?.trim();
    if (!val) return;
    servers.push(decodeAnimasuMirrorOption(name, val));
  });

  if (servers.length === 0 && defaultEmbed) {
    servers.push({
      name: 'Default Server',
      available: true,
      type: /\.m3u8(\?|$)/i.test(defaultEmbed) ? 'hls' : 'iframe',
      url: defaultEmbed,
    });
  }

  const downloads = parseAnimasuDownloads($);

  const nav: {
    prev: EpisodeNavLink | null;
    all: EpisodeNavLink | null;
    next: EpisodeNavLink | null;
  } = { prev: null, all: null, next: null };

  $('.naveps a').each((_, a) => {
    const href = normalizeAnimasuUrl($(a).attr('href'));
    const txt = $(a).text().trim().toLowerCase();
    if (!href) return;

    const rawNavSlug = extractRawSlug(href);
    const isSeries = href.includes('/anime/');
    const item: EpisodeNavLink = {
      title: $(a).text().trim(),
      slug: rawNavSlug
        ? isSeries
          ? animasuAnimeSlug(rawNavSlug)
          : animasuEpisodeSlug(rawNavSlug)
        : null,
      url: href,
    };

    if (txt.includes('prev') || $(a).attr('rel') === 'prev') {
      nav.prev = item;
    } else if (txt.includes('next') || $(a).attr('rel') === 'next') {
      nav.next = item;
    } else if (txt.includes('semua') || isSeries) {
      nav.all = item;
    }
  });

  const seriesLink = $(
    '.headpost a[href*="/anime/"], .detpost a[href*="/anime/"], .breadcrumb a[href*="/anime/"]'
  ).first();
  const seriesUrl = normalizeAnimasuUrl(seriesLink.attr('href')) || nav.all?.url || null;
  const rawSeriesSlug = extractRawSlug(seriesUrl);
  const canonicalSlug = extractRawSlug(url);

  return {
    title,
    slug: canonicalSlug ? animasuEpisodeSlug(canonicalSlug) : null,
    url,
    series: seriesUrl
      ? {
          title: seriesLink.text().trim() || null,
          slug: rawSeriesSlug ? animasuAnimeSlug(rawSeriesSlug) : null,
          url: seriesUrl,
        }
      : null,
    defaultEmbed,
    servers,
    downloads,
    navigation: nav,
  };
}

export async function getAnimasuStreams(slugOrUrl: string): Promise<MirrorServer[]> {
  const episode = await getAnimasuEpisode(slugOrUrl);
  return episode.servers.filter((server) => server.available && Boolean(server.url));
}
