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

function Content() {
  const route = useRoute();
  const home = React.useRef<{key: string; until: number; value: React.ReactNode} | null>(null);
  const [page, setPage] = useState<React.ReactNode>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const path = currentPath();
    const key = route + document.cookie;
    if (path === '/' && home.current?.key === key && home.current.until > Date.now()) {
      setPage(home.current.value); setError(null); setLoading(false);
      return;
    }
    let live = true; setLoading(true); setError(null);
    const run = async () => {
      const match = routeMatch(currentPath());
      if (!match) throw new Error('Halaman tidak ditemukan.');
      const module = await match.entry.load();
      let element: React.ReactNode = React.createElement(module.default, { params: Promise.resolve(match.params), searchParams: Promise.resolve(match.searchParams) });
      for (const layout of layouts.filter((item) => currentPath().split('?')[0].startsWith(item.path))) {
        const wrapper = await layout.load(); element = React.createElement(wrapper.default, { children: element });
      }
      const result = await expand(element);
      if (live && path === '/' && React.isValidElement(result) && result.type === React.Fragment)
        home.current = {key, value:result, until: Date.now() + 60000};
      return result;
    };
    run().then((value) => { if (live) { setPage(value); setLoading(false); } }).catch((problem) => {
      if (!live) return;
      if (problem.redirectTo) { navigate(problem.redirectTo, true); return; }
      setError(problem.message || 'Halaman belum bisa dimuat.'); setLoading(false);
    });
    return () => { live = false; };
  }, [route]);
  useEffect(()=>{if(!loading){const anchor=new URL(currentPath(),'https://aznime.com').hash.slice(1);if(anchor)document.getElementById(decodeURIComponent(anchor))?.scrollIntoView();}},[loading]);
  return <main id="main-content" className="flex-1">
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
    if (/^(https:|mailto:)/i.test(value)) { event.preventDefault(); void native('external', { url: value }); }
    else if (!value.startsWith('#')) event.preventDefault();
  }, true);
  (window as any).__aznimeNavigate = navigate;
  void native('ready');
  createRoot(document.getElementById('app')!).render(<AuthProvider><PreferencesEffect /><Navbar /><Content /><Footer /><BottomNavigation /></AuthProvider>);
}
start().catch((error) => { const root = document.getElementById('app')!; root.textContent = error.message; root.className = 'p-6 text-sm text-zinc-300'; });
