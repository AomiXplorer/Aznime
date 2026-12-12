import { NextRequest, NextResponse } from 'next/server';
import { rateLimitGuard, upstreamFailure } from '@/lib/api-guard';
import { getAnimeList } from '@/lib/scraper';
import {
  getMalzArchivePool,
  getArchiveCatalogPage,
  isMalzPoolPage,
  supplementWithArchive,
  toMalzPoolPage,
  toVirtualMalzPage,
} from '@/lib/sources';

export async function GET(req: NextRequest) {
  const limited = await rateLimitGuard(req, { name: 'anime', limit: 120, windowSeconds: 60 });
  if (limited) return limited;

  try {
    const { searchParams } = req.nextUrl;
    const pageRaw = Number(searchParams.get('page') || '1');
    const page = Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.trunc(pageRaw) : 1;

    const status = searchParams.get('status') || undefined;
    const type = searchParams.get('type') || undefined;
    const sub = searchParams.get('sub') || undefined;
    const order = searchParams.get('order') || undefined;
    const genre = searchParams.getAll('genre').filter(Boolean);
    const season = searchParams.getAll('season').filter(Boolean);
    const studio = searchParams.getAll('studio').filter(Boolean);

    if (isMalzPoolPage(page) || order === 'archive') {
      const archive = await getArchiveCatalogPage(isMalzPoolPage(page) ? toMalzPoolPage(page) : page);
      return NextResponse.json(
        { filters: { status: '', type: '', sub: '', order: 'archive', genre: [], season: [], studio: [] }, ...archive },
        { headers: { 'Cache-Control': 'public, s-maxage=180, stale-while-revalidate=300' } }
      );
    }

    const data = await getAnimeList({
      page,
      status,
      type,
      sub,
      order,
      genre: genre.length ? genre : undefined,
      season: season.length ? season : undefined,
      studio: studio.length ? studio : undefined,
    });

    const filtersActive =
      Boolean(status || type || sub || genre.length || season.length || studio.length) ||
      Boolean(order && order !== 'update');

    if (filtersActive) {
      const results =
        page === 1
          ? await supplementWithArchive(data.results, { status, type, genres: genre })
          : data.results;
      return NextResponse.json(
        { ...data, results },
        { headers: { 'Cache-Control': 'public, s-maxage=120, stale-while-revalidate=300' } }
      );
    }

    if (data.results.length === 0) {
      const archive = await getArchiveCatalogPage(1);
      return NextResponse.json(
        { ...data, ...archive },
        { headers: { 'Cache-Control': 'public, s-maxage=180, stale-while-revalidate=300' } }
      );
    }

    const pool = await getMalzArchivePool();

    return NextResponse.json(
      {
        ...data,
        pagination: {
          ...data.pagination,
          hasNextPage: data.pagination.hasNextPage || pool.length > 0,
          nextPage: data.pagination.hasNextPage
            ? data.pagination.nextPage
            : pool.length > 0
              ? toVirtualMalzPage(1)
              : null,
        },
      },
      { headers: { 'Cache-Control': 'public, s-maxage=120, stale-while-revalidate=300' } }
    );
  } catch (error) {
    return upstreamFailure('anime', error, 'Katalog sedang tidak tersedia. Coba lagi sebentar lagi.');
  }
}
