import { randomUUID } from 'node:crypto';
import { GoogleAuth } from 'google-auth-library';
import { database } from '../db/supabase';
import { randomToken, sessionTokenHash } from '../auth/crypto';
import { kvGetDel, kvSet } from '../auth/redis';
import { MobileError } from './auth';
export interface PushPreferences {
  enabled: boolean;
  episodes: boolean;
  following: boolean;
  announcements: boolean;
  updates: boolean;
  followed_anime_ids: string[];
}
export const PUSH_DEFAULTS: PushPreferences = {
  enabled: true,
  episodes: true,
  following: true,
  announcements: true,
  updates: true,
  followed_anime_ids: [],
};
const check = (error: unknown) => {
  if (error) throw new MobileError(503, 'Layanan notifikasi sedang tidak tersedia.');
};
export function sanitizePushPreferences(input: Record<string, unknown>) {
  const out: Partial<PushPreferences> = {};
  for (const key of ['enabled', 'episodes', 'following', 'announcements', 'updates'] as const) {
    if (key in input) {
      if (typeof input[key] !== 'boolean') throw new MobileError(422, 'Preferensi tidak valid.');
      out[key] = input[key];
    }
  }
  if ('followed_anime_ids' in input) {
    if (
      !Array.isArray(input.followed_anime_ids) ||
      input.followed_anime_ids.length > 500 ||
      input.followed_anime_ids.some(
        (v) => typeof v !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,199}$/i.test(v),
      )
    )
      throw new MobileError(422, 'Daftar anime tidak valid.');
    out.followed_anime_ids = [...new Set(input.followed_anime_ids as string[])];
  }
  return out;
}
async function ensureOwner(id: string) {
  const db = database();
  check(
    (
      await db
        .from('aznime_library_owners')
        .upsert({ id }, { onConflict: 'id', ignoreDuplicates: true })
    ).error,
  );
  check(
    (
      await db
        .from('aznime_push_preferences')
        .upsert({ user_id: id, enabled: true }, { onConflict: 'user_id', ignoreDuplicates: true })
    ).error,
  );
}
export async function getPushPreferences(id: string) {
  await ensureOwner(id);
  const { data, error } = await database()
    .from('aznime_push_preferences')
    .select('enabled,episodes,following,announcements,updates,followed_anime_ids')
    .eq('user_id', id)
    .single();
  check(error);
  return data as PushPreferences;
}
export async function updatePushPreferences(id: string, input: Record<string, unknown>) {
  const patch = sanitizePushPreferences(input);
  await ensureOwner(id);
  check(
    (
      await database()
        .from('aznime_push_preferences')
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq('user_id', id)
    ).error,
  );
  return getPushPreferences(id);
}
export async function registerPushDevice(id: string, input: Record<string, unknown>) {
  if (
    typeof input.installationId !== 'string' ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(input.installationId) ||
    typeof input.token !== 'string' ||
    input.token.length < 20 ||
    input.token.length > 4096
  )
    throw new MobileError(422, 'Perangkat tidak valid.');
  await ensureOwner(id);
  check(
    (
      await database().from('aznime_push_devices').upsert(
        {
          installation_id: input.installationId,
          user_id: id,
          token: input.token,
          active: true,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'installation_id' },
      )
    ).error,
  );
}
export async function unregisterPushDevice(id: string, installationId: string) {
  check(
    (
      await database()
        .from('aznime_push_devices')
        .delete()
        .eq('user_id', id)
        .eq('installation_id', installationId)
    ).error,
  );
}
export async function telegramLinkCode(id: string) {
  const name = process.env.TELEGRAM_BOT_USERNAME?.trim();
  if (!name || !/^\w{5,32}$/.test(name))
    throw new MobileError(503, 'Username bot Telegram belum dikonfigurasi.');
  await ensureOwner(id);
  const code = randomToken(24);
  await kvSet('mobile:telegram-link:' + sessionTokenHash(code), id, 300);
  return { url: `https://t.me/${name}?start=link_${code}`, expiresIn: 300 };
}
export async function consumeTelegramLink(code: string, telegramId: number) {
  if (!/^[A-Za-z0-9_-]{24,100}$/.test(code) || !Number.isSafeInteger(telegramId)) return false;
  const id = await kvGetDel('mobile:telegram-link:' + sessionTokenHash(code));
  if (!id) return false;
  check(
    (
      await database().rpc('aznime_link_telegram', {
        p_user: id,
        p_telegram: telegramId,
      })
    ).error,
  );
  return true;
}
export async function telegramLinkedUser(id: number) {
  const { data, error } = await database()
    .from('aznime_telegram_links')
    .select('user_id')
    .eq('telegram_id', id)
    .maybeSingle();
  check(error);
  return data?.user_id as string | undefined;
}
export async function pushSettings(patch?: Record<string, boolean>) {
  const db = database();
  if (patch)
    check(
      (
        await db
          .from('aznime_push_settings')
          .update({ ...patch, updated_at: new Date().toISOString() })
          .eq('singleton', true)
      ).error,
    );
  const { data, error } = await db
    .from('aznime_push_settings')
    .select('enabled,episodes,announcements,updates,feed_initialized')
    .eq('singleton', true)
    .single();
  check(error);
  return data;
}
export async function enqueuePush(e: {
  id?: string;
  category: 'episodes' | 'announcements' | 'updates';
  animeId?: string;
  title: string;
  body: string;
  path: string;
}) {
  const { data, error } = await database().rpc('aznime_enqueue_push', {
    p_id: e.id || randomUUID(),
    p_category: e.category,
    p_anime: e.animeId || null,
    p_title: e.title.slice(0, 120),
    p_body: e.body.slice(0, 500),
    p_path: e.path,
  });
  check(error);
  return Number(data || 0);
}
let auth: GoogleAuth | undefined;
export const firebaseConfigured = () =>
  Boolean(
    process.env.FIREBASE_PROJECT_ID?.trim() && process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim(),
  );
