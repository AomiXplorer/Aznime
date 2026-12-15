import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Home, Search, CalendarDays, History, UserRound } from 'lucide-react';
import { Navbar } from '../components/Navbar';
import { HeroSection } from '../components/HeroSection';
import { getHome } from '../lib/scraper/anime';
import { withoutAdult } from '../lib/adult';
import { Footer } from '../components/Footer';
import { PreferencesEffect } from '../components/settings/PreferencesEffect';
import { AnimeGridSkeleton } from '../components/Skeleton';
import { ErrorState } from '../components/ErrorState';
import { AuthProvider } from './runtime/auth';
import Link, { currentPath, navigate, useRoute } from './runtime/router';
import { native } from './runtime/native';
import { installClientFetch } from './runtime/client-fetch';
import { preferencesCookie } from '../lib/preferences';
import { routes, layouts } from './generated/pages';

installClientFetch();

async function expand(node: any): Promise<any> {
  if (Array.isArray(node)) return Promise.all(node.map(expand));
  if (!React.isValidElement(node)) return node;
  const type: any = node.type;
  const props: any = node.props;
  if (typeof type === 'function' && (type.__aznimeServerComponent || type.constructor.name === 'AsyncFunction')) return expand(await type(props));
  if (props.children !== undefined) return React.cloneElement(node as any, { children: await expand(props.children) });
  return node;
}

function routeMatch(path: string) {
  const url = new URL(path, 'https://aznime.com');
  for (const entry of routes) {
    const matched = new RegExp(entry.pattern).exec(url.pathname);
    if (!matched) continue;
    const params = Object.fromEntries(entry.keys.map((key: string, i: number) => [key.replace('...', ''), key.startsWith('...') ? matched[i + 1].split('/').map(decodeURIComponent) : decodeURIComponent(matched[i + 1])]));
    return { entry, params, searchParams: Object.fromEntries(url.searchParams) };
  }
  return null;
}

/* Rendered pages stay in memory for a short while. Going back, or tapping a
   link whose page was already prefetched, therefore paints from the same tree
   instead of waiting for the provider a second time. The key includes the
   preference cookie so a changed filter never serves the old page. */
const PAGE_TTL = 90_000;
const PAGE_LIMIT = 12;
const MAX_PREFETCH = 3;
const rendered = new Map<string, { value: React.ReactNode; until: number }>();
const running = new Map<string, Promise<React.ReactNode>>();

function pageKey(path: string) {
  return path + '\u0000' + document.cookie;
}

function remember(key: string, value: React.ReactNode) {
  rendered.delete(key);
  rendered.set(key, { value, until: Date.now() + PAGE_TTL });
  while (rendered.size > PAGE_LIMIT) rendered.delete(rendered.keys().next().value as string);
}

async function renderRoute(path: string): Promise<React.ReactNode> {
  const match = routeMatch(path);
  if (!match) throw new Error('Halaman tidak ditemukan.');
  const module = await match.entry.load();
  let element: React.ReactNode = React.createElement(module.default, { params: Promise.resolve(match.params), searchParams: Promise.resolve(match.searchParams) });
  for (const layout of layouts.filter((item) => path.split('?')[0].startsWith(item.path))) {
    const wrapper = await layout.load();
    element = React.createElement(wrapper.default, { children: element });
  }
  return expand(element);
}

function loadPage(path: string): Promise<React.ReactNode> {
  const key = pageKey(path);
  const hit = rendered.get(key);
  if (hit && hit.until > Date.now()) return Promise.resolve(hit.value);
  const pending = running.get(key);
  if (pending) return pending;
  const task = renderRoute(path).then((value) => {
    remember(key, value);
    return value;
  }).finally(() => running.delete(key));
  running.set(key, task);
  return task;
}

/* Account pages change after every action, so they are rendered on demand and
   never prefetched in the background. */
