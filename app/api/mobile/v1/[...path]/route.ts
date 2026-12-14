import { appMaintenance } from '@/lib/mobile/maintenance';
import { NextRequest } from 'next/server';
import { GET as catalogApi } from '@/app/api/anime/route';
import { GET as searchApi } from '@/app/api/search/route';
import { GET as imageApi } from '@/app/api/img/route';
import { GET as videoApi } from '@/app/api/video/route';
import { GET as filtersApi } from '@/app/api/filters/route';
import { clientIp, jsonResponse } from '@/lib/auth/http';
import { accountStats } from '@/lib/auth/account-stats';
import { consumeRateLimit } from '@/lib/auth/rate-limit';
import { rateLimitGuard } from '@/lib/api-guard';
import {
  MobileError,
  googleChallenge,
  googleLogin,
  mobileLogout,
  mobileUser,
  requireMobileUser,
} from '@/lib/mobile/auth';
import {
  mobileCard,
  mobileDetail,
  mobileEpisode,
  mobileHome,
  mobileSchedule,
} from '@/lib/mobile/catalog';
import {
  addFavorite,
  listFavorites,
  removeFavorite,
  sanitizeFavoriteInput,
} from '@/lib/auth/favorites';
import { listHistory, removeHistory, sanitizeHistoryItem, syncHistory, upsertHistory } from '@/lib/auth/history';
import {
  firebaseConfigured,
  getPushPreferences,
  mobileInbox,
  registerPushDevice,
  telegramLinkCode,
  unregisterPushDevice,
  updatePushPreferences,
} from '@/lib/mobile/notifications';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
type Context = { params: Promise<{ path: string[] }> };
async function body(r: Request, maxBytes = 32768): Promise<Record<string, unknown>> {
  if (!r.body) throw new MobileError(400, 'JSON wajib diisi.');
  const reader = r.body.getReader(),
    chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const n = await reader.read();
    if (n.done) break;
    size += n.value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new MobileError(413, 'Permintaan terlalu besar.');
    }
    chunks.push(n.value);
  }
  let v;
  try {
    v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new MobileError(400, 'JSON tidak valid.');
  }
  if (!v || typeof v !== 'object' || Array.isArray(v))
    throw new MobileError(400, 'Body tidak valid.');
  return v;
}
async function handle(r: NextRequest, c: Context) {
  try {
    const p = (await c.params).path,
      path = p.join('/'),
      m = r.method;
    // Relays already enforce their own bounds and rate limits, including byte ranges.
    if (m === 'GET' && path === 'image') return imageApi(r);
    if (m === 'GET' && path === 'media') return videoApi(r);
    const limited = await rateLimitGuard(r, {
      name: 'mobile',
      limit: 180,
      windowSeconds: 60,
    });
    if (limited) return limited;
    if (m === 'GET' && path === 'filters') return filtersApi(r);
    if (path.startsWith('auth/')) {
      const q = await consumeRateLimit('mobile-auth:' + clientIp(r), 20, 600);
      if (!q.allowed) return jsonResponse({ error: 'Terlalu banyak percobaan login.' }, 429);
    }
    if (m === 'GET' && path === 'config') {
      let firebase = null;
      try {
        const v = JSON.parse(process.env.FIREBASE_ANDROID_CONFIG_JSON || 'null');
        if (
          v &&
          ['apiKey', 'appId', 'projectId', 'senderId'].every(
            (k) => typeof v[k] === 'string' && v[k],
          )
        )
          firebase = {
            apiKey: v.apiKey,
            appId: v.appId,
            projectId: v.projectId,
            senderId: v.senderId,
          };
      } catch {}
      return jsonResponse({
        apiVersion: 1,
        maintenance: await appMaintenance().catch(() => null),
        googleClientId: (process.env.MOBILE_GOOGLE_CLIENT_ID || process.env.GOOGLE_CLIENT_ID)?.trim() || null,
        firebase,
        pushConfigured: firebaseConfigured(),
        privacyUrl: 'https://aznime.com/privacy',
        minimumVersionCode: 1,
      });
    }
    if (m === 'POST' && path === 'auth/challenge') return jsonResponse(await googleChallenge());
    if (m === 'POST' && path === 'auth/google')
      return jsonResponse(await googleLogin(await body(r)));
    if (m === 'POST' && path === 'auth/logout') {
      await mobileLogout(r);
      return jsonResponse({ ok: true });
    }
    if (m === 'GET' && path === 'me') {
      const user = await requireMobileUser(r);
      return jsonResponse({ user, stats: await accountStats(user.id) });
    }
    if (m === 'GET' && path === 'home') return jsonResponse(await mobileHome());
    if (m === 'GET' && (path === 'catalog' || path === 'search')) {
      if (path === 'search') r.nextUrl.searchParams.set('mode', 'full');
      const response = await (path === 'catalog' ? catalogApi(r) : searchApi(r));
      if (!response.ok) return response;
      const d = await response.json();
      return jsonResponse({
        items: d.results.map(mobileCard),
        nextPage: d.pagination.nextPage,
      });
    }
    if (m === 'GET' && path === 'schedule') return jsonResponse(await mobileSchedule());
    if (m === 'GET' && p.length === 2 && p[0] === 'anime')
      return jsonResponse(
        await mobileDetail(
          p[1],
          Math.min(1000000, Math.max(1, parseInt(r.nextUrl.searchParams.get('page') || '1') || 1)),
        ),
      );
    if (m === 'GET' && p.length === 2 && p[0] === 'episode')
      return jsonResponse(await mobileEpisode(p[1], Boolean(await mobileUser(r))));
    const user = await requireMobileUser(r);
    if (path === 'history') {
      if (m === 'DELETE') {
        const animeId = r.nextUrl.searchParams.get('animeId');
        if (!animeId || animeId.length > 200) throw new MobileError(422, 'ID tidak valid.');
        await removeHistory(user.id, animeId);
        return jsonResponse({ ok: true });
      }
      if (m === 'GET') return jsonResponse({ items: await listHistory(user.id) });
      if (m === 'POST') {
        const item = sanitizeHistoryItem(await body(r));
        if (!item) throw new MobileError(422, 'History tidak valid.');
        return jsonResponse({ item: await upsertHistory(user.id, item) });
      }
    }
    if (m === 'POST' && path === 'history/sync') {
      // Old signed previews send up to 100 full records in one request. This
      // larger bound applies only after authentication; count/field limits stay below.
      const d = await body(r, 1024 * 1024);
      if (!Array.isArray(d.items) || d.items.length > 100)
        throw new MobileError(422, 'History tidak valid.');
      return jsonResponse(await syncHistory(user.id, d.items));
    }
    if (path === 'favorites') {
      if (m === 'GET') return jsonResponse({ items: await listFavorites(user.id) });
      if (m === 'POST') {
        const item = sanitizeFavoriteInput(await body(r));
        if (!item) throw new MobileError(422, 'Favorit tidak valid.');
        return jsonResponse({ item: await addFavorite(user.id, item) });
      }
      if (m === 'DELETE') {
        const d = await body(r);
        if (typeof d.animeId !== 'string' || d.animeId.length > 200)
          throw new MobileError(422, 'ID tidak valid.');
        await removeFavorite(user.id, d.animeId);
        return jsonResponse({ ok: true });
      }
    }
    if (m === 'GET' && path === 'notifications/preferences' && r.nextUrl.searchParams.get('inbox') === '1')
      return jsonResponse(await mobileInbox(user.id));
    if (path === 'notifications/preferences') {
      if (m === 'GET') return jsonResponse(await getPushPreferences(user.id));
      if (m === 'POST') return jsonResponse(await updatePushPreferences(user.id, await body(r)));
    }
    if (path === 'notifications/device') {
      if (m === 'POST') {
        await registerPushDevice(user.id, await body(r));
        return jsonResponse({ ok: true });
      }
      if (m === 'DELETE') {
        const d = await body(r);
        if (typeof d.installationId !== 'string' || d.installationId.length !== 36)
          throw new MobileError(422, 'ID perangkat tidak valid.');
        await unregisterPushDevice(user.id, d.installationId);
        return jsonResponse({ ok: true });
      }
    }
    if (m === 'POST' && path === 'notifications/telegram-link')
      return jsonResponse(await telegramLinkCode(user.id));
    throw new MobileError(404, 'Endpoint tidak ditemukan.');
  } catch (e) {
    return jsonResponse(
      {
        error:
          e instanceof MobileError
            ? e.message
            : 'Layanan sedang tidak tersedia. Coba lagi sebentar lagi.',
      },
      e instanceof MobileError ? e.status : 503,
    );
  }
}
export const GET = handle;
export const POST = handle;
export const DELETE = handle;
