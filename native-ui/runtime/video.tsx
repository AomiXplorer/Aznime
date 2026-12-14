import React from 'react';
import { VideoPlayer as OriginalPlayer } from '../../components/VideoPlayer';
import { native } from './native';
import { usePathname } from './router';
export function VideoPlayer(props: React.ComponentProps<typeof OriginalPlayer>) {
  const pathname = usePathname();
  return <><OriginalPlayer {...props} mobileControls /><button type="button" className="mt-2 text-[12px] text-zinc-400 hover:text-white" onClick={() => { void native('nativePlayer', { episodeId: decodeURIComponent(pathname.split('/').pop() || '') }); }}>Gunakan pemutar perangkat</button></>;
}
