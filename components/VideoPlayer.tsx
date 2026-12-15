'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type HlsType from 'hls.js';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Check,
  Copy,
  ExternalLink,
  Flag,
  Loader2,
  Maximize2,
  Monitor,
  Play,
  RotateCcw,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { EpisodeNavLink, MirrorServer } from '@/lib/scraper/types';
import { cleanEpisodeTitle, episodeNumberFromTitle } from '@/lib/episode-format';
import { cn } from '@/lib/cn';
import { DirectControls } from './player/DirectControls';
import type { EpisodeTarget, QualityControl } from './player/DirectControls';
import { ReportDialog } from './player/ReportDialog';
import { EpisodePicker } from './player/EpisodePicker';
import { copyText } from './player/copy';
import { safeStorage } from './player/format';
import { berkasDriveQualities, isBerkasDriveVideo, resumeAfterQualityChange } from '@/lib/player-quality';
import type { PlaybackSnapshot } from '@/lib/player-quality';

interface VideoPlayerProps {
  title: string;
  servers: MirrorServer[];
  defaultEmbed: string | null;
  episodes: EpisodeNavLink[];
  navigation: {
    prev: EpisodeNavLink | null;
    all: EpisodeNavLink | null;
    next: EpisodeNavLink | null;
  };
  seriesSlug: string | null;
  seriesTitle?: string | null;
  poster?: string | null;
  totalEpisodes?: number;
  standalone?: boolean;
  mobileControls?: boolean;
  malzSearch?: {
    animeId: string;
    perPage: number;
  };
}

/** Mirror yang telah dipilih untuk pemutar minim iklan. */
const ALLOWED_SERVERS = ['vastads', 'abyss'] as const;
/** Pilihan utama untuk sumber Hidori; Nimegami memakai BerkasDrive. */
const DEFAULT_SERVER = 'abyss';
/** Jika server terpilih belum selesai dimuat sampai batas ini, pindah ke cadangan. */
const STALL_MS = 12000;
/** Kunci localStorage untuk preferensi theater. */
const THEATER_KEY = 'aznime:theater';

const isDirect = (s: MirrorServer) => s.type === 'hls' || s.type === 'video';
const normalizeServerName = (name: string) => name.trim().toLowerCase().replace(/\s+/g, '');

const isVastads = (s: MirrorServer) => normalizeServerName(s.name).startsWith('vastads');
const isAbyss = (s: MirrorServer) => {
  if (normalizeServerName(s.name).startsWith('abyss') || /hd\s*pahe/i.test(s.name)) return true;
  try {
    return new URL(s.url || '').hostname.toLowerCase() === 'player.abyssplayer.com';
  } catch {
    return false;
  }
};

function abyssQualityRank(server: MirrorServer): number {
  if (!isAbyss(server)) return 2;
  const label = `${server.name} ${server.url || ''}`;
  if (/\b720\s*p\b/i.test(label)) return 0;
  if (/\b360\s*p\b/i.test(label)) return 1;
  return 2;
}

const isBerkasDrive = (s: MirrorServer) =>
  s.provider === 'nimegami' && /^berkasdrive(?:\s|$)/i.test(s.name) && isDirect(s);
const isDefaultServer = (s: MirrorServer) =>
  isBerkasDrive(s) || (DEFAULT_SERVER === 'abyss' ? isAbyss(s) : normalizeServerName(s.name).startsWith(DEFAULT_SERVER));
const isAllowedServer = (s: MirrorServer) =>
  s.provider === 'nimegami' || isAbyss(s) || ALLOWED_SERVERS.some((name) => normalizeServerName(s.name).startsWith(name));

function displayServerName(server: MirrorServer): string {
  if (isVastads(server)) return 'Vastads';
  if (isAbyss(server)) return 'Abyss';
  return server.name.replace(/\b\w/g, (char) => char.toUpperCase());
}

function toTarget(link: EpisodeNavLink | null): EpisodeTarget | null {
  if (!link?.slug) return null;
  const number = link.number || episodeNumberFromTitle(link.title);
  return {
    href: `/watch/${encodeURIComponent(link.slug)}`,
    label: number ? `Episode ${number}` : cleanEpisodeTitle(link.title),
  };
}

interface IconButtonProps {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  active?: boolean;
}

/** Tombol ikon tanpa teks: aria-label wajib supaya tetap terbaca pembaca layar. */
function IconButton({ icon: Icon, label, onClick, active }: IconButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={active}
      title={label}
      className={cn(
        'inline-flex size-10 cursor-pointer items-center justify-center rounded-md transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60',
        active ? 'bg-white/[0.12] text-white' : 'text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100'
      )}
    >
      <Icon className="size-[18px]" aria-hidden="true" />
    </button>
  );
}

