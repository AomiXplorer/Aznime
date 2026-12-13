import assert from 'node:assert/strict';
import test from 'node:test';
import { batchReleaseYear, matchesBatchIdentity, mergeBatchBoxes, nimegamiBatchBoxes } from './batch-downloads';
import type { NimegamiDetail, NimegamiLink } from './scrapers/nimegami.mjs';

const link = (overrides: Partial<NimegamiLink> = {}): NimegamiLink => ({
  id: 'a', provider: 'BerkasDrive', quality: '720P', kind: 'batch', episode: null,
  episodeType: 'episode', mode: 'external', url: 'https://nimegami.id/title/download/batch/720p/abc/',
  playUrl: 'https://nimegami.id/title/streaming/batch/720p/abc/', ...overrides,
});

test('batch mapping keeps published download URLs, resolutions and separate parts without episode/player links', () => {
  const sample = { downloads: [
    link(), link(), link({ provider: 'TeraBox', url: 'https://terabox.com/s/batch' }),
    link({ kind: 'episode', url: 'https://example.org/episode' }),
    link({ url: null }), link({ url: 'javascript:alert(1)' }),
    link({ url: 'https://user:secret@example.org/archive' }),
    link({ mode: 'embed', url: 'https://example.org/embed' }),
    link({ streamOnly: true, url: 'https://example.org/video' }),
    link({ url: 'https://nimegami.id/title/streaming/batch/720p/abc/' }),
    link({ url: 'https://mega.nz/part2', batchGroup: 'Paket lengkap', batchPart: 2, batchStart: 13, batchEnd: 24, quality: '480p' }),
  ] } as NimegamiDetail;
  const boxes = nimegamiBatchBoxes(sample);
  assert.equal(boxes.length, 2);
  assert.deepEqual(boxes[0].qualities[0], { quality: '720p', links: [
    { host: 'BerkasDrive', url: 'https://nimegami.id/title/download/batch/720p/abc/' },
    { host: 'TeraBox', url: 'https://terabox.com/s/batch' },
  ] });
  assert.match(boxes[1].title, /Paket lengkap.*Episode 13–24.*Bagian 2/);
});

test('batch merging deduplicates exact destinations across providers without discarding distinct archives', () => {
  const box = (urls: string[]) => ({ title: 'Batch', qualities: [{ quality: '720p', links: urls.map(url => ({ host: 'Host', url })) }] });
  const first = box(['https://example.org/shared', 'https://example.org/one']);
  const second = box(['https://example.org/shared', 'https://example.org/two']);
  const before = structuredClone(first);
  const boxes = mergeBatchBoxes([first], [second]);
  assert.deepEqual(boxes.flatMap(b => b.qualities.flatMap(q => q.links.map(l => l.url))), [
    'https://example.org/shared', 'https://example.org/one', 'https://example.org/two',
  ]);
  assert.deepEqual(first, before);
});

test('published filename ranges keep split archives separate without guessing ranges for other hosts', () => {
  const boxes = nimegamiBatchBoxes({ downloads: [
    link({ filename: '[nimegami]-gachiakuta-01-12-(720p).rar' }),
    link({ filename: '_Nimegami_Gachiakuta_13-24_720p_.rar', url: 'https://example.org/part2' }),
    link({ provider: 'TeraBox', url: 'https://terabox.com/unlabeled' }),
  ] } as NimegamiDetail);
  assert.equal(boxes.length, 3);
  assert.match(boxes[0].title, /Episode 1–12/);
  assert.match(boxes[1].title, /Episode 13–24/);
  assert.doesNotMatch(boxes[2].title, /Episode/);
});

test('release year ignores viewer counters and uses release metadata', () => {
  assert.equal(batchReleaseYear({ Views: '2019', Released: '6 April 2024' }), '2024');
  assert.equal(batchReleaseYear({ Views: '2019' }), undefined);
});

test('batch identity uses exact titles and aliases with season, year, format and part checks', () => {
  assert.ok(matchesBatchIdentity({ title: 'BATCH Gachiakuta Subtitle Indonesia' }, { title: 'Gachiakuta' }));
  assert.ok(matchesBatchIdentity({ title: 'One Punch Man Season 2', year: '2019' }, { title: 'One Punch Man II', year: '2019' }));
  assert.ok(matchesBatchIdentity({ title: 'Demon Slayer', altTitles: ['Kimetsu no Yaiba'], year: '2019' }, { title: 'Kimetsu no Yaiba', year: '2019' }));
  assert.ok(matchesBatchIdentity({ title: 'Kimetsu no Yaiba Season 4 Hashira Geiko-hen', altTitles: ['Kimetsu no Yaiba: Hashira Geiko-hen'], year: '2024' }, { title: 'Kimetsu no Yaiba: Hashira Geiko-hen', year: '2024' }));
  assert.equal(matchesBatchIdentity({ title: 'One Punch Man Season 2', altTitles: ['One Punch Man'] }, { title: 'One Punch Man' }), false);
  assert.equal(matchesBatchIdentity({ title: 'One Punch Man 2', altTitles: ['One Punch Man'], year: '2019' }, { title: 'One Punch Man 3', altTitles: ['One Punch Man'], year: '2019' }), false);
  assert.equal(matchesBatchIdentity({ title: 'Berserk', year: '1997' }, { title: 'Berserk', year: '2016' }), false);
  assert.equal(matchesBatchIdentity({ title: 'Example', type: 'TV' }, { title: 'Example', type: 'Movie' }), false);
  assert.equal(matchesBatchIdentity({ title: 'Example Part 2', altTitles: ['Example'] }, { title: 'Example' }), false);
  assert.equal(matchesBatchIdentity({ title: 'Naruto' }, { title: 'Boruto: Naruto Next Generations' }), false);
  assert.equal(matchesBatchIdentity({ title: '東京', altTitles: ['OP'] }, { title: 'OP' }), false);
});
