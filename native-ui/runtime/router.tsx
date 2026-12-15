import React, { useSyncExternalStore } from 'react';
const listeners = new Set<() => void>();
let refresh = 0;
export function currentPath() { return location.hash.slice(1) || '/'; }
export function notifyRoute() { for (const listener of listeners) listener(); }
if (typeof window !== 'undefined') window.addEventListener('popstate', notifyRoute);
export function navigate(path: string, replace = false) {
  if (!path.startsWith('/') || path.startsWith('//')) throw new Error('Rute tidak valid.');
  if (replace) history.replaceState({}, '', '#' + path); else history.pushState({}, '', '#' + path);
  window.scrollTo(0, 0); notifyRoute();
}
export function subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
export function useRoute() { return useSyncExternalStore(subscribe, () => currentPath() + '\n' + refresh, () => '/'); }
export function usePathname() { return new URL(useRoute().split('\n')[0], 'https://aznime.com').pathname; }
export function useSearchParams() { const route = useRoute().split('\n')[0]; return React.useMemo(() => new URLSearchParams(route.split('?')[1] || ''), [route]); }
const router = { push: (path: string) => navigate(path), replace: (path: string) => navigate(path, true), refresh: () => { refresh++; notifyRoute(); }, back: () => history.back(), prefetch: () => Promise.resolve() };
export function useRouter() { return router; }
export function redirect(path: string): never { throw Object.assign(new Error('Redirect'), { redirectTo: path }); }
export function notFound(): never { throw Object.assign(new Error('Halaman tidak ditemukan.'), { status: 404 }); }
export default React.forwardRef<HTMLAnchorElement, any>(function Link({ href, prefetch: _prefetch, replace, scroll: _scroll, onClick, children, ...props }, ref) {
  const destination = typeof href === 'string' ? href : href.pathname + (href.query ? '?' + new URLSearchParams(href.query) : '');
  return <a {...props} ref={ref} href={destination.startsWith('/') ? '#' + destination : destination} onClick={(event) => {
    onClick?.(event);
    if (event.defaultPrevented || !destination.startsWith('/') || props.target === '_blank') return;
    event.preventDefault(); navigate(destination, replace);
  }}>{children}</a>;
});