interface EpisodeNavButtonProps {
  link: EpisodeNavLink | null;
  direction: 'prev' | 'next';
  seriesTitle?: string | null;
}

function EpisodeNavButton({ link, direction, seriesTitle }: EpisodeNavButtonProps) {
  const number = link?.number || (link ? episodeNumberFromTitle(link.title) : null);
  const label = direction === 'prev' ? 'Sebelumnya' : 'Berikutnya';
  const value = number ? `Episode ${number}` : link ? cleanEpisodeTitle(link.title) : 'Tidak tersedia';
  const hint = link
    ? [
        direction === 'prev' ? 'Episode sebelumnya' : 'Episode berikutnya',
        seriesTitle,
        number ? `Episode ${number}` : cleanEpisodeTitle(link.title),
      ]
        .filter(Boolean)
        .join(' · ')
    : direction === 'prev'
      ? 'Tidak ada episode sebelumnya'
      : 'Tidak ada episode berikutnya';

  /* Dua baris: label arah yang kecil di atas, nomor episode sebagai titik baca
     utama. Slot tanpa episode tetap dirender supaya lebar kiri dan kanan sama
     dan tombol tengah tidak bergeser. */
  const alignEnd = direction === 'next';

  const className = cn(
    'group flex h-12 min-w-0 max-w-full items-center gap-1.5 rounded-md px-2 transition-colors duration-150 sm:h-11',
    alignEnd ? 'justify-end justify-self-end' : 'justify-start justify-self-start',
    link
      ? 'text-zinc-100 hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60'
      : 'cursor-default'
  );

  const chevronClass = cn(
    'size-4 shrink-0 transition-colors duration-150',
    link ? 'text-zinc-500 group-hover:text-white' : 'text-zinc-500'
  );

  const content = (
    <>
      {direction === 'prev' ? (
        <ChevronLeft className={chevronClass} strokeWidth={1.75} aria-hidden="true" />
      ) : null}
      <span className={cn('flex min-w-0 flex-1 flex-col', alignEnd ? 'items-end' : 'items-start')}>
        <span
          className={cn(
            'text-[10px] font-semibold uppercase leading-none tracking-[0.12em]',
            'text-zinc-500'
          )}
        >
          {label}
        </span>
        <span
          className={cn(
            'mt-1 w-full min-w-0 truncate text-[13px] leading-tight',
            alignEnd && 'text-right',
            link ? 'font-medium' : 'text-zinc-500'
          )}
        >
          {value}
        </span>
      </span>
      {direction === 'next' ? (
        <ChevronRight className={chevronClass} strokeWidth={1.75} aria-hidden="true" />
      ) : null}
    </>
  );

  if (!link?.slug) {
    return (
      <span className={className} aria-disabled="true" title={hint}>
        {content}
      </span>
    );
  }

  return (
    <Link href={`/watch/${encodeURIComponent(link.slug)}`} prefetch={false} className={className} title={hint}>
      {content}
    </Link>
  );
}

