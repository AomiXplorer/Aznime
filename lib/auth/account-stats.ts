import { usesPostgres, usesPostgresHistory } from '../db/config';
import { pgAccountCounts } from '../db/library';
import { zCard } from './redis';

/** Use counts rather than downloading the user's entire library for a profile header. */
export async function accountStats(userId: string): Promise<{ history: number; favorites: number }> {
  if (usesPostgres()) return pgAccountCounts(userId);
  const [history, favorites] = await Promise.all([
    usesPostgresHistory() ? pgAccountCounts(userId).then(value => value.history) : zCard(`user:${userId}:history`),
    zCard(`user:${userId}:favorites`),
  ]);
  return { history, favorites };
}
