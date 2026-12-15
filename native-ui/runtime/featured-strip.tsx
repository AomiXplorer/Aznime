import React, { useState } from 'react';
import Link from './router';

type Feature = { href: string; title: string; poster: string; subtitle: string };

function Cover({item, eager}: {item: Feature; eager: boolean}) {
  const [failed, setFailed] = useState(false);
  if (failed) return <span aria-hidden className="grid h-36 w-[108px] shrink-0 place-items-center bg-black/40 text-3xl font-semibold text-zinc-400">{item.title.slice(0,1)}</span>;
  return <img src={item.poster} alt="" width="108" height="144" onError={() => setFailed(true)}
    className="h-36 w-[108px] shrink-0 object-cover" decoding="async" loading={eager ? 'eager' : 'lazy'} />;
}

export function FeaturedStrip({ label, action, items }: {label: string; action: string; items: Feature[]}) {
  if (!items.length) return null;
  return <section aria-label={'Pilihan ' + label} className="mb-7 flex snap-x snap-mandatory gap-3 overflow-x-auto">
    {items.map((item, i) => (
      <Link key={item.href} href={item.href}
        className="flex min-h-36 w-[90%] max-w-md shrink-0 snap-start items-center gap-4 overflow-hidden rounded-md bg-[#191616] pr-4">
        <Cover key={item.poster} item={item} eager={i === 0} />
        <div className="min-w-0">
          <p className="text-xs text-zinc-400">{item.subtitle || label}</p>
          <h2 className="mt-1 line-clamp-2 font-display text-lg font-semibold leading-tight">{item.title}</h2>
          <span className="mt-3 block text-xs font-semibold text-rose-300">{action} →</span>
        </div>
      </Link>
    ))}
  </section>;
}
