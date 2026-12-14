import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const first = 'f24c37a2-84ce-4388-8237-d128977c8311';
const second = 'e24c37a2-84ce-4388-8237-d128977c8312';
const devices = ['a24c37a2-84ce-4388-8237-d128977c8311', 'b24c37a2-84ce-4388-8237-d128977c8312'];
before(async () => {
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  for (const name of [
    '20261126143703_hybrid_persistence.sql',
    '20261126145536_history_only_cutover.sql',
    '20261213165757_android_notifications.sql',
  ]) {
    await db.exec(
      await readFile(new URL('../../supabase/migrations/' + name, import.meta.url), 'utf8'),
    );
  }
  await db.exec('set role service_role');
  for (const [i, id] of [first, second].entries()) {
    await db.query('insert into public.aznime_library_owners(id) values($1)', [id]);
    await db.query(
      "insert into public.aznime_push_preferences(user_id,enabled,episodes,followed_anime_ids) values($1,true,$2,array['clannad'])",
      [id, i === 0],
    );
    await db.query(
      'insert into public.aznime_push_devices(installation_id,user_id,token) values($1,$2,$3)',
      [devices[i], id, 'test-device-token-unique-' + i],
    );
  }
});
after(async () => db.close());
const enqueue = (id: string, anime = 'clannad') =>
  db.query<{ n: number }>(
    "select public.aznime_enqueue_push($1,'episodes',$2,'Episode baru','Tersedia sekarang','/anime/clannad') as n",
    [id, anime],
  );

test('durable enqueue is idempotent and respects followed-only preferences', async () => {
  assert.equal((await enqueue('episode:first')).rows[0].n, 2);
  assert.equal((await enqueue('episode:first')).rows[0].n, 0);
  assert.equal((await enqueue('episode:other', 'other-anime')).rows[0].n, 1);
});

test('claims recheck preferences and lease deliveries against duplicate workers', async () => {
  await db.query('update public.aznime_push_preferences set enabled=false where user_id=$1', [
    second,
  ]);
  const claimed = await db.query<{ installation_id: string }>(
    'select * from public.aznime_claim_push(20)',
  );
  assert.equal(claimed.rows.length, 2);
  assert.ok(claimed.rows.every((r) => r.installation_id === devices[0]));
  assert.equal((await db.query('select * from public.aznime_claim_push(20)')).rows.length, 0);
  await db.query('update public.aznime_push_preferences set enabled=true where user_id=$1', [
    second,
  ]);
  assert.equal((await db.query('select * from public.aznime_claim_push(20)')).rows.length, 1);
});

test('queued messages cannot move to another account when an installation changes owner', async () => {
  await enqueue('episode:handoff');
  await db.query('update public.aznime_push_devices set user_id=$1 where installation_id=$2', [
    second,
    devices[0],
  ]);
  const rows = await db.query<{ installation_id: string }>(
    'select * from public.aznime_claim_push(20)',
  );
  assert.ok(rows.rows.every((r) => r.installation_id !== devices[0]));
  await db.query('update public.aznime_push_devices set user_id=$1 where installation_id=$2', [
    first,
    devices[0],
  ]);
});

test('Telegram linking preserves one-to-one ownership on relinking', async () => {
  await db.query('select public.aznime_link_telegram($1,100)', [first]);
  await db.query('select public.aznime_link_telegram($1,100)', [second]);
  await db.query('select public.aznime_link_telegram($1,200)', [second]);
  assert.deepEqual(
    (await db.query('select telegram_id::text,user_id from public.aznime_telegram_links')).rows,
    [{ telegram_id: '200', user_id: second }],
  );
});

test('public database roles cannot access notification tables or privileged RPCs', async () => {
  const tables = [
    'aznime_push_preferences',
    'aznime_push_devices',
    'aznime_telegram_links',
    'aznime_push_settings',
    'aznime_push_events',
    'aznime_push_deliveries',
  ];
  for (const role of ['anon', 'authenticated']) {
    await db.exec('reset role; set role ' + role);
    try {
      for (const table of tables)
        await assert.rejects(db.query('select * from public.' + table), {
          code: '42501',
        });
      await assert.rejects(db.query('select * from public.aznime_claim_push(10)'), {
        code: '42501',
      });
      await assert.rejects(db.query('select public.aznime_link_telegram($1,999)', [first]), {
        code: '42501',
      });
    } finally {
      await db.exec('reset role; set role service_role');
    }
  }
  const rows = await db.query<{ relrowsecurity: boolean }>(
    'select relrowsecurity from pg_class where relname = any($1::text[])',
    [tables],
  );
  assert.equal(rows.rows.length, 6);
  assert.ok(rows.rows.every((r) => r.relrowsecurity));
  await assert.rejects(
    db.query(
      "insert into public.aznime_push_events(id,category,title,body,path) values('unsafe','updates','a','b','https://evil.test')",
    ),
    { code: '23514' },
  );
});

test('owner broadcasts require private administrator chat', async () => {
  const { mobileTelegramCommand } = await import('./telegram');
  for (const [privateChat, admin] of [[false, true], [true, false]]) {
    assert.match(await mobileTelegramCommand('/appnotify announce test', 123, privateChat, admin) || '', /pribadi admin/);
  }
});

test('APK maintenance commands are private, admin only and distinct from web maintenance', async () => {
  const { mobileTelegramCommand } = await import('./telegram');
  const { appMaintenanceCommand } = await import('./maintenance');
  for (const [privateChat, admin] of [[false,true],[true,false]]) {
    assert.match(await mobileTelegramCommand('/appmaintenance on', 1, privateChat, admin) || '', /pribadi admin/);
  }
  let state = {enabled:false,message:''};
  const apply = async (value?: typeof state) => state = value || state;
  await appMaintenanceCommand(['on','Server','sibuk'], apply);
  assert.deepEqual(state, {enabled:true,message:'Server sibuk'});
  await appMaintenanceCommand(['off','invalid'], apply);
  assert.equal(state.enabled,true);
  await appMaintenanceCommand(['off'], apply);
  assert.deepEqual(state,{enabled:false,message:''});
});
