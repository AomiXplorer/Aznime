import test from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { GET } from '../app/api/video/route';

test('BerkasDrive relay preserves byte ranges, source referer, and private caching', async (t) => {
  const previousToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  process.env.UPSTASH_REDIS_REST_TOKEN = '';
  t.after(() => {
    if (previousToken === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
    else process.env.UPSTASH_REDIS_REST_TOKEN = previousToken;
  });
  const url = 'https://stream-stor.berkasdrive.com/v/v1.public-sample';
  const ranges: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, options?: RequestInit) => {
    assert.equal(String(input), url);
    const headers = new Headers(options?.headers);
    assert.equal(headers.get('referer'), 'https://nimegami.id/');
    assert.equal(options?.redirect, 'error');
    const range = headers.get('range')!;
    ranges.push(range);
    const [start, end] = range.slice(6).split('-').map(Number);
    return new Response(new Uint8Array(end - start + 1), {
      status: 206,
      headers: { 'content-type': 'video/mp4', 'content-range': `bytes ${start}-${end}/9000000` },
    });
  });
  for (const range of [null, 'bytes=1048576-', 'bytes=0-3']) {
    const req = new NextRequest('https://aznime.com/api/video?u=' + encodeURIComponent(url), {
      headers: range ? { range } : {},
    });
    const response = await GET(req);
    assert.equal(response.status, 206);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal(response.headers.get('content-type'), 'video/mp4');
    await response.body?.cancel();
  }
  assert.deepEqual(ranges, ['bytes=0-4194303', 'bytes=1048576-5242879', 'bytes=0-3']);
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
  const invalidRange = await GET(new NextRequest('https://aznime.com/api/video?u=' + encodeURIComponent(url), {
    headers: { range: 'bytes=100-20' },
  }));
  assert.equal(invalidRange.status, 416);
  assert.equal(ranges.length, count);
});
