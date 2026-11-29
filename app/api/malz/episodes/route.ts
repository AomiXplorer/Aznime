import { NextRequest, NextResponse } from 'next/server';
import { rateLimitGuard, upstreamFailure } from '@/lib/api-guard';
import { getMalzEpisodes, malzToEpisodeSummary } from '@/lib/malz';

export async function GET(req: NextRequest) {
  const limited = await rateLimitGuard(req, { name: 'malz-episodes', limit: 60, windowSeconds: 60 });
  if (limited) return limited;

  const { searchParams } = req.nextUrl;
  /* Panjang dan bentuk slug dibatasi: nilainya ikut menyusun URL arsip Malz dan
     menjadi kunci cache, jadi tidak boleh bisa dipanjangkan atau diperbesar
     sembarang orang. */
  const id = (searchParams.get('id') || '').trim().slice(0, 200);
  const pageRaw = Number(searchParams.get('page') || '0');
  const page =
    Number.isFinite(pageRaw) && pageRaw >= 0 ? Math.min(Math.trunc(pageRaw), 100_000) : 0;
  const title = (searchParams.get('title') || '').trim().slice(0, 300);

  if (!id) {
    return NextResponse.json({ error: 'Parameter id wajib diisi' }, { status: 400 });
  }
  /* API baru memakai slug stabil seperti naruto-shippuden-4745. Batasi bentuk
     karakter supaya parameter tidak bisa mengubah URL tujuan request. */
  if (!/^[a-z0-9][a-z0-9-]{0,199}$/i.test(id)) {
    return NextResponse.json({ error: 'Parameter id tidak valid' }, { status: 400 });
  }

  try {
    const data = await getMalzEpisodes(id, page);
    return NextResponse.json(
      {
        page,
        items: data.items.map((episode) => malzToEpisodeSummary(episode, title)),
        hasMore: data.items.length >= data.perHalaman,
      },
      { headers: { 'Cache-Control': 'public, s-maxage=900, stale-while-revalidate=1800' } }
    );
  } catch (error) {
    return upstreamFailure('malz-episodes', error, 'Daftar episode sedang tidak tersedia. Coba lagi sebentar lagi.');
  }
}
