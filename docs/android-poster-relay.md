# Relay poster Android

APK Aznime mengambil poster /hentai dan /manhwa18 lewat `https://relay.aznime.com/api/img?u=<url>&w=320`,
bukan lewat aznime.com. Domain ini CNAME DNS-only ke `cname.vercel-dns.com`, jadi tidak melewati
Cloudflare dan tidak pernah kena Under Attack Mode atau challenge bot.

- Proyek Vercel: `aznime-relay` (akun nanaxren1-1312), root direktori berisi `package.json` dan `api/img.ts`.
- Domain kustom: `relay.aznime.com` (TXT verifikasi `_vercel.aznime.com` = `vc-domain-verify=relay.aznime.com,d6897a5d59f2aa3c70a6`).
- Hanya host poster yang diizinkan: nekopoi.care, www.nekopoi.care, mangasusuku.com, www.mangasusuku.com.
  Host lain dijawab 403. Balasan gambar di-cache 30 hari di edge.

Deploy ulang dari folder yang sama:

```sh
vercel deploy --prod --yes --token "$VERCEL_TOKEN_3"
```

`api/img.ts`:

```ts
export const config = { runtime: 'edge' };

const ALLOWED_HOSTS = new Set([
  'nekopoi.care',
  'www.nekopoi.care',
  'mangasusuku.com',
  'www.mangasusuku.com',
]);

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const MAX_BYTES = 8 * 1024 * 1024;

function deny(status: number, allow?: string) {
  return new Response(null, {
    status,
    headers: allow ? { Allow: allow, 'Cache-Control': 'no-store' } : { 'Cache-Control': 'no-store' },
  });
}

export default async function handler(request: Request): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return deny(405, 'GET, HEAD');

  const url = new URL(request.url);
  const raw = url.searchParams.get('u');
  if (!raw || raw.length > 2048) return deny(400);

  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    return deny(400);
  }

  const host = target.hostname.toLowerCase();
  if (
    target.protocol !== 'https:' ||
    (target.port && target.port !== '443') ||
    target.username ||
    target.password ||
    !ALLOWED_HOSTS.has(host)
  ) {
    return deny(403);
  }

  const referer = host.endsWith('nekopoi.care') ? 'https://nekopoi.care/' : 'https://mangasusuku.com/';

  let upstream: Response;
  try {
    upstream = await fetch(target.toString(), {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8',
        Referer: referer,
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    return deny(504);
  }

  const type = upstream.headers.get('content-type') || '';
  if (!upstream.ok || !type.startsWith('image/')) {
    await upstream.body?.cancel();
    return deny(502);
  }

  const declared = Number(upstream.headers.get('content-length') || 0);
  if (declared > MAX_BYTES) {
    await upstream.body?.cancel();
    return deny(502);
  }

  const headers: Record<string, string> = {
    'Content-Type': type,
    'Cache-Control': 'public, max-age=86400, s-maxage=31536000, stale-while-revalidate=604800',
    'X-Content-Type-Options': 'nosniff',
  };
  if (declared) headers['Content-Length'] = String(declared);

  return new Response(request.method === 'HEAD' ? null : upstream.body, { status: 200, headers });
}
```
