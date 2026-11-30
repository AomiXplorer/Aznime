import { createRequire } from 'node:module';
import { UpstreamError } from './scraper/utils';

export const ANISAIL_BASE_URL = (process.env.ANISAIL_BASE || 'https://anisail.com').replace(/\/+$/, '');

export interface AnisailCard {
  id: string | null;
  title: string;
  url: string;
  thumbnail: string | null;
  slug: string;
}

export interface AnisailEpisodeSummary {
  episode: number | null;
  title: string;
  url: string;
}

export interface AnisailSeries {
  title: string | null;
  slug: string;
  url: string;
  thumbnail: string | null;
  genres: string[];
  synopsis: string | null;
  episodes: AnisailEpisodeSummary[];
  total_episodes: number;
}

export interface AnisailMirror {
  label: string | null;
  embed: string;
  html?: string;
}

export interface AnisailEpisode {
  title: string | null;
  url: string;
  series: string | null;
  seriesSlug: string | null;
  seriesUrl: string | null;
  episode: number | null;
  servers: AnisailMirror[];
}

interface AnisailPopularData {
  ids?: string[];
  data?: Array<{ id: string; view: number }>;
}

interface AnisailClient {
  getHome(page?: number): Promise<{ cards: AnisailCard[]; hasNext?: boolean }>;
  getHomeCache(): Promise<{ cards: AnisailCard[] }>;
  getPopular(): Promise<AnisailPopularData>;
  search(query: string, page?: number): Promise<{ results: AnisailCard[] }>;
  getGenres(): Promise<Array<{ slug: string; name: string }>>;
  getGenre(slug: string, page?: number): Promise<{ cards: AnisailCard[] }>;
  getLatest(page?: number): Promise<{ cards: AnisailCard[] }>;
  getSchedule(): Promise<{ cards: AnisailCard[] }>;
  getSeries(input: string): Promise<AnisailSeries>;
  getEpisode(input: string): Promise<AnisailEpisode>;
}

const require = createRequire(import.meta.url);
const anisail = require('./scrapers/anisail.cjs') as AnisailClient;
const cache = new Map<string, { expiresAt: number; value: unknown }>();
const inflight = new Map<string, Promise<unknown>>();
const CACHE_MAX = 200;

async function cached<T>(key: string, ttlSeconds: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.value as T;
  if (hit) cache.delete(key);

  const pending = inflight.get(key);
  if (pending) return pending as Promise<T>;

  const task = load().catch((error: unknown) => {
    const status = typeof error === 'object' && error !== null && 'status' in error
      ? Number((error as { status?: unknown }).status) || undefined
      : undefined;
    const message = error instanceof Error ? error.message : 'Gagal menghubungi AnimeSail.';
    throw error instanceof UpstreamError ? error : new UpstreamError(message, { status });
  }).then((value) => {
    if (cache.size >= CACHE_MAX) {
      const oldest = cache.keys().next().value;
      if (oldest) cache.delete(oldest);
    }
    cache.set(key, { expiresAt: Date.now() + ttlSeconds * 1000, value });
    return value;
  }).finally(() => inflight.delete(key));

  inflight.set(key, task);
  return task;
}

export function getAnisailHome(page = 1) {
  const safePage = Math.max(1, Math.trunc(page) || 1);
  return cached(`home:${safePage}`, 120, () => anisail.getHome(safePage));
}

export function getAnisailHomeCache() {
  return cached('home-cache', 120, () => anisail.getHomeCache());
}

export function getAnisailPopular() {
  return cached('popular', 300, () => anisail.getPopular());
}

export function searchAnisail(query: string, page = 1) {
  const clean = query.trim();
  if (!clean) return Promise.resolve({ results: [] as AnisailCard[] });
  const safePage = Math.max(1, Math.trunc(page) || 1);
  return cached(`search:${clean.toLowerCase()}:${safePage}`, 120, () => anisail.search(clean, safePage));
}

export function getAnisailGenres() {
  return cached('genres', 3600, () => anisail.getGenres());
}

export function getAnisailGenre(slug: string, page = 1) {
  const safePage = Math.max(1, Math.trunc(page) || 1);
  return cached(`genre:${slug}:${safePage}`, 300, () => anisail.getGenre(slug, safePage));
}

export function getAnisailLatest(page = 1) {
  const safePage = Math.max(1, Math.trunc(page) || 1);
  return cached(`latest:${safePage}`, 120, () => anisail.getLatest(safePage));
}

export function getAnisailSchedule() {
  return cached('schedule', 300, () => anisail.getSchedule());
}

export function getAnisailSeries(input: string) {
  const clean = input.trim();
  return cached(`series:${clean.toLowerCase()}`, 600, () => anisail.getSeries(clean));
}

export function getAnisailEpisode(input: string) {
  const clean = input.trim();
  return cached(`episode:${clean.toLowerCase()}`, 120, () => anisail.getEpisode(clean));
}
