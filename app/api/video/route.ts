import type { NextRequest } from 'next/server';
import { rateLimitGuard } from '@/lib/api-guard';
import { berkasDriveDispatcher, NIMEGAMI_BASE_URL } from '@/lib/nimegami';
import { forgetMediaTail, pendingMediaTail, prefetchMediaTail, readMediaTail, tailState } from '@/lib/media-tail';
import { parseRange } from '@/lib/media-range';

/**
 * Proksi berkas video arsip Malz.
 *
 * CDN Malz menyimpan berkas dengan garis miring di dalam nama objek, jadi
 * tautannya memakai `%2F` (mis. `/Blue%20Archive%20the%20Animation%2F1-360p.mp4`).
 * Sebagian browser dan jaringan menormalkan `%2F` menjadi `/`, sehingga request
 * berubah menjadi path lain yang memuat spasi mentah dan server membalas
 * 400 Bad Request. Dengan proksi ini browser hanya melihat URL aznime.com dan
 * encoding asli dipertahankan di sisi server. Range diteruskan supaya seek,
 * resume, dan streaming bertahap tetap bekerja.
 *
 * Sebagian host (storages.animein.net) dilindungi Cloudflare Managed Challenge:
 * request dari IP pusat data dibalas 403 dengan header `cf-mitigated: challenge`,
 * jadi berkasnya tidak mungkin diambil dari server sama sekali. Untuk host itu
 * (dan untuk setiap balasan 401/403/429 dari upstream) route ini tidak memproksi,
 * melainkan mengalihkan browser ke URL asli. Encoding `%2F` tetap utuh karena
 * Location ditulis dari URL yang sudah terparse di sisi server, dan unduhannya
 * dilakukan browser pengunjung yang lolos challenge.
 */

const VIDEO_HOSTS = new Set([
  'storages.animein.net',
  'api.animein.net',
  'xyz-api.animein.net',
  'animein.net',
  'www.animein.net',
  'animeinweb.com',
]);

/** Host yang menolak semua permintaan non-browser, jadi harus diambil browser penonton. */
const BROWSER_ONLY_HOSTS = new Set(['storages.animein.net']);

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const PASSTHROUGH = [
  'content-type',
  'content-length',
  'content-range',
  'accept-ranges',
  'etag',
  'last-modified',
];

const HLS_PATTERN = /\.m3u8(\?|$)/i;

function redirectTo(target: URL): Response {
  return new Response(null, {
    status: 307,
    headers: { location: target.toString(), 'cache-control': 'no-store' },
  });
}

