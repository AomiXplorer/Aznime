// lib/scraper/otakudesu.ts
// Modul scraper Otakudesu bersih (tanpa iklan/popup/safelink) untuk Aznime
import * as cheerio from 'cheerio';
import type { Element } from 'domhandler';
import type {
  AnimeCardItem,
  AnimeDetail,
  DownloadBox,
  DownloadLink,
  DownloadQuality,
  EpisodeData,
  EpisodeNavLink,
  EpisodeSummary,
  MirrorServer,
  QuickSearchItem,
} from './types';
import { UpstreamError } from './utils';

export const OTAKUDESU_BASE_URL = (
  process.env.OTAKUDESU_BASE_URL || 'https://otakudesu.blog'
).replace(/\/+$/, '');

const ONGOING_URL = `${OTAKUDESU_BASE_URL}/ongoing-anime/`;
const COMPLETED_URL = `${OTAKUDESU_BASE_URL}/complete-anime/`;
const AJAX_URL = `${OTAKUDESU_BASE_URL}/wp-admin/admin-ajax.php`;

const NONCE_ACTION = '2a3505c93b0035d3f455df82bf976b84';
const EMBED_ACTION = 'aa1208d27f29ca340c92c66d1926f13f';

export const OTAKUDESU_ANIME_PREFIX = 'otakudesu-';
export const OTAKUDESU_EPISODE_PREFIX = 'otakudesu-ep-';

const DEFAULT_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  Referer: `${OTAKUDESU_BASE_URL}/`,
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
};

const AD_DOMAIN_BLACKLIST = [
  'popads.net',
  'popcash.net',
  'propellerads.com',
  'adsterra.com',
  'highperformanceformat.com',
  'profitablecpmrate.com',
  'onclickalgo.com',
  'exoclick.com',
  'juicyads.com',
  'mgid.com',
  'histats.com',
  'ouo.io',
  'ouo.press',
  'bit.ly',
  'tinyurl.com',
  'safelinku.com',
  'shrinkme.io',
  'exe.io',
  'adf.ly',
  'shopee.co.id',
  's.shopee.co.id',
  'tokopedia.com',
  'lazada.co.id',
];

const memoryCache = new Map<string, { expiresAt: number; value: unknown }>();
const inflight = new Map<string, Promise<unknown>>();

async function withCache<T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const cached = memoryCache.get(key);
  if (cached && cached.expiresAt > now) {
    return cached.value as T;
  }

  const running = inflight.get(key);
  if (running) return running as Promise<T>;

  const task = loader()
    .then((value) => {
      memoryCache.set(key, { expiresAt: Date.now() + ttlMs, value });
      return value;
    })
    .finally(() => {
      inflight.delete(key);
    });

  inflight.set(key, task);
  return task;
}

