import test from 'node:test';
import assert from 'node:assert/strict';
import { mapNimegamiDetail, nimegamiCard, nimegamiServers, nimegamiSlug } from './nimegami';
import { malzAnimeIdFromSlug, malzAnimeSlug, malzEpisodeIdFromSlug, malzEpisodeSlug, malzServersToMirrors, malzStatusLabel, malzToCard } from './malz';
import { mergeAnimeCards, normalizeTitle } from './sources';
import { parseListing, parseAnimeDetail, type NimegamiDetail } from './scrapers/nimegami.mjs';

// Fields observed in the uploaded Nimegami client's public detail sample.
function detail(): NimegamiDetail {
  return {
    title: 'Kimetsu no Yaiba', englishTitle: 'Demon Slayer: Kimetsu no Yaiba',
    thumbnail: 'https://nimegami.id/_next/image/?url=%2Fassets%2Fposter.jpg',
    originalThumbnail: 'https://nimegami.id/assets/poster.jpg',
    banner: null, synopsis: 'Kisah Tanjiro.', rating: 9.9,
    metadata: { Judul: 'Kimetsu no Yaiba', Tipe: 'TV Series', Status: 'Tamat', Musim: 'Spring 2019', Studio: 'ufotable' },
    genres: [{ name: 'Action', url: 'https://nimegami.id/category/action/' }],
    episodes: [
      { number: 1, type: 'episode', title: null, sources: [] },
      { number: 2, type: 'episode', title: 'Episode 2', sources: [] },
      { number: 2, type: 'episode', title: 'Episode 2', sources: [] },
      { number: 1, type: 'special', title: 'Special', sources: [] },
    ],
    downloads: [],
    iframeSources: [
      { provider: 'Komikcast', quality: '360p', episode: 1, episodeType: 'episode', iframeUrl: 'https://www.mp4upload.com/embed-p23gikyo7ugb.html' },
      { provider: 'HiAnime', quality: '1080p', episode: 1, episodeType: 'episode', iframeUrl: 'https://hianime-play.halahgan.com/?anime=1038&episode=13381&quality=1080&audio=sub&lang=id' },
    ],
  };
}

test('Nimegami maps detail, metadata and unique regular episodes without mixing specials', () => {
  const result = mapNimegamiDetail('kimetsu-no-yaiba-sub-indo-1', detail());
  assert.equal(result.anime.judul, 'Kimetsu no Yaiba');
  assert.equal(result.anime.sinonim, 'Demon Slayer: Kimetsu no Yaiba');
  assert.equal(result.anime.poster, 'https://nimegami.id/assets/poster.jpg');
  assert.equal(result.anime.tahun, '2019');
  assert.equal(malzStatusLabel(result.anime.status), 'Completed');
  assert.deepEqual(result.episodes.map((episode) => episode.episode), ['2', '1']);
  assert.equal(result.episodes[1].id, 'kimetsu-no-yaiba-sub-indo-1#1');
});

test('Nimegami URL namespaces round-trip and keep old source links recognizable', () => {
  const slug = 'kimetsu-no-yaiba-sub-indo-1';
  assert.equal(malzAnimeIdFromSlug(malzAnimeSlug(slug)), slug);
  assert.equal(malzEpisodeIdFromSlug(malzEpisodeSlug(slug + '#1', 'Kimetsu no Yaiba', '1')), slug + '#1');
  assert.equal(malzAnimeIdFromSlug('anisail-black-clover-123'), 'black-clover-123');
  assert.equal(malzAnimeIdFromSlug('sanka-black-clover-123'), 'black-clover-123');
  assert.throws(() => nimegamiSlug('https://example.org/internal'));
  assert.throws(() => nimegamiSlug('/anime/private/'));
});

test('only matching public episode embeds become mirrors, with duplicate URLs removed', () => {
  const data = detail();
  data.iframeSources.push(
    { ...data.iframeSources[0] },
    { ...data.iframeSources[0], episode: 2, iframeUrl: 'https://www.mp4upload.com/embed-other.html' },
    { ...data.iframeSources[0], iframeUrl: 'javascript:alert(1)' },
    { ...data.iframeSources[0], iframeUrl: 'https://nimegami.id/series/streaming/1/' },
    { ...data.iframeSources[0], iframeUrl: 'https://user:pass@example.org/' },
    { ...data.iframeSources[0], episodeType: 'special', iframeUrl: 'https://example.org/special' },
  );
  const servers = nimegamiServers(data, '1');
  assert.equal(servers.length, 2);
  assert.equal(servers[1].kualitas, '1080p');
  const mirrors = malzServersToMirrors(servers);
  assert.ok(mirrors.every((server) => server.provider === 'nimegami'));
  assert.match(mirrors[0].url || '', /mp4upload\.com/);
  assert.deepEqual(nimegamiServers(data, '99'), []);
});

test('Nimegami cards deduplicate against Hidori aliases and preserve separate seasons', () => {
  const make = (title: string, slug: string) => nimegamiCard({
    title, url: 'https://nimegami.id/' + slug + '/', thumbnail: null, originalThumbnail: null,
    format: 'SERIES', rating: null, status: 'ONGOING', lastEpisode: null, year: '2026', meta: null, updatedAt: null,
  });
  const first = mapNimegamiDetail('kimetsu-no-yaiba-sub-indo-1', detail()).anime;
  // Use the real adapter mapper and existing cross-source merge.
  const merged = mergeAnimeCards([], [
    malzToCard(first),
    malzToCard(make('One Punch Man 2nd Season', 'one-punch-man-2')),
    malzToCard(make('One Punch Man II', 'one-punch-man-ii')),
    malzToCard(make('One Punch Man 3rd Season', 'one-punch-man-3')),
  ], new Set([normalizeTitle('Demon Slayer: Kimetsu no Yaiba')]));
  assert.deepEqual(merged.map((card) => card.title), ['One Punch Man 2nd Season', 'One Punch Man 3rd Season']);
});


test('uploaded listing parser preserves original posters and pagination', () => {
  const parsed = parseListing(
    '<article class="anime-card"><a class="card-title" href="/naruto-sub-indo/">Naruto</a><img src="/poster.webp"></article><nav class="pagination"><a href="/anime/?page=2" aria-label="Berikutnya">2</a></nav>',
    'https://nimegami.id/anime/',
  );
  assert.equal(parsed.items[0].title, 'Naruto');
  assert.equal(parsed.items[0].originalThumbnail, 'https://nimegami.id/poster.webp');
  assert.equal(parsed.pagination.nextUrl, 'https://nimegami.id/anime/?page=2');
  assert.throws(() => parseAnimeDetail('<html></html>', 'https://nimegami.id/'), /title not found/i);
});

test('standalone movie embeds use one feature while missing series episode data stays empty', () => {
  const data = detail();
  data.episodes = [];
  data.iframeSources = [{ provider: 'MP4upload', episodeType: 'movie', iframeUrl: 'https://www.mp4upload.com/embed-feature.html' }];
  assert.equal(mapNimegamiDetail('feature', data).episodes.length, 0);
  data.metadata.Tipe = 'Movie';
  assert.equal(mapNimegamiDetail('feature', data).episodes[0].id, 'feature#1');
  assert.equal(nimegamiServers(data, '1').length, 1);
});
