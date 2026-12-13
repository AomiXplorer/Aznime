import assert from 'node:assert/strict';
import test from 'node:test';
import type { MirrorServer } from './scraper/types';
import { berkasDriveQualities, resumeAfterQualityChange } from './player-quality';

const mirror = (name: string, overrides: Partial<MirrorServer> = {}): MirrorServer => ({
  name, available: true, type: 'video', provider: 'nimegami', url: `/api/video?u=${name}`, ...overrides,
});

test('BerkasDrive quality choices preserve source indices and exclude unrelated or unusable sources', () => {
  assert.deepEqual(berkasDriveQualities([
    mirror('MP4upload 1080p', { type: 'iframe' }),
    mirror('BerkasDrive 360p'),
    mirror('BerkasDrive 720p'),
    mirror('BerkasDrive 480p'),
    mirror('BerkasDrive 720p', { url: '/another-url' }),
    mirror('BerkasDrive 1080p', { available: false }),
    mirror('BerkasDrive 2160p', { url: null }),
    mirror('BerkasDrive 1440p', { provider: undefined }),
    mirror('BerkasDrive 1080p', { type: 'hls' }),
    mirror('BerkasDrive original'),
  ]), [
    { index: 2, label: '720p' }, { index: 3, label: '480p' }, { index: 1, label: '360p' },
  ]);
});

class Media extends EventTarget {
  currentTime = 0;
  duration = 1440;
  playbackRate = 1;
  paused = true;
  plays = 0;
  rejectPlay = false;
  pause() { this.paused = true; }
  play() {
    this.plays += 1;
    if (this.rejectPlay) return Promise.reject(new Error('Autoplay denied'));
    this.paused = false;
    return Promise.resolve();
  }
  event(name: string) { this.dispatchEvent(new Event(name)); }
  get video() { return this as unknown as HTMLVideoElement; }
}

test('quality switch restores exact playback position and speed before resuming once', () => {
  const media = new Media();
  let restored = 0;
  const stop = resumeAfterQualityChange(media.video, { time: 726.4, paused: false, rate: 1.5 }, () => restored++);
  media.event('canplay');
  assert.equal(restored, 0);
  media.event('loadedmetadata');
  assert.equal(media.currentTime, 726.4);
  assert.equal(media.playbackRate, 1.5);
  assert.equal(media.plays, 0);
  media.event('canplay');
  media.event('canplay');
  assert.equal(media.plays, 1);
  assert.equal(media.paused, false);
  assert.equal(restored, 1);
  stop();
});

test('a paused quality switch stays paused and clamps time to the new duration', () => {
  const media = new Media();
  media.duration = 900;
  media.paused = false;
  const stop = resumeAfterQualityChange(media.video, { time: 920, paused: true, rate: 0.75 }, () => undefined);
  media.event('loadedmetadata');
  media.event('canplay');
  assert.equal(media.currentTime, 900);
  assert.equal(media.playbackRate, 0.75);
  assert.equal(media.paused, true);
  assert.equal(media.plays, 0);
  stop();
});

test('cancelled quality load cannot seek or play over a newer choice', () => {
  const media = new Media();
  const snapshot = { time: 400, paused: false, rate: 2 };
  let cancelledRestores = 0;
  const cancel = resumeAfterQualityChange(media.video, snapshot, () => cancelledRestores++);
  cancel();
  let finalRestores = 0;
  const stop = resumeAfterQualityChange(media.video, snapshot, () => finalRestores++);
  media.event('loadedmetadata');
  media.event('canplay');
  assert.equal(cancelledRestores, 0);
  assert.equal(finalRestores, 1);
  assert.equal(media.currentTime, 400);
  assert.equal(media.plays, 1);
  stop();
});

test('autoplay rejection after a quality change does not raise an unhandled rejection', async () => {
  const media = new Media();
  media.rejectPlay = true;
  const stop = resumeAfterQualityChange(media.video, { time: 0, paused: false, rate: 1 }, () => undefined);
  media.event('loadedmetadata');
  media.event('canplay');
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(media.plays, 1);
  assert.equal(media.paused, true);
  stop();
});