export function isCleanUrl(rawUrl?: string | null): boolean {
  if (!rawUrl) return false;
  let url = rawUrl.trim();
  if (/^(javascript:|mailto:|#|data:)/i.test(url)) return false;
  if (url.startsWith('//')) url = `https:${url}`;

  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (
      AD_DOMAIN_BLACKLIST.some(
        (bad) => host === bad || host.endsWith(`.${bad}`)
      )
    ) {
      return false;
    }
    if (/(ads\.|adserver|popunder|clickunder|tracker|banner)/i.test(url)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function loadCleanDom(html: string) {
  const $ = cheerio.load(html);
  $(
    'script, style, noscript, ins, [class*="iklan"], [id*="iklan"], [class*="ads"], [id*="ads"], [class*="banner"], [id*="banner"], [class*="popup"], [id*="popup"], [class*="overlay"], [class*="floating"]'
  ).remove();

  $('*').each((_, el) => {
    const attribs = (el as Element).attribs || {};
    for (const key of Object.keys(attribs)) {
      if (key.toLowerCase().startsWith('on')) {
        $(el).removeAttr(key);
      }
    }
  });
  return $;
}

export function extractCleanIframeSrc(rawHtml: string): string | null {
  const $ = loadCleanDom(rawHtml);
  let src =
    $('iframe').first().attr('src') ||
    $('iframe').first().attr('data-src') ||
    '';
  src = src.trim();
  if (src.startsWith('//')) src = `https:${src}`;
  return isCleanUrl(src) ? src : null;
}

export function isOtakudesuAnimeSlug(slug: string): boolean {
  const decoded = decodeURIComponent(slug).toLowerCase();
  return (
    decoded.startsWith(OTAKUDESU_ANIME_PREFIX) &&
    !decoded.startsWith(OTAKUDESU_EPISODE_PREFIX)
  );
}

export function isOtakudesuEpisodeSlug(slug: string): boolean {
  return decodeURIComponent(slug).toLowerCase().startsWith(OTAKUDESU_EPISODE_PREFIX);
}

export function extractRawOtakudesuSlug(prefixedSlug: string): string {
  const decoded = decodeURIComponent(prefixedSlug);
  if (decoded.toLowerCase().startsWith(OTAKUDESU_EPISODE_PREFIX)) {
    return decoded.slice(OTAKUDESU_EPISODE_PREFIX.length);
  }
  if (decoded.toLowerCase().startsWith(OTAKUDESU_ANIME_PREFIX)) {
    return decoded.slice(OTAKUDESU_ANIME_PREFIX.length);
  }
  return decoded;
}

export function cleanOtakudesuSeriesTitle(raw: string): string {
  return raw
    .replace(/\s*\(Episode\s*\d+\s*[-–]\s*\d+\)/gi, '')
    .replace(/\s+Episode\s*\d+\s*[-–]\s*\d+/gi, '')
    .replace(/\s+Subtitle Indonesia$/i, '')
    .replace(/\s+Sub Indo$/i, '')
    .trim();
}

function parseEpisodeNumber(text: string): number | null {
  const m = text.match(/(?:episode|ep\.?)\s*(\d+(?:\.\d+)?)/i);
  if (!m) return null;
  const n = Number.parseFloat(m[1]);
  return Number.isFinite(n) ? n : null;
}

const OTAKUDESU_PROXY_URL = (process.env.OTAKUDESU_PROXY_URL || "").replace(/\/+$/, "");
const OTAKUDESU_MIRRORS = [
  OTAKUDESU_BASE_URL,
  "https://otakudesu.cloud",
  "https://otakudesu.best",
];

async function proxiedFetch(targetUrl: string, init?: RequestInit): Promise<Response> {
  const finalUrl = OTAKUDESU_PROXY_URL
    ? `${OTAKUDESU_PROXY_URL}?url=${encodeURIComponent(targetUrl)}`
    : targetUrl;

  return fetch(finalUrl, {
    ...init,
    headers: {
      ...DEFAULT_HEADERS,
      ...(init?.headers || {}),
    },
    signal: init?.signal || AbortSignal.timeout(12000),
  });
}

async function fetchHtml(url: string): Promise<string> {
  let lastStatus = 502;

  for (const base of OTAKUDESU_MIRRORS) {
    const candidateUrl = url.replace(OTAKUDESU_BASE_URL, base);
    const res = await proxiedFetch(candidateUrl);

    if (res.status === 404) {
      throw new UpstreamError("Halaman Otakudesu tidak ditemukan", { status: 404 });
    }
    if (res.ok) {
      return res.text();
    }
    lastStatus = res.status;
    if (res.status !== 403 && res.status < 500) break;
  }

  throw new UpstreamError(`Gagal fetch Otakudesu (${lastStatus})`, {
    status: lastStatus,
  });
}

export interface OngoingAnimeItem {
  title: string;
  slug: string;
  url: string;
  poster: string;
  latestEpisode: string;
  releaseDay: string;
  releaseDate: string;
}

function parseVenzCards(html: string, statusLabel: 'Ongoing' | 'Completed'): AnimeCardItem[] {
  const $ = loadCleanDom(html);
  const items: AnimeCardItem[] = [];
  const seen = new Set<string>();

  $('.venz ul li').each((_, el) => {
    const href = $(el).find('.thumb a').attr('href')?.trim() || '';
    const rawTitle = $(el).find('.jdlflm').text().trim();
    const poster =
      $(el).find('.thumbz img').attr('src')?.trim() ||
      $(el).find('.thumbz img').attr('data-src')?.trim() ||
      '';
    const epText = $(el).find('.epz').text().trim();

    if (!href || !rawTitle || !isCleanUrl(href)) return;
    const rawSlug = href.replace(/\/+$/, '').split('/').pop() || '';
    if (!rawSlug || seen.has(rawSlug)) return;
    seen.add(rawSlug);

    const cleanTitle = cleanOtakudesuSeriesTitle(rawTitle);
    const epNum = parseEpisodeNumber(epText);

    items.push({
      postId: `otk-${rawSlug}`,
      title: cleanTitle,
      seriesTitle: cleanTitle,
      slug: `${OTAKUDESU_ANIME_PREFIX}${rawSlug}`,
      url: href,
      kind: 'anime',
      poster: isCleanUrl(poster) ? poster : null,
      type: 'TV',
      status: statusLabel,
      sub: 'Sub',
      episode: epText || null,
      episodeNumber: epNum,
      isHot: false,
      source: 'otakudesu',
    });
  });

  return items;
}

export async function scrapeOngoingAnime(
  page = 1
): Promise<OngoingAnimeItem[]> {
  const targetUrl = page <= 1 ? ONGOING_URL : `${ONGOING_URL}page/${page}/`;
  const html = await fetchHtml(targetUrl);
  const $ = loadCleanDom(html);
  const items: OngoingAnimeItem[] = [];

  $('.venz ul li').each((_, el) => {
    const href = $(el).find('.thumb a').attr('href')?.trim() || '';
    const title = $(el).find('.jdlflm').text().trim();
    const poster =
      $(el).find('.thumbz img').attr('src')?.trim() ||
      $(el).find('.thumbz img').attr('data-src')?.trim() ||
      '';
    const latestEpisode = $(el).find('.epz').text().trim();
    const releaseDay = $(el).find('.epztipe').text().trim();
    const releaseDate = $(el).find('.newnime').text().trim();

    if (!href || !title || !isCleanUrl(href)) return;

    const slug = href.replace(/\/+$/, '').split('/').pop() || '';
    items.push({
      title,
      slug,
      url: href,
      poster,
      latestEpisode,
      releaseDay,
      releaseDate,
    });
  });

  return items;
}

export async function getOtakudesuOngoingCards(page = 1): Promise<AnimeCardItem[]> {
  return withCache(`otk:ongoing:${page}`, 5 * 60 * 1000, async () => {
    const targetUrl = page <= 1 ? ONGOING_URL : `${ONGOING_URL}page/${page}/`;
    const html = await fetchHtml(targetUrl);
    return parseVenzCards(html, 'Ongoing');
  }).catch(() => []);
}

export async function getOtakudesuCompletedCards(page = 1): Promise<AnimeCardItem[]> {
  return withCache(`otk:completed:${page}`, 10 * 60 * 1000, async () => {
    const targetUrl = page <= 1 ? COMPLETED_URL : `${COMPLETED_URL}page/${page}/`;
    const html = await fetchHtml(targetUrl);
    return parseVenzCards(html, 'Completed');
  }).catch(() => []);
}

export async function searchOtakudesuCards(query: string): Promise<AnimeCardItem[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  return withCache(`otk:search:${trimmed.toLowerCase()}`, 3 * 60 * 1000, async () => {
    const url = `${OTAKUDESU_BASE_URL}/?s=${encodeURIComponent(trimmed)}&post_type=anime`;
    const html = await fetchHtml(url);
    const $ = loadCleanDom(html);
    const results: AnimeCardItem[] = [];
    const seen = new Set<string>();

    $('ul.chivsrc li').each((_, el) => {
      const link = $(el).find('h2 a');
      const href = link.attr('href')?.trim() || '';
      const rawTitle = link.text().trim();
      const poster = $(el).find('img').attr('src')?.trim() || '';

      if (!href || !rawTitle || !isCleanUrl(href)) return;
      const rawSlug = href.replace(/\/+$/, '').split('/').pop() || '';
      if (!rawSlug || seen.has(rawSlug)) return;
      seen.add(rawSlug);

      let status: string | null = null;
      const genres: string[] = [];
      $(el)
        .find('.set')
        .each((__, setEl) => {
          const text = $(setEl).text().trim();
          if (/^status\s*:/i.test(text)) {
            status = text.replace(/^status\s*:/i, '').trim();
          } else if (/^genres?\s*:/i.test(text)) {
            $(setEl)
              .find('a')
              .each((___, a) => {
                const g = $(a).text().trim();
                if (g) genres.push(g);
              });
          }
        });

      const cleanTitle = cleanOtakudesuSeriesTitle(rawTitle);
      results.push({
        postId: `otk-${rawSlug}`,
        title: cleanTitle,
        seriesTitle: cleanTitle,
        slug: `${OTAKUDESU_ANIME_PREFIX}${rawSlug}`,
        url: href,
        kind: 'anime',
        poster: isCleanUrl(poster) ? poster : null,
        type: 'TV',
        status,
        sub: 'Sub',
        episode: null,
        episodeNumber: null,
        isHot: false,
        source: 'otakudesu',
        genres,
      });
    });

    return results;
  }).catch(() => []);
}

export async function searchOtakudesuQuick(query: string): Promise<QuickSearchItem[]> {
  const cards = await searchOtakudesuCards(query);
  return cards.map((item) => ({
    postId: item.postId || item.slug || '',
    title: item.title,
    slug: item.slug,
    url: item.url,
    kind: 'anime',
    poster: item.poster,
    genres: item.genres || [],
    type: item.type,
    latestEpisode: item.episode,
    sub: 'Sub',
    source: 'otakudesu',
  }));
}

export async function fetchOtakudesuNonce(): Promise<string | null> {
  try {
    const res = await proxiedFetch(AJAX_URL, {
      method: 'POST',
      headers: {
        ...DEFAULT_HEADERS,
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      },
      body: new URLSearchParams({ action: NONCE_ACTION }).toString(),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: string };
    return json?.data || null;
  } catch {
    return null;
  }
}

export async function resolveCleanMirrorEmbed(
  base64DataContent: string,
  nonce?: string
): Promise<string | null> {
  try {
    const activeNonce = nonce || (await fetchOtakudesuNonce());
    if (!activeNonce) return null;

    const decoded = JSON.parse(
      Buffer.from(base64DataContent, 'base64').toString('utf-8')
    ) as Record<string, string>;

    const body = new URLSearchParams({
      ...decoded,
      nonce: activeNonce,
      action: EMBED_ACTION,
    });

    const res = await proxiedFetch(AJAX_URL, {
      method: 'POST',
      headers: {
        ...DEFAULT_HEADERS,
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      },
      body: body.toString(),
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) return null;
    const json = (await res.json()) as { data?: string };
    if (!json?.data) return null;

    const rawEmbedHtml = Buffer.from(json.data, 'base64').toString('utf-8');
    return extractCleanIframeSrc(rawEmbedHtml);
  } catch {
    return null;
  }
}

export async function getOtakudesuDetail(prefixedSlug: string): Promise<AnimeDetail> {
  const rawSlug = extractRawOtakudesuSlug(prefixedSlug);
  return withCache(`otk:detail:${rawSlug}`, 10 * 60 * 1000, async () => {
    const url = `${OTAKUDESU_BASE_URL}/anime/${encodeURIComponent(rawSlug)}/`;
    const html = await fetchHtml(url);
    const $ = loadCleanDom(html);

    const info: Record<string, string> = {};
    const genres: { name: string; slug: string | null; url: string | null }[] = [];

    $('.infozingle p').each((_, el) => {
      const text = $(el).text().replace(/\s+/g, ' ').trim();
      const idx = text.indexOf(':');
      if (idx <= 0) return;
      const key = text.slice(0, idx).trim();
      const value = text.slice(idx + 1).trim();
      if (/^genre$/i.test(key)) {
        $(el)
          .find('a')
          .each((__, a) => {
            const name = $(a).text().trim();
            const gUrl = $(a).attr('href')?.trim() || null;
            if (name) {
              genres.push({
                name,
                slug: name.toLowerCase().replace(/\s+/g, '-'),
                url: gUrl && isCleanUrl(gUrl) ? gUrl : null,
              });
            }
          });
      } else if (value) {
        info[key] = value;
      }
    });

    const rawHeading =
      $('.jdlrx h1').first().text().trim() ||
      info['Judul'] ||
      rawSlug.replace(/-/g, ' ');
    const title = cleanOtakudesuSeriesTitle(rawHeading);
    const altTitle = info['Japanese'] || null;
    const posterRaw = $('.fotoanime img').first().attr('src')?.trim() || '';
    const poster = isCleanUrl(posterRaw) ? posterRaw : null;
    const rating = info['Skor'] || null;

    const synopsis =
      $('.sinopc p')
        .map((_, el) => $(el).text().trim())
        .get()
        .filter(Boolean)
        .join('\n\n') || null;

    const episodes: EpisodeSummary[] = [];
    $('.episodelist ul li').each((_, el) => {
      const a = $(el).find('a').first();
      const epHref = a.attr('href')?.trim() || '';
      const epTitle = a.text().trim();
      const date = $(el).find('.zeebr').text().trim() || null;

      if (!epHref || !epTitle || !isCleanUrl(epHref) || !epHref.includes('/episode/')) return;
      const rawEpSlug = epHref.replace(/\/+$/, '').split('/').pop() || '';
      if (!rawEpSlug) return;

      const epNum = parseEpisodeNumber(epTitle);
      episodes.push({
        title: epTitle,
        slug: `${OTAKUDESU_EPISODE_PREFIX}${rawEpSlug}`,
        url: epHref,
        number: epNum !== null ? String(epNum) : null,
        date,
      });
    });

    const totalEpisodes =
      Number.parseInt(info['Total Episode'] || '', 10) || episodes.length;

    return {
      title,
      altTitle,
      slug: `${OTAKUDESU_ANIME_PREFIX}${rawSlug}`,
      url,
      poster,
      rating,
      synopsis,
      info,
      genres,
      totalEpisodes,
      episodes,
      batchDownloads: [],
      recommendations: [],
    };
  });
}

export async function getOtakudesuEpisode(prefixedEpisodeSlug: string): Promise<EpisodeData> {
  const rawEpSlug = extractRawOtakudesuSlug(prefixedEpisodeSlug);
  return withCache(`otk:ep:${rawEpSlug}`, 5 * 60 * 1000, async () => {
    const url = `${OTAKUDESU_BASE_URL}/episode/${encodeURIComponent(rawEpSlug)}/`;
    const html = await fetchHtml(url);

    const nonceMatch =
      html.match(/"nonce"\s*:\s*"([a-zA-Z0-9]+)"/) ||
      html.match(/nonce\s*[:=]\s*["']([a-zA-Z0-9]+)["']/);
    let nonce = nonceMatch?.[1] || '';

    const defaultEmbed = extractCleanIframeSrc(html);
    const $ = loadCleanDom(html);

    const title =
      $('.posttl').first().text().trim() ||
      $('h1').first().text().trim() ||
      rawEpSlug.replace(/-/g, ' ');

    const mirrorTasks: Array<{ label: string; dataContent: string }> = [];
    $('.mirrorstream ul').each((_, ul) => {
      const classes = ($(ul).attr('class') || '').split(/\s+/);
      const qClass = classes.find((c) => /^m\d+p$/i.test(c));
      const quality = qClass ? qClass.slice(1) : '';

      $(ul)
        .find('li a[data-content]')
        .each((__, a) => {
          const name = $(a).text().trim();
          const dataContent = $(a).attr('data-content')?.trim() || '';
          if (!name || !dataContent) return;
          mirrorTasks.push({
            label: quality ? `${name} ${quality}` : name,
            dataContent,
          });
        });
    });

    if (!nonce && mirrorTasks.length > 0) {
      nonce = (await fetchOtakudesuNonce()) || '';
    }

    const resolvedMirrors = await Promise.all(
      mirrorTasks.slice(0, 12).map(async (m): Promise<MirrorServer | null> => {
        if (!nonce) return null;
        const embedUrl = await resolveCleanMirrorEmbed(m.dataContent, nonce);
        if (!embedUrl) return null;
        return {
          name: m.label,
          available: true,
          type: /\.m3u8(\?|$)/i.test(embedUrl) ? 'hls' : 'iframe',
          url: embedUrl,
        };
      })
    );

    const servers: MirrorServer[] = resolvedMirrors.filter(
      (s): s is MirrorServer => Boolean(s && s.url)
    );

    if (defaultEmbed && !servers.some((s) => s.url === defaultEmbed)) {
      servers.unshift({
        name: 'Otakudesu Utama',
        available: true,
        type: /\.m3u8(\?|$)/i.test(defaultEmbed) ? 'hls' : 'iframe',
        url: defaultEmbed,
      });
    }

    let prev: EpisodeNavLink | null = null;
    let next: EpisodeNavLink | null = null;
    let all = null as EpisodeNavLink | null;

    $('.flir a').each((_, a) => {
      const href = $(a).attr('href')?.trim() || '';
      const label = $(a).text().trim();
      if (!href || !isCleanUrl(href)) return;
      const slugPart = href.replace(/\/+$/, '').split('/').pop() || '';
      if (!slugPart) return;

      if (href.includes('/anime/')) {
        all = {
          title: label || 'Semua Episode',
          slug: `${OTAKUDESU_ANIME_PREFIX}${slugPart}`,
          url: href,
        };
      } else if (href.includes('/episode/')) {
        const epNum = parseEpisodeNumber(label);
        const navItem: EpisodeNavLink = {
          title: label,
          slug: `${OTAKUDESU_EPISODE_PREFIX}${slugPart}`,
          url: href,
          number: epNum !== null ? String(epNum) : null,
        };
        if (/prev|sebelum/i.test(label)) prev = navItem;
        else if (/next|selanjut/i.test(label)) next = navItem;
      }
    });

    const qualities: DownloadQuality[] = [];
    $('.download ul li').each((_, li) => {
      const quality = $(li).find('strong').first().text().trim();
      const size = $(li).find('i').first().text().trim();
      const links: DownloadLink[] = $(li)
        .find('a')
        .map((__, a) => {
          const host = $(a).text().trim();
          const linkUrl = $(a).attr('href')?.trim() || '';
          if (!host || !isCleanUrl(linkUrl)) return null;
          return { host, url: linkUrl };
        })
        .get()
        .filter((x): x is DownloadLink => Boolean(x));

      if (quality && links.length > 0) {
        qualities.push({
          quality: size ? `${quality} (${size})` : quality,
          links,
        });
      }
    });

    const downloads: DownloadBox[] =
      qualities.length > 0 ? [{ title: 'Unduh Episode', qualities }] : [];

    return {
      title,
      slug: `${OTAKUDESU_EPISODE_PREFIX}${rawEpSlug}`,
      url,
      series: all ? { title: all.title, slug: all.slug, url: all.url } : null,
      servers,
      defaultEmbed: servers[0]?.url || defaultEmbed,
      navigation: { prev, all, next },
      downloads,
    };
  });
}
