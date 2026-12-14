import React from 'react';
import { ComicGrid as Grid } from '../../components/comics/ComicGrid';
import { comicPosterSrc } from '../../components/comics/ComicCard';
import Link, { usePathname, useSearchParams } from './router';

/** Reuse real catalogue results so the feature strip needs no second API call. */
export function ComicGrid(props: React.ComponentProps<typeof Grid>) {
  const path = usePathname();
  const query = useSearchParams();
  if (path !== '/webtoon' || query.get('q')) return <Grid {...props} />;
  const featured = props.items.filter(item => item.poster).slice(0, 4);
  if (!featured.length) return <Grid {...props} />;
  return <>
    <section aria-label="Pilihan Webtoon" className="mb-7 flex snap-x snap-mandatory gap-3 overflow-x-auto">
      {featured.map((item, i) => (
        <Link key={item.id} href={item.href}
          className="flex min-h-36 w-[90%] max-w-md shrink-0 snap-start items-center gap-4 overflow-hidden rounded-md bg-[#191616] pr-4">
          <img src={comicPosterSrc(item, 240, 320) || undefined} alt="" width="108" height="144"
            className="h-36 w-[108px] shrink-0 object-cover" decoding="async" loading={i ? 'lazy' : 'eager'} />
          <div className="min-w-0">
            <p className="text-xs text-zinc-400">{item.meta || 'Webtoon'}</p>
            <h2 className="mt-1 line-clamp-2 font-display text-lg font-semibold leading-tight">{item.title}</h2>
            <span className="mt-3 block text-xs font-semibold text-rose-300">Baca Webtoon →</span>
          </div>
        </Link>
      ))}
    </section>
    <Grid {...props}/>
  </>;
}
