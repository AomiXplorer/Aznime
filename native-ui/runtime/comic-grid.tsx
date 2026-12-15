import React from 'react';
import { ComicGrid as Grid } from '../../components/comics/ComicGrid';
import { comicPosterSrc } from '../../components/comics/ComicCard';
import { usePathname, useSearchParams } from './router';
import { FeaturedStrip } from './featured-strip';

export function ComicGrid(props: React.ComponentProps<typeof Grid>) {
  const path = usePathname();
  const query = useSearchParams();
  if ((path !== '/webtoon' && path !== '/manhwa18') || query.get('q')) return <Grid {...props} />;
  const label = path === '/webtoon' ? 'Webtoon' : 'Manhwa 18+';
  const items = props.items.filter(item => item.poster).slice(0, 4).map(item => ({
    title: item.title, href: item.href, subtitle: item.meta || label, poster: comicPosterSrc(item, 240, 320)!,
  }));
  return <><FeaturedStrip label={label} action={'Baca ' + label} items={items}/><Grid {...props}/></>;
}
