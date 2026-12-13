import { Suspense } from 'react';
import { getAnimeBatchDownloads, type AnimeBatchRequest } from '@/lib/anime-batch';
import { DownloadBoxes } from './DownloadBoxes';

const EMPTY_MESSAGE = 'Belum ada paket batch yang tersedia untuk anime ini.';

async function ResolvedBatchDownloads({ request }: { request: AnimeBatchRequest }) {
  const boxes = await getAnimeBatchDownloads(request);
  return <DownloadBoxes boxes={boxes} heading="Unduh paket batch" emptyMessage={EMPTY_MESSAGE} showTitles />;
}

export function AnimeBatchDownloads({ request }: { request: AnimeBatchRequest }) {
  return (
    <Suspense fallback={
      <div>
        {request.boxes.length > 0 ? <DownloadBoxes boxes={request.boxes} heading="Unduh paket batch" /> : null}
        <p role="status" className="py-4 text-[12.5px] text-zinc-400">Memeriksa paket batch dari sumber lain…</p>
      </div>
    }>
      <ResolvedBatchDownloads request={request} />
    </Suspense>
  );
}
