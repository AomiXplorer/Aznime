// lib/scraper/otakudesu.ts
// Modul scraper Otakudesu bersih (tanpa iklan/popup/safelink) untuk Aznime
import * as cheerio from "cheerio";
import type { Element } from "domhandler";

const BASE_URL = "https://otakudesu.blog";
const ONGOING_URL = `${BASE_URL}/ongoing-anime/`;
const AJAX_URL = `${BASE_URL}/wp-admin/admin-ajax.php`;

const NONCE_ACTION = "2a3505c93b0035d3f455df82bf976b84";
const EMBED_ACTION = "aa1208d27f29ca340c92c66d1926f13f";

const DEFAULT_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  Referer: `${BASE_URL}/`,
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
};

const AD_DOMAIN_BLACKLIST = [
  "popads.net",
  "popcash.net",
  "propellerads.com",
  "adsterra.com",
  "highperformanceformat.com",
  "profitablecpmrate.com",
  "onclickalgo.com",
  "exoclick.com",
  "juicyads.com",
  "mgid.com",
  "histats.com",
  "ouo.io",
  "ouo.press",
  "bit.ly",
  "tinyurl.com",
  "safelinku.com",
  "shrinkme.io",
  "shopee.co.id",
  "s.shopee.co.id",
  "tokopedia.com",
];

export function isCleanUrl(rawUrl?: string | null): boolean {
  if (!rawUrl) return false;
  let url = rawUrl.trim();
  if (/^(javascript:|mailto:|#|data:)/i.test(url)) return false;
  if (url.startsWith("//")) url = `https:${url}`;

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
    'script, style, noscript, ins, [class*="iklan"], [id*="iklan"], [class*="ads"], [id*="ads"], [class*="banner"], [id*="banner"], [class*="popup"], [id*="popup"], [class*="overlay"]'
  ).remove();

  $("*").each((_, el) => {
    const attribs = (el as Element).attribs || {};
    for (const key of Object.keys(attribs)) {
      if (key.toLowerCase().startsWith("on")) {
        $(el).removeAttr(key);
      }
    }
  });

  return $;
}

export function extractCleanIframeSrc(rawHtml: string): string | null {
  const $ = loadCleanDom(rawHtml);
  let src =
    $("iframe").first().attr("src") ||
    $("iframe").first().attr("data-src") ||
    "";
  src = src.trim();
  if (src.startsWith("//")) src = `https:${src}`;
  return isCleanUrl(src) ? src : null;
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

export async function scrapeOngoingAnime(
  page = 1
): Promise<OngoingAnimeItem[]> {
  const targetUrl = page <= 1 ? ONGOING_URL : `${ONGOING_URL}page/${page}/`;
  const res = await fetch(targetUrl, {
    headers: DEFAULT_HEADERS,
    next: { revalidate: 900 },
  });

  if (!res.ok) {
    throw new Error(`Gagal fetch ongoing (${res.status})`);
  }

  const html = await res.text();
  const $ = loadCleanDom(html);
  const items: OngoingAnimeItem[] = [];

  $(".venz ul li").each((_, el) => {
    const href = $(el).find(".thumb a").attr("href")?.trim() || "";
    const title = $(el).find(".jdlflm").text().trim();
    const poster =
      $(el).find(".thumbz img").attr("src")?.trim() ||
      $(el).find(".thumbz img").attr("data-src")?.trim() ||
      "";
    const latestEpisode = $(el).find(".epz").text().trim();
    const releaseDay = $(el).find(".epztipe").text().trim();
    const releaseDate = $(el).find(".newnime").text().trim();

    if (!href || !title || !isCleanUrl(href)) return;

    const slug = href.replace(/\/+$/, "").split("/").pop() || "";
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

export async function fetchOtakudesuNonce(): Promise<string | null> {
  try {
    const res = await fetch(AJAX_URL, {
      method: "POST",
      headers: {
        ...DEFAULT_HEADERS,
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      },
      body: new URLSearchParams({ action: NONCE_ACTION }).toString(),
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
      Buffer.from(base64DataContent, "base64").toString("utf-8")
    ) as Record<string, string>;

    const body = new URLSearchParams({
      ...decoded,
      nonce: activeNonce,
      action: EMBED_ACTION,
    });

    const res = await fetch(AJAX_URL, {
      method: "POST",
      headers: {
        ...DEFAULT_HEADERS,
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      },
      body: body.toString(),
    });

    if (!res.ok) return null;
    const json = (await res.json()) as { data?: string };
    if (!json?.data) return null;

    const rawEmbedHtml = Buffer.from(json.data, "base64").toString("utf-8");
    return extractCleanIframeSrc(rawEmbedHtml);
  } catch {
    return null;
  }
}
