/**
 * Rentang byte yang dipakai pemutar media: `bytes=a-b`, `bytes=a-`, atau
 * `bytes=-n`. Rentang ganda ditolak karena tidak pernah dipakai pemutar media
 * dan tidak bisa dijawab dengan satu aliran.
 */
export interface ParsedRange {
  /** Header yang diteruskan ke sumber, sudah dinormalkan. */
  header: string;
  /** Offset awal, null untuk rentang akhiran (`bytes=-N`). */
  start: number | null;
  /** Offset akhir inklusif, null berarti sampai akhir berkas. */
  end: number | null;
}

export function parseRange(header: string | null): ParsedRange | null {
  if (!header) return { header: 'bytes=0-', start: 0, end: null };
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return null;
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return null;
  if (!rawStart) {
    const suffix = Number(rawEnd);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return null;
    return { header: `bytes=-${suffix}`, start: null, end: null };
  }
  const start = Number(rawStart);
  if (!Number.isSafeInteger(start)) return null;
  if (!rawEnd) return { header: `bytes=${start}-`, start, end: null };
  const end = Number(rawEnd);
  if (!Number.isSafeInteger(end) || end < start) return null;
  return { header: `bytes=${start}-${end}`, start, end };
}
