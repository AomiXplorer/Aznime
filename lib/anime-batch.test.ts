import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { getAnimeBatchDownloads } from './anime-batch';
import { BASE_URL } from './scraper/utils';
import type { DownloadBox } from './scraper/types';

function nimegamiPage(title: string, url: string) {
  const links = [{ id: title, provider: 'TeraBox', kind: 'batch', quality: '720p', mode: 'external', url }];
  const flight = [1, '0:' + JSON.stringify({ links }) + '\n'];
  return '<main class="post-page"><h1>' + title + '</h1><dl><div><dt>Tipe</dt><dd>TV Series</dd></div><div><dt>Musim</dt><dd>Spring 2024</dd></div></dl></main><script>self.__next_f.push(' + JSON.stringify(flight) + ')</script>';
}
function downloadPage(title: string, url: string) {
  return `<h1 class="entry-title">BATCH ${title} Subtitle Indonesia</h1><div class="soraddlx"><div class="sorattlx">Batch</div><div class="soraurlx"><strong>720p</strong><a href="${url}">MEGA</a></div></div>`;
}
function searchPage(title: string, path: string) {
  return `<div class="listupd"><article><div class="bsx"><a href="${BASE_URL}${path}" title="BATCH ${title} Subtitle Indonesia"><div class="tt">${title}</div></a></div></article></div>`;
}
const urls = (boxes: DownloadBox[]) => boxes.flatMap(b => b.qualities.flatMap(q => q.links.map(l => l.url)));

function noRedis(t: TestContext) {
  const previous = process.env.UPSTASH_REDIS_REST_TOKEN;
  process.env.UPSTASH_REDIS_REST_TOKEN = '';
  t.after(() => { if (previous === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN; else process.env.UPSTASH_REDIS_REST_TOKEN = previous; });
}

test('Hidori detail gets Nimegami batch links and separate Hidori batch posts with concurrent lookups deduplicated', async (t) => {
  noRedis(t);
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    const url = String(input); requests.push(url);
    if (url === 'https://nimegami.id/sitemap.xml') return new Response('<urlset><url><loc>https://nimegami.id/tsuki-bridge-sub-indo/</loc></url><url><loc>https://nimegami.id/tsuki-bridge-season-2-sub-indo/</loc></url></urlset>');
    if (url === 'https://nimegami.id/tsuki-bridge-sub-indo/') return new Response(nimegamiPage('Tsuki Bridge', 'https://terabox.com/tsuki-batch'));
    if (url.startsWith(BASE_URL + '/?s=')) return new Response(searchPage('Tsuki Bridge', '/batch-tsuki-bridge/'));
    if (url === BASE_URL + '/batch-tsuki-bridge/') return new Response(downloadPage('Tsuki Bridge', 'https://mega.nz/tsuki-batch'));
    throw new Error('Unexpected request ' + url);
  });
  const request = { source: 'hidori' as const, id: 'tsuki-bridge-subtitle-indonesia', identity: { title: 'Tsuki Bridge', year: '2024', type: 'TV' }, boxes: [] };
  const [first, second] = await Promise.all([getAnimeBatchDownloads(request), getAnimeBatchDownloads(request)]);
  assert.deepEqual(first, second);
  assert.deepEqual(urls(first), ['https://terabox.com/tsuki-batch', 'https://mega.nz/tsuki-batch']);
  assert.equal(new Set(requests).size, requests.length);
  assert.equal(requests.length, 4);
  const own = [{ title: 'Own', qualities: [{ quality: '360p', links: [{ host: 'MEGA', url: 'https://mega.nz/new-own' }] }] }];
  assert.equal(urls(await getAnimeBatchDownloads({ ...request, boxes: own }))[0], 'https://mega.nz/new-own');
  assert.equal(requests.length, 4);
});

test('Nimegami detail includes Hidori batches and uses its own published batch data', async (t) => {
  noRedis(t);
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    const url = String(input);
    if (url === 'https://nimegami.id/sora-bridge-sub-indo/') return new Response(nimegamiPage('Sora Bridge', 'https://terabox.com/sora-batch'));
    if (url.startsWith(BASE_URL + '/?s=')) return new Response(searchPage('Sora Bridge', '/anime/sora-bridge-subtitle-indonesia/'));
    if (url === BASE_URL + '/anime/sora-bridge-subtitle-indonesia/') return new Response(downloadPage('Sora Bridge', 'https://mega.nz/sora-batch'));
    throw new Error('Unexpected request ' + url);
  });
  const boxes = await getAnimeBatchDownloads({ source: 'nimegami', id: 'sora-bridge-sub-indo', identity: { title: 'Sora Bridge', year: '2024' }, boxes: [] });
  assert.deepEqual(urls(boxes), ['https://terabox.com/sora-batch', 'https://mega.nz/sora-batch']);
});

test('one unavailable provider preserves the other provider and existing links without caching failures', async (t) => {
  noRedis(t);
  let recovered = false;
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    const url = String(input);
    if (url === 'https://nimegami.id/hoshi-bridge-sub-indo/') {
      if (!recovered) return new Response('Unavailable', { status: 503 });
      return new Response(nimegamiPage('Hoshi Bridge', 'https://terabox.com/hoshi-batch'));
    }
    if (url.startsWith(BASE_URL + '/?s=')) return new Response('<div></div>');
    throw new Error('Unexpected request ' + url);
  });
  const own = [{ title: 'Own', qualities: [{ quality: '720p', links: [{ host: 'MEGA', url: 'https://mega.nz/hoshi-own' }] }] }];
  const request = { source: 'nimegami' as const, id: 'hoshi-bridge-sub-indo', identity: { title: 'Hoshi Bridge', year: '2024' }, boxes: own };
  assert.deepEqual(urls(await getAnimeBatchDownloads(request)), ['https://mega.nz/hoshi-own']);
  recovered = true;
  assert.deepEqual(urls(await getAnimeBatchDownloads(request)), ['https://mega.nz/hoshi-own', 'https://terabox.com/hoshi-batch']);
});
