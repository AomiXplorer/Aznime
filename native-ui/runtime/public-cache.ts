/** Provider-only, disposable cache. Account records never pass through this module. */
const values = new Map<string, { value: string; until: number }>();
let bytes = 0;
export function isRedisConfigured() { return false; }
export class RedisError extends Error {}
export async function kvGet(key: string): Promise<string | null> {
  const hit = values.get(key);
  if (!hit) return null;
  if (hit.until <= Date.now()) { bytes -= hit.value.length; values.delete(key); return null; }
  return hit.value;
}
export async function kvSet(key: string, value: string, ttl = 300) {
  if (key.length > 2048 || value.length > 2_000_000) return;
  const old = values.get(key); if (old) bytes -= old.value.length;
  values.set(key, { value, until: Date.now() + Math.min(Math.max(ttl, 1), 86400) * 1000 }); bytes += value.length;
  while (values.size > 200 || bytes > 12_000_000) { const first = values.keys().next().value!; bytes -= values.get(first)!.value.length; values.delete(first); }
}
export async function kvDel(key: string) { const old = values.get(key); if (old) bytes -= old.value.length; values.delete(key); }
export async function redisCommand<T>(parts: (string | number)[]): Promise<T> {
  const [command, key, value, , seconds] = parts;
  if (command === 'GET') return await kvGet(String(key)) as T;
  if (command === 'SET') { await kvSet(String(key), String(value), Number(seconds) || 300); return 'OK' as T; }
  if (command === 'DEL') { await kvDel(String(key)); return 1 as T; }
  throw new Error('Operasi cache sumber tidak didukung.');
}
