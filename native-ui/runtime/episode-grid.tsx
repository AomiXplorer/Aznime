import React from 'react';
import { NekopoiGrid as Grid } from '../../components/NekopoiGrid';
import { nekopoiCardHref } from '../../lib/nekopoi-links';
import { usePathname, useSearchParams } from './router';
import { FeaturedStrip } from './featured-strip';

export function NekopoiGrid(props: React.ComponentProps<typeof Grid>) {
  const path = usePathname();
  const query = useSearchParams();
  if (path !== '/hentai' || query.get('q') || Number(query.get('page')) > 1) return <Grid {...props}/>;
  const items = props.items.filter(item => item.poster && item.slug).slice(0, 4).map(item => ({
    title: item.seriesTitle || item.title, href: nekopoiCardHref(item), poster: item.poster!,
    subtitle: item.episode ? 'Episode ' + item.episode : 'Seri · 18+',
  }));
  return <><FeaturedStrip label="Hentai" action="Buka" items={items}/><Grid {...props}/></>;
}
