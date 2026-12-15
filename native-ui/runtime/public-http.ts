export function jsonResponse(data: unknown, status = 200) { return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } }); }
export function jsonError(status: number, message: string) { return jsonResponse({ error: message }, status); }
export function clientIp() { return 'local-device'; }
export function handleRouteError() { return jsonError(503, 'Layanan sedang tidak tersedia.'); }