const ON_DEMAND = /^\/(?:profile|settings|credit|history|favorites|search|login|maintenance)(?:[/?#]|$)/;

/** Renders a page without mounting it, so the following tap paints at once. */
function prefetch(path: string) {
  if (!path.startsWith('/') || path.startsWith('//') || ON_DEMAND.test(path)) return;
  const key = pageKey(path);
  const hit = rendered.get(key);
  if ((hit && hit.until > Date.now()) || running.has(key) || running.size >= MAX_PREFETCH) return;
  loadPage(path).catch(() => {});
}

function idle(run: () => void) {
  if ('requestIdleCallback' in window) window.requestIdleCallback(run, { timeout: 1200 });
  else setTimeout(run, 240);
}

function anchorTarget(node: EventTarget | null): string | null {
  const anchor = (node as HTMLElement | null)?.closest?.('a');
  const value = anchor?.getAttribute('href') || '';
  return value.startsWith('#/') ? value.slice(1) : null;
}

// The same read is shared with HomePage via the public worker cache. The hero
// becomes interactive before the archive, rankings and comic providers return.
function HomePreview() {
  const [items, setItems] = useState<React.ComponentProps<typeof HeroSection>['items']>([]);
  useEffect(() => {
    let active = true;
    getHome(1).then(home => {
      if (active) setItems(withoutAdult(home.featured).slice(0, 6));
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  return items.length ? <HeroSection items={items}/> : null;
}

/**
 * Warm the pages the reader is most likely to open next: the episode links of
 * the page being watched first, then the cards already on screen.
 */
function useNeighbourPrefetch(ready: boolean, route: string) {
  useEffect(() => {
    if (!ready) return;
    const main = document.getElementById('main-content');
    if (!main) return;
    const episodes: string[] = [];
    const nearby: string[] = [];
    const height = window.innerHeight;
    for (const anchor of Array.from(main.querySelectorAll('a[href^="#/"]')) as HTMLAnchorElement[]) {
      const path = (anchor.getAttribute('href') || '').slice(1);
      if (!path.startsWith('/') || episodes.includes(path) || nearby.includes(path)) continue;
      if (/^\/(?:hentai\/watch|watch)\//.test(path)) {
        episodes.push(path);
        continue;
      }
      const box = anchor.getBoundingClientRect();
      if (box.top < height * 1.3 && box.bottom > -240) nearby.push(path);
    }
    [...episodes.slice(0, 2), ...nearby.slice(0, 3)].forEach((path) => idle(() => prefetch(path)));
  }, [ready, route]);
}

function Content() {
  const route = useRoute();
  const [page, setPage] = useState<React.ReactNode>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = React.useRef<React.ReactNode>(null);
  current.current = page;
  useEffect(() => {
    const path = currentPath();
    let live = true;
    setError(null);
    const hit = rendered.get(pageKey(path));
    if (hit && hit.until > Date.now()) {
      setPage(hit.value); setLoading(false); setPending(false);
      return () => { live = false; };
    }
    /* A prefetched render that is still in flight keeps the current page on
       screen; a thin bar reports progress instead of a skeleton flash. */
    const keep = current.current !== null && running.has(pageKey(path));
    setPending(keep);
    setLoading(!keep);
    loadPage(path).then((value) => {
      if (!live) return;
      setPage(value); setLoading(false); setPending(false);
    }).catch((problem) => {
      if (!live) return;
      if (problem.redirectTo) { navigate(problem.redirectTo, true); return; }
      setError(problem.message || 'Halaman belum bisa dimuat.'); setLoading(false); setPending(false);
    });
    return () => { live = false; };
  }, [route]);
  useEffect(()=>{if(!loading){const anchor=new URL(currentPath(),'https://aznime.com').hash.slice(1);if(anchor)document.getElementById(decodeURIComponent(anchor))?.scrollIntoView();}},[loading]);
  useNeighbourPrefetch(!loading && !error, route);
  return <main id="main-content" className="flex-1">
    {pending ? <div className="native-progress" role="progressbar" aria-label="Memuat halaman" /> : null}
    {loading ? <>{currentPath() === '/' && <HomePreview/>}<div className="mx-auto max-w-7xl px-4 py-8"><AnimeGridSkeleton count={6} /></div></> : error ? <div className="mx-auto max-w-7xl px-4 py-8"><ErrorState title="Halaman belum tersedia" message={error} /></div> : <>{page}{currentPath().startsWith('/profile') && <div className="mx-auto max-w-7xl px-4 pb-6"><button className="text-[13px] text-zinc-400 underline underline-offset-4" onClick={()=>{void native('extras');}}>Notifikasi aplikasi &amp; Telegram</button>
        <Link href="/settings" className="ml-5 text-[13px] text-zinc-400 underline underline-offset-4">Pengaturan</Link>
        <Link href="/credit" className="ml-5 text-[13px] text-zinc-400 underline underline-offset-4">Credit</Link></div>}</>}
  </main>;
}

function BottomNavigation() {
  const route = useRoute().split('\n')[0].split('?')[0];
  const hidden = route.startsWith('/watch/') || route.startsWith('/hentai/watch/') || /\/(?:komik|webtoon|manhwa18)\/[^/]+\/[^/]+$/.test(route);
  if (hidden) return null;
  const items = [['/', 'Beranda', Home], ['/anime', 'Katalog', Search], ['/schedule', 'Jadwal', CalendarDays], ['/history', 'Riwayat', History], ['/profile', 'Akun', UserRound]] as const;
  return <nav aria-label="Navigasi aplikasi" className="native-bottom-nav fixed inset-x-0 bottom-0 z-40 flex border-t border-line bg-canvas">
    {items.map(([href, text, Icon]) => <Link key={href} href={href} aria-current={route === href ? 'page' : undefined} className={`flex min-h-14 flex-1 flex-col items-center justify-center gap-1 text-[10px] ${route === href ? 'text-accent-soft' : 'text-zinc-400'}`}><Icon className="h-[19px] w-[19px]" /><span>{text}</span></Link>)}
  </nav>;
}

async function start() {
  const bootstrap = await native('bootstrap');
  document.cookie = preferencesCookie(bootstrap.preferences, true);
  document.documentElement.classList.toggle('reduce-motion', bootstrap.preferences.reduceMotion);
  document.addEventListener('click', (event) => {
    if (!event.isTrusted) return;
    const anchor = (event.target as HTMLElement)?.closest('a');
    if (!anchor) return;
    const value = anchor.getAttribute('href') || '';
    if (value.startsWith('#/')) return;
    if (value.startsWith('#')) { event.preventDefault(); document.getElementById(decodeURIComponent(value.slice(1)))?.scrollIntoView({behavior:document.documentElement.dataset.reduceMotion==='true'?'instant':'smooth'});return; }
    if (value.startsWith('/') && !value.startsWith('//')) { event.preventDefault(); navigate(value); return; }
    if (anchor.dataset.inApp === '1' && /^https:/i.test(value)) {
      /* Sumber yang menolak dibingkai tetap diputar di dalam aplikasi: halaman
         dibuka sebagai dokumen penuh, bukan iframe. */
      event.preventDefault();
      void native('browser', { url: value, title: anchor.dataset.title || '' }).catch(() => { void native('external', { url: value }); });
      return;
    }
    if (/^(https:|mailto:)/i.test(value)) { event.preventDefault(); void native('external', { url: value }); }
    else if (!value.startsWith('#')) event.preventDefault();
  }, true);
  // Intent prefetch: the page is usually ready before the finger lifts.
  document.addEventListener('pointerdown', (event) => { const path = anchorTarget(event.target); if (path) prefetch(path); }, { capture: true, passive: true });
  document.addEventListener('pointerover', (event) => { if ((event as PointerEvent).pointerType !== 'touch') { const path = anchorTarget(event.target); if (path) prefetch(path); } }, { capture: true, passive: true });
  (window as any).__aznimeNavigate = navigate;
  (window as any).__aznimePrefetch = prefetch;
  void native('ready');
  createRoot(document.getElementById('app')!).render(<AuthProvider><PreferencesEffect /><Navbar /><Content /><Footer /><BottomNavigation /></AuthProvider>);
}
start().catch((error) => { const root = document.getElementById('app')!; root.textContent = error.message; root.className = 'p-6 text-sm text-zinc-300'; });
