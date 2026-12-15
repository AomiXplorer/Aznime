/**
 * Potongan ekor berkas BerkasDrive.
 *
 * Berkas MP4 dari BerkasDrive menaruh atom `moov` di AKHIR berkas, setelah
 * `mdat` yang besarnya ratusan MB. Chrome dan ExoPlayer tidak bisa menampilkan
 * satu frame pun sebelum membaca `moov`, jadi setiap pemutaran selalu menempuh
 * satu permintaan tambahan ke ujung berkas. Tanpa persiapan, permintaan itu
 * berjalan bersamaan dengan permintaan awal dan memakan 2-3 detik; di jaringan
 * seluler angkanya jauh lebih besar, dan itulah yang terasa sebagai
 * "memuatnya lama sekali".
 *
 * Modul ini menyimpan 2 MB terakhir dari sebuah berkas media di memori proses.
 * Peresolusi sumber memanggil `prefetchMediaTail` begitu tautan BerkasDrive
 * didapat, jadi ketika pemutar meminta ekornya jawabannya sudah siap.
 *
 * Modul ini sengaja hanya memakai `fetch` standar supaya ikut terbawa ke
 * bundel aplikasi Android (di sana modul ini diganti versi native).
 */

export interface MediaTailSlice {
  bytes: Uint8Array;
  /** Offset absolut byte pertama pada potongan. */
  start: number;
  /** Offset absolut byte terakhir pada potongan (inklusif). */
  end: number;
  total: number;
}

const TAIL_BYTES = 1024 * 1024;
const MAX_TAILS = 6;
const TAIL_TTL = 30 * 60 * 1000;
const TAIL_TIMEOUT = 8000;
const REFERER = 'https://nimegami.id/';
const TAIL_URL = /^https:\/\/stream-stor\.berkasdrive\.com\/v\/[A-Za-z0-9._-]+$/;

interface Entry {
  start: number;
  total: number;
  bytes: Uint8Array;
  until: number;
}

const tails = new Map<string, Entry>();
const pending = new Map<string, Promise<void>>();
/** Ukuran berkas yang sudah diketahui dari header Content-Range. */
const totals = new Map<string, number>();

function remember(url: string, start: number, total: number, bytes: Uint8Array) {
  tails.delete(url);
  tails.set(url, { start, total, bytes, until: Date.now() + TAIL_TTL });
  while (tails.size > MAX_TAILS) {
    const oldest = tails.keys().next().value;
    if (oldest === undefined) break;
    tails.delete(oldest);
  }
}

/** Buang potongan yang sudah tidak sah, misalnya setelah tautan ditolak. */
export function forgetMediaTail(url: string) {
  tails.delete(url);
  totals.delete(url);
}

/**
 * Keadaan jendela `start`..`end` untuk sebuah berkas.
 * - `cached`: bisa dijawab dari memori sekarang.
 * - `pending`: sedang disiapkan, dan jendelanya akan tercakup begitu selesai.
 * - `miss`: harus diambil dari sumber.
 */
export function tailState(url: string, start: number, end: number | null): 'cached' | 'pending' | 'miss' {
  if (readMediaTail(url, start, end)) return 'cached';
  const total = totals.get(url);
  if (total === undefined || !pending.has(url)) return 'miss';
  const last = end === null ? total - 1 : Math.min(end, total - 1);
  return start >= total - TAIL_BYTES && last >= start ? 'pending' : 'miss';
}

/** Pemanasan yang sedang berjalan untuk berkas ini, kalau ada. */
export function pendingMediaTail(url: string): Promise<void> | undefined {
  return pending.get(url);
}

/**
 * Potongan ekor yang menutupi seluruh jendela `start`..`end`.
 * `end` null berarti "sampai akhir berkas".
 */
export function readMediaTail(url: string, start: number, end: number | null): MediaTailSlice | null {
  const entry = tails.get(url);
  if (!entry || entry.until <= Date.now()) {
    if (entry) tails.delete(url);
    return null;
  }
  const last = end === null ? entry.total - 1 : Math.min(end, entry.total - 1);
  if (!Number.isSafeInteger(start) || start < entry.start || last < start) return null;
  const from = start - entry.start;
  const to = last - entry.start + 1;
  if (to > entry.bytes.length) return null;
  return { bytes: entry.bytes.subarray(from, to), start, end: last, total: entry.total };
}

/**
 * Siapkan ekor berkas lebih dulu. Dipanggil tanpa ditunggu: kalau gagal,
 * pemutaran tetap berjalan lewat permintaan biasa.
 */
export function prefetchMediaTail(url: string): Promise<void> {
  if (!TAIL_URL.test(url)) return Promise.resolve();
  const hit = tails.get(url);
  if (hit && hit.until > Date.now()) return Promise.resolve();
  const running = pending.get(url);
  if (running) return running;
  const task = (async () => {
    try {
      /* Satu permintaan akhiran sekaligus memberi ukuran berkas (dari
         Content-Range) dan byte ekornya, jadi pemanasan hanya sekali
         perjalanan pulang-pergi. */
      const response = await fetch(url, {
        headers: { Range: `bytes=-${TAIL_BYTES}`, Accept: '*/*', Referer: REFERER },
        cache: 'no-store',
        signal: AbortSignal.timeout(TAIL_TIMEOUT),
      });
      if (!response.ok || !response.body) {
        await response.body?.cancel();
        return;
      }
      const total = Number((response.headers.get('content-range') || '').split('/')[1]);
      if (!Number.isSafeInteger(total) || total <= 0) {
        await response.body.cancel();
        return;
      }
      /* Ukuran berkas diketahui sebelum badannya selesai, jadi permintaan
         pemutar yang datang di tengah pemanasan bisa menunggu potongan ini
         alih-alih mengunduh ekor yang sama untuk kedua kalinya. */
      totals.set(url, total);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (!bytes.length) return;
      remember(url, total - bytes.length, total, bytes);
    } catch {
      /* Pemanasan bersifat best effort. */
    }
  })().finally(() => pending.delete(url));
  pending.set(url, task);
  return task;
}
