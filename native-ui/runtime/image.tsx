import React, {useEffect,useState,useRef} from 'react';
import {RevealImage as Original, type RevealImageProps} from '../../components/media/RevealImage';
import {callSourceWorker} from './provider-client';
import {isBlockedPosterHost} from '../../lib/posters';
/** Keep the original image component; resolve the website's AniList title fallback in its worker. */
export function RevealImage(props: RevealImageProps) {
  const [cover,setCover]=useState<string|null>(null);
  const src=props.src;
  const frame=useRef<HTMLSpanElement>(null);
  useEffect(()=>{
    let alive=true;setCover(null);
    if(src?.startsWith('/api/img?')){
      const params=new URL(src,'https://aznime.com').searchParams;
      const title=params.get('t'), original=params.get('u');
      if(title && (!original || isBlockedPosterHost(original))) {
        let started=false;
        const load=()=>{if(started)return;started=true;void callSourceWorker<string|null>('lib/anilist.ts:getAniListCover',[title,params.get('a')]).then(value=>{if(alive)setCover(value)}).catch(()=>{});};
        const target=frame.current?.firstElementChild;
        if(target){const observer=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting)){observer.disconnect();load();}},{rootMargin:'300px'});observer.observe(target);return()=>{alive=false;observer.disconnect();};}
        load();
      }
    }
    return()=>{alive=false};
  },[src]);
  const actual=cover?`/api/img?u=${encodeURIComponent(cover)}`:src;
  return <span ref={frame} className="contents"><Original key={actual} {...props} srcSet={cover ? undefined : props.srcSet} src={actual}/></span>;
}
