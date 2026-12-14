import assert from 'node:assert/strict';
import { after, before, mock, test } from 'node:test';
import { NextRequest } from 'next/server';
import { DELETE as mobileDelete, GET as mobileGet, POST as mobilePost } from '../../app/api/mobile/v1/[...path]/route';
import { OAuth2Client } from 'google-auth-library';
import { MobileError, googleChallenge, googleLogin, mobileLogout, mobileUser } from './auth';
import { sessionTokenHash } from '../auth/crypto';

// In-memory upstreams are confined to this test process; production uses real Redis/Google.
const original = { ...process.env };
const values = new Map<string, string>();
const mutations: string[][] = [];
const user = {
  id: 'f24c37a2-84ce-4388-8237-d128977c8311',
  email: 'test@example.test',
  username: 'Test',
  provider: 'google',
  providerId: 'google-test',
  passwordHash: 'not-public',
};
let nonce = '';
let verified = true;
let redisDown = false;
before(() => {
  process.env.UPSTASH_REDIS_REST_URL = 'https://redis.example.test';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'test-only-placeholder';
  process.env.AUTH_SECRET = 'test-only-secret-with-at-least-32-characters';
  process.env.GOOGLE_CLIENT_ID = 'test-web-client.apps.googleusercontent.com';
  delete process.env.MOBILE_GOOGLE_CLIENT_ID;
  process.env.AZNIME_PERSISTENCE = 'redis';
  delete process.env.AZNIME_REDIS_KEY_PREFIX;
  values.set('oauth:google:google-test', user.id);
  mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    if (redisDown) return new Response('', { status: 503 });
    const parsed = JSON.parse(String(init.body));
    if (Array.isArray(parsed[0])) return Response.json(parsed.map(() => ({result:1})));
    const [cmd, key, value] = parsed;
    let result: unknown = null;
    if (cmd === 'EVAL') result = 1;
    if (cmd === 'ZCARD') result = key.endsWith(':favorites') ? 3 : 7;
    if (cmd === 'ZREVRANGE') result = [];
    if (cmd === 'ZREM' || cmd === 'HDEL') { mutations.push([cmd, key, value]); result = 1; }
    if (cmd === 'SET') {
      values.set(key, value);
      result = 'OK';
    }
    if (cmd === 'GET' || cmd === 'GETDEL') {
      result = values.get(key) || null;
      if (cmd === 'GETDEL') values.delete(key);
    }
    if (cmd === 'DEL') {
      values.delete(key);
      result = 1;
    }
    if (cmd === 'HGETALL' && key === 'user:' + user.id) result = Object.entries(user).flat();
    return Response.json({ result });
  });
  mock.method(OAuth2Client.prototype, 'verifyIdToken', async (options: { audience: string }) => {
    assert.equal(options.audience, process.env.MOBILE_GOOGLE_CLIENT_ID || process.env.GOOGLE_CLIENT_ID);
    return {
      getPayload: () => ({
        sub: 'google-test',
        email: user.email,
        email_verified: verified,
        nonce,
      }),
    };
  });
});
after(() => {
  mock.restoreAll();
  for (const k of Object.keys(process.env)) if (!(k in original)) delete process.env[k];
  Object.assign(process.env, original);
});

