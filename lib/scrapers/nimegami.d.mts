export interface NimegamiCard {
  title: string;
  url: string;
  thumbnail: string | null;
  originalThumbnail: string | null;
  format: string | null;
  rating: number | null;
  status: string | null;
  lastEpisode: string | null;
  year: string | null;
  meta: string | null;
  updatedAt: string | null;
}
export interface NimegamiListing {
  items: NimegamiCard[];
  pagination: { page: number | null; lastPage: number | null; nextUrl: string | null; previousUrl: string | null };
}
export interface NimegamiLink {
  id: string | null;
  provider: string | null;
  quality: string | null;
  kind: string | null;
  episode: string | number | null;
  episodeType: string;
  mode: string | null;
  url: string | null;
  playUrl: string | null;
  filename?: string | null;
  streamOnly?: boolean | null;
  sourceGroup?: string | null;
  batchGroupId?: string | null;
  batchGroup?: string | null;
  batchPart?: string | number | null;
  batchStart?: string | number | null;
  batchEnd?: string | number | null;
}
export interface NimegamiDetail {
  title: string;
  englishTitle: string | null;
  thumbnail: string | null;
  originalThumbnail: string | null;
  banner: string | null;
  synopsis: string | null;
  rating: number | null;
  metadata: Record<string, string>;
  genres: Array<{ name: string; url: string }>;
  episodes: Array<{ number: string | number; type: string; title: string | null; sources: NimegamiLink[] }>;
  downloads: NimegamiLink[];
  iframeSources: Array<{ provider: string | null; quality?: string | null; episode?: string | number | null; episodeType?: string; iframeUrl: string }>;
}
export function parseListing(html: string, base: string): NimegamiListing;
export function parseHome(html: string, base: string): NimegamiListing;
export function parseAnimeDetail(html: string, base: string): NimegamiDetail;
export function accessPolicy(url: string | URL): { allowed: boolean; reason: string | null };
