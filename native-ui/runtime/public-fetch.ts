import { native } from './native';
declare global { var __aznimeRawFetch: typeof fetch; }

function upstreamResponse(response: Response, requested: string): Response {
  const code = Number(response.headers.get('X-Aznime-Status') || response.status);
  const headers = new Headers(response.headers);
  const mime = headers.get('X-Aznime-Content-Type');
  if (mime) headers.set('Content-Type', mime);
  return new Proxy(response, { get(target, property) {
    if (property === 'status') return code;
    if (property === 'ok') return code >= 200 && code < 300;
    if (property === 'url') return response.headers.get('X-Aznime-Url') || requested;
    if (property === 'headers') return headers;
    if (property === 'clone') return () => upstreamResponse(target.clone(), requested);
    const value = Reflect.get(target, property, target);
    return typeof value === 'function' ? value.bind(target) : value;
  } });
}

export function installPublicFetch(localApi?: (url: URL, init: RequestInit) => Promise<Response>) {
  const original = globalThis.fetch.bind(globalThis);
  globalThis.__aznimeRawFetch = original;
  let transport: Promise<string> | undefined;
  globalThis.fetch = async (input, options = {}) => {
    const requested = input instanceof Request ? input.url : String(input);
    const url = new URL(requested, 'https://aznime.com');
    const init: RequestInit = input instanceof Request ? { method: input.method, headers: input.headers, ...options } : options;
    if (url.origin === 'https://aznime.com' && url.pathname.startsWith('/api/') && localApi) return localApi(url, init);
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    const method = (init.method || 'GET').toUpperCase();
    if (method === 'GET' || method === 'HEAD') {
      const query = new URLSearchParams({ u: url.href, method, redirect: init.redirect || 'follow' });
      const response = await original(`/native/source?${query}`, {
        signal: init.signal,
        headers: { 'X-Aznime-Headers': encodeURIComponent(JSON.stringify(headers)), 'X-Aznime-Transport': await (transport ||= native('transport')) },
        cache: init.cache,
      });
      return upstreamResponse(response, url.href);
    }
    const result = await native('publicPost', { url: url.href, method, headers, body: String(init.body || '') });
    return new Response(result.body, { status: result.status, headers: result.headers });
  };
}
