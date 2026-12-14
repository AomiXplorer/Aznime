import { native } from './native';
import { publicApi } from './provider-client';
import { installPublicFetch } from './public-fetch';
const accounts = new Set(['/api/auth/me', '/api/auth/logout', '/api/history', '/api/history/sync', '/api/favorites']);
export function installClientFetch() {
  installPublicFetch(async (url, init) => {
    if (!accounts.has(url.pathname)) return publicApi(url, init);
    const result = await native('account', { path: url.pathname + url.search, method: init.method || 'GET', body: typeof init.body === 'string' ? init.body : null });
    return new Response(result.body, { status: result.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  });
}
