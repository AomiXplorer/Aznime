import { findNimegamiBatchCandidates, getNimegamiBatch } from './nimegami';
import { getDetail } from './scraper/detail';
import { search } from './scraper/search';
import type { DownloadBox } from './scraper/types';
import { batchReleaseYear, batchTitleKeys, matchesBatchIdentity, mergeBatchBoxes, type BatchIdentity } from './batch-downloads';

export interface AnimeBatchRequest {
  source: 'hidori' | 'nimegami';
  id: string;
  identity: BatchIdentity;
  boxes: DownloadBox[];
}

const memory = new Map<string, { until: number; boxes: DownloadBox[] }>();
const pending = new Map<string, Promise<DownloadBox[]>>();

async function nimegamiBatches(request: AnimeBatchRequest) {
  const candidates = request.source === 'nimegami'
    ? [request.id] : await findNimegamiBatchCandidates(request.identity);
  const results = await Promise.allSettled(candidates.map(async (id) => {
    const data = await getNimegamiBatch(id);
    return matchesBatchIdentity(request.identity, data.identity) ? data.boxes : [];
  }));
  return {
    boxes: mergeBatchBoxes(...results.flatMap((result) => result.status === 'fulfilled' ? [result.value] : [])),
    complete: results.every((result) => result.status === 'fulfilled'),
  };
}

async function hidoriBatches(request: AnimeBatchRequest) {
  const queries = batchTitleKeys(request.identity).slice(0, 2);
  const searches = await Promise.allSettled(queries.map((query) => search(query)));
  const seen = new Set<string>();
  const candidates = searches.flatMap((result) => result.status === 'fulfilled' ? result.value.results : []).filter((item) => {
    if (!item.url || seen.has(item.url) || (request.source === 'hidori' && item.slug === request.id)) return false;
    seen.add(item.url);
    return (item.kind === 'anime' || item.isBatch) && matchesBatchIdentity(request.identity, {
      title: item.title, altTitles: item.seriesTitle ? [item.seriesTitle] : [], type: item.type || '',
    }, true);
  }).slice(0, 4);
  const results = await Promise.allSettled(candidates.map(async (item) => {
    // Absolute URLs preserve the source's separate BATCH post routes.
    const detail = await getDetail(item.url!);
    const year = batchReleaseYear(detail.info);
    if (!matchesBatchIdentity(request.identity, {
      title: detail.title, altTitles: (detail.altTitle || '').split(','),
      year, type: detail.info.Tipe || detail.info.Type,
    })) return [];
    return detail.batchDownloads.map((box) => ({ ...box, title: ['Hidori', box.title].filter(Boolean).join(' · ') }));
  }));
  return {
    boxes: mergeBatchBoxes(...results.flatMap((result) => result.status === 'fulfilled' ? [result.value] : [])),
    complete: [...searches, ...results].every((result) => result.status === 'fulfilled'),
  };
}

/** Supplement batch downloads independently of the selected streaming provider. */
export async function getAnimeBatchDownloads(request: AnimeBatchRequest): Promise<DownloadBox[]> {
  const key = JSON.stringify([request.source, request.id, request.identity]);
  let cached = memory.get(key);
  if (cached && cached.until <= Date.now()) { memory.delete(key); cached = undefined; }
  let task = pending.get(key);
  if (!cached && !task) {
    task = (async () => {
      const results = await Promise.allSettled([nimegamiBatches(request), hidoriBatches(request)]);
      const boxes = mergeBatchBoxes(...results.flatMap((result) => result.status === 'fulfilled' ? [result.value.boxes] : []));
      // An unavailable provider must not hide healthy downloads or poison the result cache.
      if (results.every((result) => result.status === 'fulfilled' && result.value.complete)) {
        if (memory.size >= 100) memory.delete(memory.keys().next().value!);
        memory.set(key, { until: Date.now() + 300_000, boxes });
      }
      return boxes;
    })().finally(() => pending.delete(key));
    pending.set(key, task);
  }
  return mergeBatchBoxes(request.boxes, cached?.boxes || await task!);
}