export async function deliverPushQueue() {
  if (!firebaseConfigured()) throw new MobileError(503, 'Firebase FCM belum dikonfigurasi.');
  const project = process.env.FIREBASE_PROJECT_ID!.trim();
  if (!/^[a-z][a-z0-9-]{4,62}$/.test(project))
    throw new MobileError(503, 'Konfigurasi Firebase tidak valid.');
  if (!auth) {
    let credentials;
    try {
      credentials = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON!);
    } catch {
      throw new MobileError(503, 'Konfigurasi Firebase tidak valid.');
    }
    auth = new GoogleAuth({
      credentials,
      scopes: ['https://www.googleapis.com/auth/firebase.messaging'],
    });
  }
  const db = database();
  if (!(await pushSettings())?.enabled) return { sent: 0, failed: 0 };
  const client = await auth.getClient(),
    { data, error } = await db.rpc('aznime_claim_push', { p_limit: 20 });
  check(error);
  let sent = 0,
    failed = 0;
  const rows = data || [];
  for (let offset = 0; offset < rows.length; offset += 5)
    await Promise.all(
      rows.slice(offset, offset + 5).map(async (row: Record<string, string>) => {
        try {
          await client.request({
            url: `https://fcm.googleapis.com/v1/projects/${project}/messages:send`,
            method: 'POST',
            timeout: 8000,
            data: {
              message: {
                token: row.token,
                data: {
                  id: row.event_id,
                  title: row.title,
                  body: row.body,
                  path: row.path,
                  category: row.category,
                  userId: row.user_id,
                  animeId: row.anime_id || '',
                },
                android: { priority: 'normal', ttl: '86400s' },
              },
            },
          });
          check(
            (
              await db
                .from('aznime_push_deliveries')
                .update({
                  state: 'sent',
                  updated_at: new Date().toISOString(),
                })
                .eq('event_id', row.event_id)
                .eq('installation_id', row.installation_id)
            ).error,
          );
          sent++;
        } catch (e) {
          failed++;
          const invalid = JSON.stringify(
            (e as { response?: { data?: unknown } })?.response?.data || '',
          ).includes('UNREGISTERED');
          if (invalid)
            await db
              .from('aznime_push_devices')
              .update({ active: false })
              .eq('installation_id', row.installation_id);
          await db
            .from('aznime_push_deliveries')
            .update({
              state: invalid ? 'failed' : 'pending',
              available_at: new Date(Date.now() + 300000).toISOString(),
            })
            .eq('event_id', row.event_id)
            .eq('installation_id', row.installation_id);
        }
      }),
    );
  return { sent, failed };
}

/** APK-only fallback for owner broadcasts. Never expose other accounts or delivery tokens. */
export async function mobileInbox(userId: string) {
  const [result, settings] = await Promise.all([
    database().from('aznime_push_preferences').select('enabled,announcements,updates').eq('user_id',userId).maybeSingle(),
    pushSettings(),
  ]);
  check(result.error);
  const prefs = result.data;
  if (!prefs?.enabled || !settings?.enabled) return [];
  const categories = (['announcements', 'updates'] as const).filter(k => settings[k] && prefs[k]);
  if (!categories.length) return [];
  const { data, error } = await database().from('aznime_push_events')
    .select('id,category,title,body,path,created_at')
    .in('category', categories)
    .gte('created_at', new Date(Date.now() - 86400000).toISOString())
    .order('created_at', { ascending: false }).limit(20);
  check(error);
  return (data ?? []).map(({created_at, ...event}) => ({...event, receivedAt: Date.parse(created_at)}));
}
