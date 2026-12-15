import test from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { GET } from '../app/api/video/route';
import { parseRange } from '../lib/media-range';
import { forgetMediaTail, prefetchMediaTail, readMediaTail } from '../lib/media-tail';

const MEDIA = 'https://stream-stor.berkasdrive.com/v/v1.public-sample';

test('BerkasDrive relay meneruskan rentang byte tanpa memotong 4 MB', async (t) => {
  const previousToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  process.env.UPSTASH_REDIS_REST_TOKEN = '';
  t.after(() => {
    forgetMediaTail(MEDIA);
    if (previousToken === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
    else process.env.UPSTASH_REDIS_REST_TOKEN = previousToken;
  });
  const ranges: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, options?: RequestInit) => {
    assert.equal(String(input), MEDIA);
    const headers = new Headers(options?.headers);
    assert.equal(headers.get('referer'), 'https://nimegami.id/');
    assert.equal(options?.redirect, 'error');
    const range = headers.get('range')!;
    ranges.push(range);
    const [start, end] = range.slice(6).split('-').map((value) => (value === '' ? null : Number(value)));
    const last = end ?? start! + 15;
    return new Response(new Uint8Array(last - start! + 1), {
      status: 206,
      headers: {
        'content-type': 'video/mp4',
        'content-range': `bytes ${start}-${last}/9000000`,
        'content-length': String(last - start! + 1),
      },
    });
  });

  for (const range of [null, 'bytes=1048576-', 'bytes=0-3', 'bytes=-2048']) {
    const request = new NextRequest('https://aznime.com/api/video?u=' + encodeURIComponent(MEDIA), {
      headers: range ? { range } : {},
    });
    const response = await GET(request);
    assert.equal(response.status, 206);
    assert.equal(response.headers.get('content-type'), 'video/mp4');
    assert.equal(response.headers.get('cache-control'), 'private, max-age=3600');
    await response.body?.cancel();
  }
  /* Rentang besar tidak lagi dipotong: 9000000- tetap 9000000-. */
  assert.deepEqual(ranges, ['bytes=0-', 'bytes=1048576-', 'bytes=0-3', 'bytes=-2048']);

  const count = ranges.length;
  for (const target of [
    'https://stream-stor.berkasdrive.com:8443/v/token',
    'https://user:pass@stream-stor.berkasdrive.com/v/token',
    'https://stream-stor.berkasdrive.com/arbitrary',
    'https://example.org/v/token',
  ]) {
    const result = await GET(new NextRequest('https://aznime.com/api/video?u=' + encodeURIComponent(target)));
    assert.ok([400, 403].includes(result.status));
  }
  for (const invalid of ['bytes=100-20', 'bytes=0-4,8-10', 'bytes=abc']) {
    const response = await GET(new NextRequest('https://aznime.com/api/video?u=' + encodeURIComponent(MEDIA), {
      headers: { range: invalid },
    }));
    assert.equal(response.status, 416);
  }
  assert.equal(ranges.length, count);
});

test('parseRange menerima bentuk rentang yang dipakai pemutar media', () => {
  assert.deepEqual(parseRange(null), { header: 'bytes=0-', start: 0, end: null });
  assert.deepEqual(parseRange('bytes=0-'), { header: 'bytes=0-', start: 0, end: null });
  assert.deepEqual(parseRange('bytes=10-20'), { header: 'bytes=10-20', start: 10, end: 20 });
  assert.deepEqual(parseRange('bytes=-2048'), { header: 'bytes=-2048', start: null, end: null });
  for (const invalid of ['bytes=20-10', 'bytes=0-4,8-10', 'bytes=', 'items=0-1']) {
    assert.equal(parseRange(invalid), null);
  }
});

test('potongan ekor BerkasDrive dipakai ulang saat pemutar meminta moov', async (t) => {
  forgetMediaTail(MEDIA);
  const calls: string[] = [];
  t.after(() => forgetMediaTail(MEDIA));
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, options?: RequestInit) => {
    const range = new Headers(options?.headers).get('range')!;
    calls.push(range);
    assert.equal(range, 'bytes=-1048576');
    const start = 9000000 - 1048576;
    return new Response(new Uint8Array(1048576).fill(7), {
      status: 206,
      headers: { 'content-range': `bytes ${start}-8999999/9000000` },
    });
  });

  await prefetchMediaTail(MEDIA);
  const slice = readMediaTail(MEDIA, 8999999 - 1024, 8999999);
  assert.ok(slice);
  assert.equal(slice!.total, 9000000);
  assert.equal(slice!.bytes.length, 1025);
  assert.deepEqual(calls, ['bytes=-1048576']);

  /* Jendela di luar potongan tidak boleh dijawab dari memori. */
  assert.equal(readMediaTail(MEDIA, 0, 100), null);

  const request = new NextRequest('https://aznime.com/api/video?u=' + encodeURIComponent(MEDIA), {
    headers: { range: 'bytes=8998000-' },
  });
  const response = await GET(request);
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('content-range'), 'bytes 8998000-8999999/9000000');
  assert.equal(response.headers.get('content-length'), '2000');
});