/** Batas tunggu pemanasan ekor yang sedang berjalan. */
const TAIL_WAIT = 6000;

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const limited = await rateLimitGuard(req, { name: 'video', limit: 240, windowSeconds: 60 });
  if (limited) return limited;

  const raw = req.nextUrl.searchParams.get('u');
  let target: URL | null = null;
  try {
    target = raw ? new URL(raw) : null;
  } catch {
    target = null;
  }

  if (!target || target.protocol !== 'https:') {
    return new Response('Permintaan tidak valid', { status: 400 });
  }

  const berkasDrive = target.hostname.toLowerCase() === 'stream-stor.berkasdrive.com';
  if (!VIDEO_HOSTS.has(target.hostname.toLowerCase()) && !berkasDrive) {
    return new Response('Host tidak diizinkan', { status: 403 });
  }
  if (berkasDrive && (target.port || target.username || target.password ||
      !/^\/v\/[A-Za-z0-9._-]+$/.test(target.pathname))) {
    return new Response('Tautan video tidak valid', { status: 400 });
  }

  /* Playlist HLS tetap diproksi: segmennya relatif dan hls.js memuatnya lewat
     XHR, yang butuh CORS dari host playlist. Berkas video biasa dialihkan. */
  const isHls = HLS_PATTERN.test(target.pathname + target.search);
  if (!isHls && BROWSER_ONLY_HOSTS.has(target.hostname.toLowerCase())) {
    return redirectTo(target);
  }

  let range = req.headers.get('range');
  if (berkasDrive) {
    /* Rentang diteruskan apa adanya. Dulu setiap balasan dipotong 4 MB, jadi
       berkas 138 MB butuh puluhan permintaan berurutan; tiap permintaan
       menambah satu perjalanan pulang-pergi dan pemutaran tersendat. Potongan
       ekor yang sudah disiapkan lebih dulu dilayani dari memori. */
    const parsed = parseRange(range);
    if (!parsed) return new Response('Rentang video tidak valid', { status: 416 });
    range = parsed.header;
    const key = target.toString();
    if (parsed.start !== null) {
      const state = tailState(key, parsed.start, parsed.end);
      /* Permintaan moov datang beberapa ratus milidetik setelah pemutaran
         dimulai, sementara pemanasan ekor butuh lebih lama di jaringan lambat.
         Menunggu pemanasan yang sedang jalan memakai byte yang sama, jadi lebih
         cepat dan tidak mengunduh dua kali. */
      if (state === 'pending') {
        const running = pendingMediaTail(key);
        if (running) await Promise.race([running, new Promise((resolve) => setTimeout(resolve, TAIL_WAIT))]);
      }
      const slice = readMediaTail(key, parsed.start, parsed.end);
      if (slice) {
        return new Response(slice.bytes as unknown as BodyInit, {
          status: 206,
          headers: {
            'content-type': 'video/mp4',
            'content-length': String(slice.bytes.length),
            'content-range': `bytes ${slice.start}-${slice.end}/${slice.total}`,
            'accept-ranges': 'bytes',
            'cache-control': 'private, max-age=3600',
          },
        });
      }
    }
  }
  const headers: Record<string, string> = {
    Accept: '*/*',
    'User-Agent': BROWSER_USER_AGENT,
    Referer: berkasDrive ? `${NIMEGAMI_BASE_URL}/` : 'https://aznime.com/',
  };
  if (range) headers.Range = range;

  /* Batas waktu hanya berlaku sampai header diterima. Setelah itu balasan
     dialirkan selama pengguna masih menonton, karena memutus di tengah
     streaming adalah penyebab video berhenti sendiri. */
  const abort = new AbortController();
  const deadline = setTimeout(() => abort.abort(), 25_000);
  let upstream: Response;
  try {
    const options = {
      headers,
      cache: 'no-store' as const,
      redirect: berkasDrive ? 'error' as const : 'follow' as const,
      signal: abort.signal,
      ...(berkasDrive ? { dispatcher: berkasDriveDispatcher() } : {}),
    };
    upstream = await fetch(target.toString(), options);
  } catch {
    clearTimeout(deadline);
    return new Response('Gagal menghubungi sumber video', { status: 502 });
  }
  clearTimeout(deadline);

  if (upstream.status === 416) {
    const out = new Headers();
    const contentRange = upstream.headers.get('content-range');
    if (contentRange) out.set('content-range', contentRange);
    return new Response(null, { status: 416, headers: out });
  }

  if (!upstream.ok) {
    await upstream.body?.cancel();
    /* Tautan BerkasDrive membawa token; balasan 403/404 berarti tautan yang
       tersimpan sudah tidak berlaku. Buang potongan ekornya supaya percobaan
       berikutnya memakai tautan baru. */
    if (berkasDrive) forgetMediaTail(target.toString());
    /* 403 `cf-mitigated: challenge`, 401, dan 429 berarti host menolak IP server
       atau membatasi laju. Browser pengunjung masih bisa mengambil berkasnya. */
    if (!berkasDrive && !isHls && [401, 403, 429].includes(upstream.status)) {
      return redirectTo(target);
    }
    return new Response('Sumber video menolak permintaan', { status: 502 });
  }

  const out = new Headers();
  for (const key of PASSTHROUGH) {
    const value = upstream.headers.get(key);
    if (value) out.set(key, value);
  }
  if (!out.has('accept-ranges')) out.set('accept-ranges', 'bytes');
  /* Tautan BerkasDrive memuat token unik, jadi cache peramban tidak mungkin
     menyajikan berkas lain. Cache ini yang membuat menggeser waktu ke bagian
     yang sudah ditonton tidak mengunduh ulang. */
  out.set('cache-control', berkasDrive ? 'private, max-age=3600' : 'public, max-age=3600');

  /* Kalau ekornya belum siap, siapkan sekarang untuk permintaan berikutnya. */
  if (berkasDrive) void prefetchMediaTail(target.toString());

  if (!upstream.body) return new Response(null, { status: upstream.status, headers: out });
  /* Hentikan unduhan hulu begitu peramban menutup koneksi. Tanpa ini proksi
     terus mengunduh seluruh berkas 138 MB walau pemutar sudah pindah posisi. */
  const reader = upstream.body.getReader();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) { controller.close(); return; }
        controller.enqueue(value);
      } catch (error) {
        controller.error(error);
      }
    },
    cancel(reason) { void reader.cancel(reason); },
  });
  return new Response(body, { status: upstream.status, headers: out });
}
