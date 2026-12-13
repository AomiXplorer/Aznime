import type { MirrorServer } from './scraper/types';

export const isBerkasDriveVideo = (server: MirrorServer) =>
  server.provider === 'nimegami' && server.type === 'video' && /^berkasdrive(?:\s|$)/i.test(server.name);

/** Keep source indices intact so server fallback and quality selection use the same records. */
export function berkasDriveQualities(servers: MirrorServer[]) {
  const byHeight = new Map<number, { index: number; label: string }>();
  servers.forEach((server, index) => {
    if (!isBerkasDriveVideo(server) || !server.available || !server.url) return;
    const height = Number(server.name.match(/\b(\d{3,4})\s*p\b/i)?.[1]);
    if (height && !byHeight.has(height)) byHeight.set(height, { index, label: `${height}p` });
  });
  return [...byHeight.entries()].sort((a, b) => b[0] - a[0]).map(([, option]) => option);
}

export interface PlaybackSnapshot {
  time: number;
  paused: boolean;
  rate: number;
}

/** Restore only after the replacement file has metadata, then resume once it can play. */
export function resumeAfterQualityChange(
  video: HTMLVideoElement,
  snapshot: PlaybackSnapshot,
  onRestored: () => void,
) {
  let restored = false;
  let metadataReady = false;
  const onMetadata = () => {
    if (restored) return;
    const duration = video.duration;
    video.currentTime = Math.max(0, Math.min(snapshot.time, Number.isFinite(duration) ? duration : Infinity));
    video.playbackRate = snapshot.rate;
    if (snapshot.paused) video.pause();
    metadataReady = true;
  };
  const onCanPlay = () => {
    if (restored || !metadataReady) return;
    restored = true;
    onRestored();
    if (!snapshot.paused) void video.play().catch(() => undefined);
  };
  video.addEventListener('loadedmetadata', onMetadata);
  video.addEventListener('canplay', onCanPlay);
  return () => {
    video.removeEventListener('loadedmetadata', onMetadata);
    video.removeEventListener('canplay', onCanPlay);
  };
}
