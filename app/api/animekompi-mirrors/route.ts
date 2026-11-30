import { NextRequest, NextResponse } from 'next/server';
import { rateLimitGuard } from '@/lib/api-guard';
import { getAnimekompiMirrors } from '@/lib/sanka';

export async function GET(request: NextRequest) {
  const limited = await rateLimitGuard(request, {
    name: 'animekompi-mirrors',
    limit: 30,
    windowSeconds: 60,
  });
  if (limited) return limited;

  const title = (request.nextUrl.searchParams.get('title') || '').trim();
  const episode = (request.nextUrl.searchParams.get('episode') || '').trim();
  if (!title || title.length > 160 || !/^\d{1,4}(?:\.\d{1,2})?$/.test(episode)) {
    return NextResponse.json({ servers: [] }, { status: 400 });
  }

  const servers = await getAnimekompiMirrors(title, episode);
  return NextResponse.json(
    { servers },
    { headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=900' } }
  );
}