test('one-time nonce only permits one concurrent login and session uses server ownership', async () => {
  const c = await googleChallenge();
  nonce = c.nonce;
  const results = await Promise.allSettled([
    googleLogin({ challengeId: c.challengeId, idToken: 'test-token' }),
    googleLogin({ challengeId: c.challengeId, idToken: 'test-token' }),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const login = results.find((r) => r.status === 'fulfilled') as PromiseFulfilledResult<
    Awaited<ReturnType<typeof googleLogin>>
  >;
  assert.equal(login.value.user.id, user.id);
  assert.ok(!('passwordHash' in login.value.user));
  const request = new Request('https://example.test?userId=other', {
    headers: { authorization: 'Bearer ' + login.value.token },
  });
  assert.equal((await mobileUser(request))?.id, user.id);
  assert.ok(values.has('mobile:session:' + sessionTokenHash(login.value.token)));
  await mobileLogout(request);
  assert.equal(await mobileUser(request), null);
});

test('verified email and matching nonce are mandatory even for an existing Google identity', async () => {
  for (const mode of ['email', 'nonce']) {
    const c = await googleChallenge();
    nonce = mode === 'nonce' ? 'incorrect' : c.nonce;
    verified = mode !== 'email';
    await assert.rejects(
      googleLogin({ challengeId: c.challengeId, idToken: 'test-token' }),
      (e: unknown) => e instanceof MobileError && e.status === 401,
    );
  }
  verified = true;
});

test('expired sessions are rejected and Redis failure never grants access', async () => {
  const token = 'x'.repeat(43),
    key = 'mobile:session:' + sessionTokenHash(token);
  values.set(key, JSON.stringify({ userId: user.id, expiresAt: Date.now() - 1 }));
  const request = new Request('https://example.test', {
    headers: { authorization: 'Bearer ' + token },
  });
  assert.equal(await mobileUser(request), null);
  redisDown = true;
  try {
    await assert.rejects(mobileUser(request));
  } finally {
    redisDown = false;
  }
});


test('mobile OAuth audience is used for challenge and verification without replacing website audience', async () => {
  const website = process.env.GOOGLE_CLIENT_ID;
  process.env.MOBILE_GOOGLE_CLIENT_ID = 'android-web-client.apps.googleusercontent.com';
  try {
    const c = await googleChallenge();
    assert.equal(c.clientId, process.env.MOBILE_GOOGLE_CLIENT_ID);
    nonce = c.nonce;
    const login = await googleLogin({ challengeId: c.challengeId, idToken: 'test-token' });
    assert.equal(login.user.id, user.id);
    assert.equal(process.env.GOOGLE_CLIENT_ID, website);
  } finally {
    delete process.env.MOBILE_GOOGLE_CLIENT_ID;
  }
  assert.equal((await googleChallenge()).clientId, website);
});


test('mobile history deletion and profile counts use the authenticated owner, never a supplied userId', async () => {
  const token = 'd'.repeat(43);
  values.set('mobile:session:' + sessionTokenHash(token), JSON.stringify({userId:user.id,expiresAt:Date.now()+60000}));
  mutations.length=0;
  const request = new NextRequest('https://example.test/api/mobile/v1/history?animeId=anime-one&userId=other-owner', {method:'DELETE',headers:{authorization:'Bearer '+token}});
  const result=await mobileDelete(request,{params:Promise.resolve({path:['history']})});
  assert.equal(result.status,200);
  assert.deepEqual(await result.json(),{ok:true});
  assert.deepEqual(mutations,[['ZREM',`user:${user.id}:history`,'anime-one'],['HDEL',`user:${user.id}:history:data`,'anime-one']]);
  const profile=await mobileGet(new NextRequest('https://example.test/api/mobile/v1/me?userId=other-owner',{headers:{authorization:'Bearer '+token}}),{params:Promise.resolve({path:['me']})});
  const data=await profile.json();
  assert.equal(data.user.id,user.id);
  assert.deepEqual(data.stats,{history:7,favorites:3});
  assert.equal('passwordHash' in data.user,false);
  const unauthorized=await mobileDelete(new NextRequest('https://example.test/api/mobile/v1/history?animeId=anime-one&userId='+user.id,{method:'DELETE'}),{params:Promise.resolve({path:['history']})});
  assert.equal(unauthorized.status,401);
});


test('older APKs can sync a full history above 32 KiB while authentication and size/count limits remain enforced', async () => {
  const token='l'.repeat(43);
  values.set('mobile:session:'+sessionTokenHash(token),JSON.stringify({userId:user.id,expiresAt:Date.now()+60000}));
  const headers={authorization:'Bearer '+token,'Content-Type':'application/json'};
  const items=Array.from({length:100},(_,i)=>({animeId:'anime-'+i,title:'海'.repeat(200),poster:'https://example.test/'+'p'.repeat(450),updatedAt:Date.now()-i}));
  const payload=JSON.stringify({items});assert.ok(Buffer.byteLength(payload)>32768);
  const response=await mobilePost(new NextRequest('https://example.test/api/mobile/v1/history/sync',{method:'POST',headers,body:payload}),{params:Promise.resolve({path:['history','sync']})});
  assert.equal(response.status,200);assert.equal((await response.json()).items.length,100);
  const tooMany=await mobilePost(new NextRequest('https://example.test/api/mobile/v1/history/sync',{method:'POST',headers,body:JSON.stringify({items:[...items,items[0]]})}),{params:Promise.resolve({path:['history','sync']})});
  assert.equal(tooMany.status,422);
  const huge=JSON.stringify({items:[],padding:'x'.repeat(1024*1024)});
  const excessive=await mobilePost(new NextRequest('https://example.test/api/mobile/v1/history/sync',{method:'POST',headers,body:huge}),{params:Promise.resolve({path:['history','sync']})});
  assert.equal(excessive.status,413);
  const unauth=await mobilePost(new NextRequest('https://example.test/api/mobile/v1/history/sync',{method:'POST',body:payload}),{params:Promise.resolve({path:['history','sync']})});
  assert.equal(unauth.status,401);
});

test('broadcast inbox requires a mobile bearer session', async () => {
  const path = ['notifications','preferences'];
  const response = await mobileGet(new NextRequest('https://aznime.com/api/mobile/v1/notifications/preferences?inbox=1'), { params: Promise.resolve({ path }) });
  assert.equal(response.status, 401);
});
