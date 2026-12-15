const windows = new Map<string, { start: number; count: number }>();
export async function consumeRateLimit(key: string, limit: number, seconds: number) {
  let item = windows.get(key);
  if (!item || Date.now() - item.start >= seconds * 1000) { item = { start: Date.now(), count: 0 }; windows.set(key, item); }
  item.count++;
  if (windows.size > 300) windows.delete(windows.keys().next().value!);
  return { allowed: item.count <= limit, remaining: Math.max(0, limit - item.count), retryAfterSeconds: Math.ceil((item.start + seconds * 1000 - Date.now()) / 1000), retryAfter: Math.ceil((item.start + seconds * 1000 - Date.now()) / 1000) };
}
export async function rateLimitGuard(_request: Request, config: { name: string; limit: number; windowSeconds: number }) {
  const state = await consumeRateLimit(config.name, config.limit, config.windowSeconds);
  return state.allowed ? null : Response.json({ error: 'Terlalu banyak permintaan. Coba lagi sebentar.' }, { status: 429, headers: { 'Retry-After': String(state.retryAfter) } });
}
export function upstreamFailure(_name: string, error: unknown, message: string) {
  const status = (error as { status?: number })?.status;
  return Response.json({ error: message }, { status: status === 404 ? 404 : 502 });
}
