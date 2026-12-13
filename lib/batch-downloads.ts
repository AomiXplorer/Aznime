import { normalizeTitle } from './anime-title';
import type { DownloadBox } from './scraper/types';
import type { NimegamiDetail } from './scrapers/nimegami.mjs';

export interface BatchIdentity {
  title: string;
  altTitles?: string[];
  year?: string;
  type?: string;
}

export function batchReleaseYear(info: Record<string, string>): string | undefined {
  return Object.entries(info).filter(([key]) => /rilis|released|tahun|year|aired|tayang|musim|premier/i.test(key))
    .map(([, value]) => value).join(' ').match(/\b(?:19|20)\d{2}\b/)?.[0];
}

export function batchTitleKeys(identity: BatchIdentity): string[] {
  return [...new Set([identity.title, ...(identity.altTitles || [])]
    .map((title) => normalizeTitle(title).replace(/\btv(?: series)?\b/g, '').replace(/\s+/g, ' ').trim())
    .filter((key) => key.length >= 3))];
}

function format(type = '') {
  if (/movie|film/i.test(type)) return 'movie';
  if (/special|ova|ona/i.test(type)) return type.toLowerCase().trim();
  if (/tv|series/i.test(type)) return 'series';
  return '';
}

/** Download matching is deliberately stricter than catalog deduplication. */
export function matchesBatchIdentity(target: BatchIdentity, candidate: BatchIdentity, metadataPending = false): boolean {
  if (target.year && candidate.year && target.year !== candidate.year) return false;
  const targetFormat = format(target.type);
  const candidateFormat = format(candidate.type);
  if (targetFormat && candidateFormat && targetFormat !== candidateFormat) return false;
  const editions = (title: string) => normalizeTitle(title).match(/\b(?:part|cour|special|ova|ona)\b(?:\s+\d+)?/g)?.join('|') || '';
  if (editions(target.title) !== editions(candidate.title)) return false;
  const numbers = (title: string) => normalizeTitle(title).match(/\b\d{1,2}\b/g)?.join('|') || '1';
  const targetNumbers = numbers(target.title);
  const candidateNumbers = numbers(candidate.title);
  if (targetNumbers !== candidateNumbers) {
    if (targetNumbers !== '1' && candidateNumbers !== '1') return false;
    // Some sources name an arc while another includes its season number.
    // An exact alias and the same release year are required for that case.
    if (!metadataPending && (!target.year || target.year !== candidate.year)) return false;
  }
  const keys = new Set(batchTitleKeys(target));
  return batchTitleKeys(candidate).some((key) => keys.has(key));
}

function downloadUrl(raw: string | null): string | null {
  try {
    const url = new URL(raw || '');
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
    return url.href;
  } catch { return null; }
}

export function nimegamiBatchBoxes(data: NimegamiDetail): DownloadBox[] {
  const boxes = new Map<string, DownloadBox>();
  for (const source of data.downloads) {
    if (source.kind !== 'batch' || source.streamOnly || source.mode === 'embed') continue;
    const url = downloadUrl(source.url);
    if (!url) continue;
    if (new URL(url).origin === 'https://nimegami.id' && !/\/download\/batch\//.test(new URL(url).pathname)) continue;
    const filenameRange = source.filename?.match(/(?:^|[-_\s[(])(\d{1,3})\s*[-–]\s*(\d{1,3})(?=[-_\s).]|$)/);
    const start = source.batchStart ?? (filenameRange ? Number(filenameRange[1]) : null);
    const end = source.batchEnd ?? (filenameRange ? Number(filenameRange[2]) : null);
    const range = start != null && end != null && Number(start) <= Number(end) ? `Episode ${start}–${end}` : '';
    const part = source.batchPart != null ? `Bagian ${source.batchPart}` : '';
    const title = ['Nimegami', source.sourceGroup, source.batchGroup || 'Batch', range, part].filter(Boolean).join(' · ');
    const key = [title, source.batchGroupId || ''].join('|');
    const box = boxes.get(key) || { title, qualities: [] };
    const quality = (source.quality || 'Original').trim().replace(/p$/i, 'p');
    let row = box.qualities.find((row) => row.quality === quality);
    if (!row) { row = { quality, links: [] }; box.qualities.push(row); }
    row.links.push({ host: source.provider || new URL(url).hostname, url });
    boxes.set(key, box);
  }
  return mergeBatchBoxes([...boxes.values()]);
}

/** Remove repeated destinations while retaining distinct hosts, qualities and batch parts. */
export function mergeBatchBoxes(...groups: DownloadBox[][]): DownloadBox[] {
  const seen = new Set<string>();
  return groups.flat().flatMap((box) => {
    const qualities = box.qualities.flatMap((row) => {
      const links = row.links.flatMap((link) => {
        const url = downloadUrl(link.url);
        if (!url || seen.has(url)) return [];
        seen.add(url);
        return [{ ...link, url }];
      });
      return links.length ? [{ ...row, links }] : [];
    });
    return qualities.length ? [{ ...box, qualities }] : [];
  });
}
