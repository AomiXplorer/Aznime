import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MobileError, googleLogin, mobileToken, requireMobileUser } from './auth';
import { sanitizePushPreferences } from './notifications';
import { validMobileSlug } from './catalog';

test('mobile credentials require an opaque bearer token, never cookies or user IDs', async () => {
  const token = 'a'.repeat(43);
  assert.equal(
    mobileToken(
      new Request('https://example.test', {
        headers: { authorization: `Bearer ${token}` },
      }),
    ),
    token,
  );
  for (const value of [
    'Basic ' + token,
    'Bearer short',
    'Bearer ' + token + ' extra',
    'Bearer ../' + token,
  ]) {
    assert.equal(
      mobileToken(
        new Request('https://example.test', {
          headers: { authorization: value },
        }),
      ),
      null,
    );
  }
  await assert.rejects(
    requireMobileUser(
      new Request('https://example.test?userId=someone', {
        headers: { cookie: 'userId=someone' },
      }),
    ),
    (e: unknown) => e instanceof MobileError && e.status === 401,
  );
});

test('Google login rejects incomplete credentials before any provider or database calls', async () => {
  for (const input of [
    {},
    { userId: 'someone' },
    { challengeId: '../bad', idToken: 'x' },
    { challengeId: 'a'.repeat(32), idToken: 'x'.repeat(12001) },
  ]) {
    await assert.rejects(
      googleLogin(input),
      (e: unknown) => e instanceof MobileError && e.status === 422,
    );
  }
});

test('push settings whitelist fields and reject coercion, oversized subscriptions and paths', () => {
  assert.deepEqual(
    sanitizePushPreferences({
      enabled: true,
      user_id: 'another-user',
      followed_anime_ids: ['clannad', 'clannad'],
    }),
    { enabled: true, followed_anime_ids: ['clannad'] },
  );
  for (const input of [
    { enabled: 'true' },
    { updates: 1 },
    { followed_anime_ids: ['/../private'] },
    { followed_anime_ids: Array(501).fill('clannad') },
  ]) {
    assert.throws(
      () => sanitizePushPreferences(input),
      (e: unknown) => e instanceof MobileError && e.status === 422,
    );
  }
});

test('mobile identifiers cannot inject paths, queries or foreign origins', () => {
  assert.equal(validMobileSlug('clannad-after-story-episode-1'), 'clannad-after-story-episode-1');
  for (const value of [
    '',
    '../secret',
    'https://example.test',
    'a?userId=b',
    'a/b',
    'a'.repeat(301),
  ]) {
    assert.throws(
      () => validMobileSlug(value),
      (e: unknown) => e instanceof MobileError && e.status === 400,
    );
  }
});