export function VideoPlayer({
  title,
  servers,
  defaultEmbed,
  episodes,
  navigation,
  seriesSlug,
  seriesTitle,
  poster,
  totalEpisodes,
  malzSearch,
  standalone = false,
  mobileControls = false,
}: VideoPlayerProps) {
  const pathname = usePathname();

  const effectiveServers = useMemo<MirrorServer[]>(() => {
    const unique = [...(servers ?? [])].filter(
      (server, index, list) => list.findIndex((item) => item.url === server.url) === index
    );
    const usable = unique.filter(server => server?.available && server.url);
    const base =
      usable.length > 0
        ? usable
        : defaultEmbed
          ? [
              {
                name: 'Server Utama',
                available: true,
                type: /\.m3u8(\?|$)/i.test(defaultEmbed) ? ('hls' as const) : ('iframe' as const),
                url: defaultEmbed,
              },
            ]
          : [];

    if (base.length === 0) return base;

    // Batasi ke sumber yang sudah dipilih. Kalau upstream mengganti nama server,
    // tampilkan semua supaya episode tetap bisa ditonton.
    const allowed = base.filter(isAllowedServer);
    const list = allowed.length > 0 ? allowed : base;

    // BerkasDrive lebih dulu untuk Nimegami, dengan urutan kualitas dari server.
    return [...list].sort(
      (a, b) =>
        Number(isBerkasDrive(b)) - Number(isBerkasDrive(a)) ||
        Number(isDefaultServer(b)) - Number(isDefaultServer(a)) ||
        abyssQualityRank(a) - abyssQualityRank(b)
    );
  }, [servers, defaultEmbed]);

  const playable = useMemo(
    () =>
      effectiveServers
        .map((s, i) => ({ s, i }))
        .filter(({ s }) => s.available && Boolean(s.url)),
    [effectiveServers]
  );

  const fallbackIdx = useMemo(() => {
    const preferred = playable.find(({ s }) => isDefaultServer(s));
    if (preferred) return preferred.i;
    const direct = playable.find(({ s }) => isDirect(s));
    if (direct) return direct.i;
    return playable[0]?.i ?? 0;
  }, [playable]);

  const [selectedIdx, setSelectedIdx] = useState<number | null>(fallbackIdx);
  const [notice, setNotice] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  /* Di dalam APK, sumber yang menolak bingkai dibuka sebagai halaman penuh
     lewat jembatan native; di situs cukup tab baru. */
  const [inApp, setInApp] = useState(false);
  useEffect(() => {
    setInApp(Boolean((globalThis as { AznimeNative?: unknown }).AznimeNative));
  }, []);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [serverErrors, setServerErrors] = useState<Set<number>>(new Set());
  const [reloadKey, setReloadKey] = useState(0);
  const [theater, setTheater] = useState(false);
  const [episodePickerOpen, setEpisodePickerOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [reportText, setReportText] = useState<string | null>(null);
  const [copyState, setCopyState] = useState<'idle' | 'ok' | 'fail'>('idle');
  const [qualityOptions, setQualityOptions] = useState<QualityControl['options']>([]);
  const [qualityLevel, setQualityLevel] = useState(-1);

  const manualRef = useRef(false);
  const triedRef = useRef<Set<number>>(new Set());
  const stageRef = useRef<HTMLDivElement>(null);
  const retried = useRef(new Set<string>());
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<HlsType | null>(null);
  const qualityResumeRef = useRef<PlaybackSnapshot | null>(null);
  const copyTimer = useRef<number | undefined>(undefined);
  const reportTriggerRef = useRef<HTMLButtonElement | null>(null);

  const activeServer = selectedIdx !== null ? effectiveServers[selectedIdx] || null : null;
  /* Di APK sumber seperti ini tetap tampil di dalam pemutar (jaringan aplikasi
     membuang header pembatas bingkainya); di situs hanya bisa lewat browser. */
  const externalOnly = activeServer?.type === 'external' && !inApp;
  const fileQualities = useMemo(() => berkasDriveQualities(effectiveServers), [effectiveServers]);
  const activeBerkasDrive = Boolean(activeServer && isBerkasDriveVideo(activeServer));

  const prevTarget = useMemo(() => toTarget(navigation.prev), [navigation.prev]);
  const nextTarget = useMemo(() => toTarget(navigation.next), [navigation.next]);

  const selectQuality = useCallback((index: number) => {
    if (activeBerkasDrive) {
      if (index === selectedIdx || !fileQualities.some((option) => option.index === index)) return;
      const video = videoRef.current;
      if (!video) return;
      // Retain the original position if another quality is picked before loading finishes.
      qualityResumeRef.current ??= { time: video.currentTime, paused: video.paused, rate: video.playbackRate };
      triedRef.current.add(index);
      setNotice(null);
      setIsLoading(true);
      setMediaError(null);
      setServerErrors((prev) => {
        const next = new Set(prev);
        next.delete(index);
        return next;
      });
      setSelectedIdx(index);
      return;
    }
    const hls = hlsRef.current;
    if (!hls) return;
    hls.currentLevel = index;
    setQualityLevel(index);
  }, [activeBerkasDrive, selectedIdx, fileQualities]);

  const quality = useMemo<QualityControl | null>(
    () =>
      activeBerkasDrive && fileQualities.length > 1
        ? { options: fileQualities, current: selectedIdx ?? -1, automatic: false, onSelect: selectQuality }
        : qualityOptions.length > 1
        ? { options: qualityOptions, current: qualityLevel, onSelect: selectQuality }
        : null,
    [activeBerkasDrive, fileQualities, selectedIdx, qualityOptions, qualityLevel, selectQuality]
  );

  const advanceToNext = useCallback(
    (reason: string): boolean => {
      if (manualRef.current) return false;
      const next = playable.map((p) => p.i).find((i) => !triedRef.current.has(i));
      if (next === undefined) return false;
      triedRef.current.add(next);
      if (!isBerkasDriveVideo(effectiveServers[next])) qualityResumeRef.current = null;
      setNotice(`${reason} Pindah ke ${displayServerName(effectiveServers[next])}.`);
      setSelectedIdx(next);
      return true;
    },
    [playable, effectiveServers]
  );

  // 1) Server default: Abyss 720p, lalu Abyss 360p, kalau tersedia.
  //    Tidak ada lagi pengukuran/balapan kecepatan antar server.
  useEffect(() => {
    manualRef.current = false;
    triedRef.current = new Set([fallbackIdx]);
    setSelectedIdx(fallbackIdx);
    setNotice(null);
    setMediaError(null);
    setServerErrors(new Set());
  }, [fallbackIdx]);

  // 2) Muat server aktif (HLS / video langsung / iframe).
  useEffect(() => {
    setMediaError(null);
    setQualityOptions([]);
    setQualityLevel(-1);
    hlsRef.current = null;
    if (!activeServer || !activeServer.available || !activeServer.url) {
      setIsLoading(false);
      return;
    }

    /* Sumber yang hanya bisa dibuka di browser tidak pernah memuat di dalam
       pemutar, jadi jangan biarkan penjaga "terlalu lama dimuat" memindahkannya. */
    setIsLoading(!externalOnly);
    if (!isDirect(activeServer)) return;

    const videoEl = videoRef.current;
    if (!videoEl) return;

    const activeIdx = selectedIdx;
    let cancelled = false;
    let hls: HlsType | null = null;
    const url = activeServer.url;
    const snapshot = isBerkasDriveVideo(activeServer) ? qualityResumeRef.current : null;
    const stopResume = snapshot
      ? resumeAfterQualityChange(videoEl, snapshot, () => {
          if (qualityResumeRef.current === snapshot) qualityResumeRef.current = null;
        })
      : undefined;

    const fail = (message: string) => {
      if (cancelled) return;
      setIsLoading(false);
      if (activeIdx !== null) {
        setServerErrors((prev) => new Set(prev).add(activeIdx));
      }
      if (!advanceToNext(`${displayServerName(activeServer)} gagal diputar.`)) {
        setMediaError(message);
      }
    };

    const wantsHls = activeServer.type === 'hls' || /\.m3u8(\?|$)/i.test(url);

    if (!wantsHls || videoEl.canPlayType('application/vnd.apple.mpegurl')) {
      videoEl.src = url;
    } else {
      void (async () => {
        try {
          const mod = await import('hls.js');
          if (cancelled) return;
          const Hls = mod.default;
          if (!Hls.isSupported()) {
            fail('Browser Anda belum mendukung pemutaran HLS. Coba server lain.');
            return;
          }
          hls = new Hls({ enableWorker: true, maxBufferLength: 30 });
          hlsRef.current = hls;
          hls.loadSource(url);
          hls.attachMedia(videoEl);
          hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {
            if (cancelled) return;
            setIsLoading(false);
            // Satu pilihan per resolusi; kalau ada beberapa bitrate, ambil yang tertinggi.
            const byHeight = new Map<number, number>();
            data.levels.forEach((level, index) => {
              if (level.height > 0) byHeight.set(level.height, index);
            });
            setQualityOptions(
              [...byHeight.entries()]
                .sort((a, b) => b[0] - a[0])
                .map(([height, index]) => ({ index, label: `${height}p` }))
            );
          });
          hls.on(Hls.Events.ERROR, (_event, data) => {
            if (data.fatal) fail('Stream HLS gagal dimuat. Coba server lain di bawah.');
          });
        } catch {
          fail('Pemutar HLS gagal dimuat. Coba server lain di bawah.');
        }
      })();
    }

    return () => {
      cancelled = true;
      stopResume?.();
      hls?.destroy();
      hlsRef.current = null;
      videoEl.removeAttribute('src');
      videoEl.load();
    };
  }, [activeServer, advanceToNext, reloadKey, selectedIdx]);

  // 3) Jika server terpilih macet, pindah otomatis.
  useEffect(() => {
    if (!activeServer || !isLoading || manualRef.current || externalOnly) return;
    const t = setTimeout(() => {
      if (selectedIdx !== null) {
        setServerErrors((prev) => new Set(prev).add(selectedIdx));
      }
      const message = `${displayServerName(activeServer)} terlalu lama dimuat. Coba server lain atau muat ulang.`;
      if (!advanceToNext(message)) setMediaError(message);
    }, STALL_MS);
    return () => clearTimeout(t);
  }, [activeServer, isLoading, advanceToNext, selectedIdx]);

  // 4) Layar penuh: berlaku untuk semua jenis server (iframe maupun video langsung).
  const toggleFullscreen = useCallback(async () => {
    const stage = stageRef.current;
    if (!stage) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (stage.requestFullscreen) {
        await stage.requestFullscreen();
      } else {
        // iOS Safari hanya bisa layar penuh lewat elemen <video> itu sendiri.
        const video = videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
        video?.webkitEnterFullscreen?.();
      }
    } catch {
      /* browser menolak layar penuh; abaikan */
    }
  }, []);

  useEffect(() => {
    const onChange = () => {
      const active = document.fullscreenElement !== null && document.fullscreenElement === stageRef.current;
      setIsFullscreen(active);
      try {
        const orientation = screen.orientation as unknown as {
          lock?: (mode: string) => Promise<void>;
          unlock?: () => void;
        };
        if (active && window.matchMedia('(pointer: coarse)').matches) {
          void orientation.lock?.('landscape').catch(() => undefined);
        } else if (!active) {
          orientation.unlock?.();
        }
      } catch {
        /* kunci orientasi tidak didukung */
      }
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        void toggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toggleFullscreen]);

  // 5) Theater: ingat preferensi, kunci scroll, Esc untuk keluar.
  useEffect(() => {
    if (safeStorage.get(THEATER_KEY) === '1') setTheater(true);
  }, []);

  useEffect(() => {
    document.body.style.overflow = theater ? 'hidden' : '';
    safeStorage.set(THEATER_KEY, theater ? '1' : '0');
    if (!theater) {
      return () => {
        document.body.style.overflow = '';
      };
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.fullscreenElement) setTheater(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = '';
      window.removeEventListener('keydown', onKey);
    };
  }, [theater]);

  useEffect(() => () => window.clearTimeout(copyTimer.current), []);

  const pickManually = (idx: number) => {
    qualityResumeRef.current = null;
    manualRef.current = true;
    triedRef.current.add(idx);
    setNotice(null);
    setMediaError(null);
    setServerErrors((prev) => {
      if (!prev.has(idx)) return prev;
      const next = new Set(prev);
      next.delete(idx);
      return next;
    });
    if (idx === selectedIdx) setReloadKey((key) => key + 1);
    setIsLoading(true);
    setSelectedIdx(idx);
  };

  const retryActive = () => {
    qualityResumeRef.current = null;
    setMediaError(null);
    setNotice(null);
    if (selectedIdx !== null) {
      setServerErrors((prev) => {
        if (!prev.has(selectedIdx)) return prev;
        const next = new Set(prev);
        next.delete(selectedIdx);
        return next;
      });
    }
    setIsLoading(true);
    setReloadKey((key) => key + 1);
  };

  const copyEpisodeUrl = async () => {
    const ok = await copyText(window.location.href);
    setCopyState(ok ? 'ok' : 'fail');
    window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopyState('idle'), 2200);
  };

  const openReport = () => {
    const activeElement = document.activeElement;
    if (activeElement instanceof HTMLButtonElement) reportTriggerRef.current = activeElement;
    const lines = [
      'Laporan pemutar Aznime',
      `Judul: ${title}`,
      `URL: ${window.location.href}`,
      `Server: ${activeServer ? displayServerName(activeServer) : '-'}`,
      `Tipe: ${activeServer?.type || '-'}`,
      `Waktu: ${new Date().toISOString()}`,
    ];
    setReportText(lines.join('\n'));
  };

  const closeReport = useCallback(() => {
    setReportText(null);
    window.requestAnimationFrame(() => reportTriggerRef.current?.focus());
  }, []);

  const allSeriesHref = navigation.all?.slug
    ? `/anime/${encodeURIComponent(navigation.all.slug)}`
    : seriesSlug
      ? `/anime/${encodeURIComponent(seriesSlug)}`
      : '/anime';

  /** Status ditampilkan hanya kalau ada yang perlu diketahui; server sehat cukup ditandai garis bawah. */
  const serverStatus = (idx: number, server: MirrorServer) => {
    if (!server.available || !server.url) return { label: 'Tidak tersedia', dot: 'bg-zinc-600' };
    if (serverErrors.has(idx)) return { label: 'Gagal', dot: 'bg-rose-400' };
    if (idx === selectedIdx && isLoading) {
      return { label: 'Memuat', dot: 'bg-amber-400 animate-pulse motion-reduce:animate-none' };
    }
    return { label: '', dot: '' };
  };

  const showLoading = isLoading && !externalOnly && Boolean(activeServer?.available && activeServer?.url) && !mediaError;
  const hasSource = Boolean(activeServer?.available && activeServer?.url);

  return (
    <>
      <div className={theater ? 'fixed inset-0 z-[70] overflow-y-auto bg-[#07080b]' : ''}>
        <div
          className={
            theater
              ? 'mx-auto flex min-h-full w-full max-w-[min(1500px,calc((100vh-200px)*16/9))] flex-col justify-center px-2 py-3 sm:px-4'
              : ''
          }
        >
          <div
            className={cn(
              'border border-white/10 bg-[#0b0b0d] shadow-[0_20px_60px_-32px_rgba(0,0,0,0.9)] sm:rounded-lg',
              episodePickerOpen ? 'relative z-50 overflow-visible' : 'overflow-hidden'
            )}
          >
            <div ref={stageRef} className="relative aspect-video w-full overflow-hidden bg-black sm:rounded-t-lg [&:fullscreen]:aspect-auto">
              {!hasSource ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center">
                  <AlertCircle className="size-6 text-zinc-500" aria-hidden="true" />
                  <p className="text-[13px] font-semibold text-zinc-200">
                    {activeServer?.message || 'Sumber video belum tersedia'}
                  </p>
                  <p className="max-w-sm text-[12px] leading-relaxed text-zinc-500">
                    Pilih server lain di bawah, atau pakai tautan unduhan episode ini.
                  </p>
                </div>
              ) : mediaError ? (
                <div
                  role="alert"
                  className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center"
                >
                  <AlertCircle className="size-6 text-rose-400" aria-hidden="true" />
                  <div>
                    <p className="text-[13px] font-semibold text-zinc-100">Video gagal dimuat</p>
                    <p className="mt-1 max-w-md text-[12px] leading-relaxed text-zinc-400">{mediaError}</p>
                  </div>
                  <button
                    type="button"
                    onClick={retryActive}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-md bg-white px-3.5 text-[12.5px] font-semibold text-black transition-colors duration-150 hover:bg-white/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
                  >
                    <RotateCcw className="size-3.5" aria-hidden="true" />
                    Muat ulang
                  </button>
                </div>
              ) : activeServer && isDirect(activeServer) ? (
                <>
                  <video
                    ref={videoRef}
                    poster={poster || undefined}
                    playsInline
                    preload="metadata"
                    onLoadedMetadata={() => setIsLoading(false)}
                    onLoadedData={() => {
                      setIsLoading(false);
                      setNotice(value => value === 'Koneksi terputus. Menyambungkan kembali…' ? null : value);
                    }}
                    onCanPlay={() => setIsLoading(false)}
                    onError={({currentTarget: media}) => {
                      const source = activeServer.url;
                      if (mobileControls && activeBerkasDrive && source && media.error?.code === 2 && !retried.current.has(source)) {
                        retried.current.add(source);
                        qualityResumeRef.current = { time: media.currentTime, paused: false, rate: media.playbackRate };
                        setNotice('Koneksi terputus. Menyambungkan kembali…');
                        setReloadKey(key => key + 1);
                        return;
                      }
                      setIsLoading(false);
                      if (selectedIdx !== null) {
                        setServerErrors((prev) => new Set(prev).add(selectedIdx));
                      }
                      if (!advanceToNext(`${displayServerName(activeServer)} gagal diputar.`)) {
                        setMediaError('Video gagal diputar dari server ini. Coba server lain.');
                      }
                    }}
                    className="h-full w-full bg-black"
                  />
                  <DirectControls
                    key={`${activeBerkasDrive ? 'berkasdrive' : selectedIdx}-${reloadKey}`}
                    videoRef={videoRef}
                    title={title}
                    seriesTitle={seriesTitle}
                    loading={isLoading}
                    isFullscreen={isFullscreen}
                    onToggleFullscreen={() => void toggleFullscreen()}
                    next={nextTarget}
                    prev={prevTarget}
                    showPrevious={mobileControls}
                    quality={quality}
                    storageKey={pathname || title}
                  />
                </>
              ) : externalOnly ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
                  <Monitor className="size-6 text-zinc-400" aria-hidden="true" />
                  <div>
                    <p className="text-[13px] font-semibold text-zinc-100">
                      {displayServerName(activeServer)} hanya bisa diputar di browser
                    </p>
                    <p className="mt-1 max-w-sm text-[12px] leading-relaxed text-zinc-400">
                      Sumber ini menolak ditampilkan di dalam aplikasi. Buka di browser, atau pilih
                      server lain di bawah.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {inApp ? (
                      <a
                        href={activeServer?.url ?? undefined}
                        data-in-app="1"
                        data-title={activeServer ? displayServerName(activeServer) : ''}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex h-9 items-center gap-1.5 rounded-md bg-white px-3.5 text-[12.5px] font-semibold text-black transition-colors duration-150 hover:bg-white/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
                      >
                        <Play className="size-3.5" aria-hidden="true" />
                        Putar di aplikasi
                      </a>
                    ) : null}
                    <a
                      href={activeServer?.url ?? undefined}
                      target="_blank"
                      rel="noreferrer"
                      className={cn(
                        'inline-flex h-9 items-center gap-1.5 rounded-md px-3.5 text-[12.5px] font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60',
                        inApp
                          ? 'border border-white/15 text-zinc-200 hover:border-white/30 hover:text-white'
                          : 'bg-white text-black hover:bg-white/85'
                      )}
                    >
                      <ExternalLink className="size-3.5" aria-hidden="true" />
                      Buka di browser
                    </a>
                  </div>
                </div>
              ) : activeServer ? (
                <iframe
                  key={`${activeServer.url}-${reloadKey}`}
                  src={activeServer.url ?? undefined}
                  title={`Pemutar ${title} - ${displayServerName(activeServer)}`}
                  allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
                  allowFullScreen
                  referrerPolicy="no-referrer"
                  /* Abyss suka membuka tab iklan saat tombol play ditekan. Sandbox tanpa
                     allow-popups / allow-top-navigation memblokir popup dan redirect halaman,
                     tanpa mengganggu pemutaran video di dalam iframe. */
                  sandbox={
                    (isAbyss(activeServer) || activeServer.provider === 'nimegami')
                      ? 'allow-scripts allow-same-origin allow-forms allow-presentation'
                      : undefined
                  }
                  onLoad={() => setIsLoading(false)}
                  className="h-full w-full border-0"
                />
              ) : null}

              {showLoading ? (
                <>
                  <div
                    className="pointer-events-none absolute inset-x-0 top-0 h-[2px] overflow-hidden"
                    aria-hidden="true"
                  >
                    <div className="player-sweep h-full w-2/5 bg-accent" />
                  </div>
                  <div
                    role="status"
                    aria-live="polite"
                    className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/45"
                  >
                    <span className="inline-flex items-center gap-2 text-[12.5px] font-medium text-zinc-200">
                      <Loader2
                        className="size-4 animate-spin text-zinc-300 motion-reduce:animate-none"
                        aria-hidden="true"
                      />
                      Memuat {activeServer ? displayServerName(activeServer) : 'server'}
                    </span>
                  </div>
                </>
              ) : null}

              {mobileControls && activeServer && !isDirect(activeServer) && !mediaError && (prevTarget || nextTarget) ? (
                <nav aria-label="Pindah episode" className="absolute left-2 top-2 z-10 flex gap-1">
                  {prevTarget && <Link href={prevTarget.href} aria-label="Episode sebelumnya" className="grid size-11 place-items-center rounded-full bg-black/65 text-white"><ChevronLeft /></Link>}
                  {nextTarget && <Link href={nextTarget.href} aria-label="Episode berikutnya" className="grid size-11 place-items-center rounded-full bg-black/65 text-white"><ChevronRight /></Link>}
                </nav>
              ) : null}
              {copyState !== 'idle' ? (
                <div
                  role="status"
                  className="pointer-events-none absolute right-3 top-3 rounded-md bg-black/80 px-3 py-1.5 text-[12px] font-medium text-white"
                >
                  {copyState === 'ok' ? 'Tautan episode disalin' : 'Tautan gagal disalin'}
                </div>
              ) : null}
            </div>

            {/* Server di kiri (bisa digeser), aksi di kanan. */}
            <div className="border-t border-white/10 bg-[#101012]">
              <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                <div className="min-w-0">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-zinc-400">
                    Sumber video
                  </p>
                  <div className="mt-1 flex min-w-0 items-center gap-1.5">
                    <span
                      className={cn(
                        'size-1.5 shrink-0 rounded-full motion-reduce:animate-none',
                        !activeServer || !activeServer.available || !activeServer.url
                          ? 'bg-zinc-600'
                          : mediaError || (selectedIdx !== null && serverErrors.has(selectedIdx))
                            ? 'bg-rose-400'
                            : isLoading
                              ? 'bg-amber-400 animate-pulse'
                              : 'bg-emerald-400'
                      )}
                      aria-hidden="true"
                    />
                    <span className="truncate text-[12px] font-medium text-zinc-200">
                      {activeServer ? displayServerName(activeServer) : 'Tidak tersedia'}
                    </span>
                    <span
                      className={cn(
                        'shrink-0 rounded-sm border px-1.5 py-0.5 text-[10px] leading-none',
                        !activeServer || !activeServer.available || !activeServer.url
                          ? 'border-white/10 bg-white/[0.03] text-zinc-400'
                          : mediaError || (selectedIdx !== null && serverErrors.has(selectedIdx))
                            ? 'border-rose-400/20 bg-rose-400/[0.08] text-rose-300'
                            : isLoading
                              ? 'border-amber-400/20 bg-amber-400/[0.08] text-amber-200'
                              : 'border-emerald-400/20 bg-emerald-400/[0.08] text-emerald-200'
                      )}
                    >
                      {!activeServer || !activeServer.available || !activeServer.url
                        ? 'Tidak tersedia'
                        : externalOnly
                          ? 'Browser'
                          : mediaError || (selectedIdx !== null && serverErrors.has(selectedIdx))
                            ? 'Gagal'
                            : isLoading
                              ? 'Menghubungkan'
                              : 'Siap'}
                    </span>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-0.5 border-l border-white/10 pl-1">
                  <IconButton
                    icon={Monitor}
                    label={theater ? 'Keluar mode theater' : 'Mode theater'}
                    active={theater}
                    onClick={() => setTheater((value) => !value)}
                  />
                  <IconButton icon={Maximize2} label="Layar penuh" onClick={() => void toggleFullscreen()} />
                  <IconButton
                    icon={copyState === 'ok' ? Check : Copy}
                    label={copyState === 'ok' ? 'Tautan tersalin' : 'Salin tautan episode'}
                    onClick={() => void copyEpisodeUrl()}
                  />
                  <IconButton icon={Flag} label="Laporkan masalah pemutar" onClick={openReport} />
                </div>
              </div>

              <div
                role="group"
                aria-label="Pilih server video"
                className="no-scrollbar flex snap-x snap-mandatory items-center gap-2 overflow-x-auto px-3 pb-3"
              >
                {effectiveServers.map((server, idx) => {
                  const grouped = isBerkasDriveVideo(server) && fileQualities.length > 0;
                  if (grouped && idx !== fileQualities[0].index) return null;
                  const active = grouped ? activeBerkasDrive : idx === selectedIdx;
                  const choiceIdx = grouped && active && selectedIdx !== null ? selectedIdx : idx;
                  const status = serverStatus(choiceIdx, effectiveServers[choiceIdx]);
                  const label = grouped ? 'BerkasDrive' : displayServerName(server);
                  return (
                    <button
                      key={`${server.name}-${idx}`}
                      type="button"
                      aria-pressed={active}
                      disabled={!server.available || !server.url}
                      onClick={() => pickManually(choiceIdx)}
                      title={status.label ? `${label}: ${status.label}` : label}
                      className={cn(
                        'inline-flex h-9 shrink-0 snap-start cursor-pointer items-center gap-1.5 rounded-md border px-3 text-[11.5px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/60 disabled:cursor-not-allowed disabled:opacity-40',
                        active
                          ? 'border-accent/45 bg-accent/15 text-white'
                          : 'border-white/10 bg-white/[0.03] text-zinc-400 hover:border-white/20 hover:bg-white/[0.07] hover:text-zinc-100'
                      )}
                    >
                      {status.dot ? (
                        <span className={cn('size-1.5 shrink-0 rounded-full', status.dot)} aria-hidden="true" />
                      ) : null}
                      <span className="whitespace-nowrap">{label}</span>
                      {status.label && active ? (
                        <span className="whitespace-nowrap text-[10px] font-normal text-zinc-400">
                          {status.label}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Navigasi episode: satu baris dengan tinggi tetap, state kosong tetap terlihat. */}
            {!standalone && <nav
              aria-label="Navigasi episode"
              className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1 border-t border-line bg-white/[0.015] px-1 py-1 sm:px-2"
            >
              <EpisodeNavButton link={navigation.prev} direction="prev" seriesTitle={seriesTitle} />
              <EpisodePicker
                episodes={episodes}
                currentPath={pathname || ''}
                allEpisodesHref={allSeriesHref}
                seriesTitle={seriesTitle}
                totalEpisodes={totalEpisodes}
                onOpenChange={setEpisodePickerOpen}
                malzSearch={malzSearch}
              />
              <EpisodeNavButton link={navigation.next} direction="next" seriesTitle={seriesTitle} />
            </nav>}

            {notice ? (
              <p
                role="status"
                className="border-t border-line bg-white/[0.03] px-3 py-2 text-[12px] text-zinc-400"
              >
                {notice}
              </p>
            ) : null}
          </div>

          {theater ? (
            <p className="py-2 text-center text-[11px] text-zinc-500">
              Tekan Esc atau tombol theater untuk keluar
            </p>
          ) : null}
        </div>
      </div>

      {reportText !== null ? <ReportDialog text={reportText} onClose={closeReport} /> : null}
    </>
  );
}
