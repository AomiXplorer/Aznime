/**
 * Versi aplikasi Android dari `lib/media-tail.ts`.
 *
 * Proses media di APK berjalan di Kotlin (`PublicNetwork`), jadi pemanasan ekor
 * berkas dikirim lewat jembatan native. Kalau jembatan tidak tersedia (misalnya
 * halaman dibuka di peramban biasa), permintaan diabaikan tanpa mengganggu
 * pemutaran.
 */
import { native } from './native';

export interface MediaTailSlice {
  bytes: Uint8Array;
  start: number;
  end: number;
  total: number;
}

export function forgetMediaTail(_url: string) {}

export function readMediaTail(_url: string, _start: number, _end: number | null): MediaTailSlice | null {
  return null;
}

export function prefetchMediaTail(url: string): Promise<void> {
  if (!/^https:\/\/stream-stor\.berkasdrive\.com\/v\/[A-Za-z0-9._-]+$/.test(url)) return Promise.resolve();
  return native('warmMedia', { url }).then(() => undefined, () => undefined);
}
