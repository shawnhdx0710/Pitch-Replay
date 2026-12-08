import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {buildBallFlight} from '../dist/ball-flight.js';
import {ShoulderBallTrack} from '../dist/shoulder-ball.js';
import {ClipData} from '../dist/clip-data.js';

test('a biased roll with short optical spikes stays on the pitch', () => {
  const roll = Array(90).fill(0.23);
  roll[10] = 1.2;
  roll[30] = roll[31] = 1.1;
  assert.ok(buildBallFlight(roll, 25).every(z => z === 0.11));
});

test('a low parabolic bounce keeps its apex below the old height cutoff', () => {
  const arc = Array.from({length: 41}, (_, i) =>
    0.11 + Math.max(0, 0.19 - 4.905 * ((i - 20) / 25) ** 2));
  const height = buildBallFlight(arc, 25);
  assert.equal(height[20], arc[20]);
  assert.ok(height[18] < height[20] && height[20] > height[22]);
});

test('a stationary ball eases toward a nearby foot and releases over three frames', () => {
  const player = {id: 1, index: 0, heading: 0};
  const count = 30;
  const data = {
    clip: {count}, fps: 25,
    ballAtFrame: () => [1, 0, 0.2],
    framePair: i => ({first: i, last: i, t: 0}),
    sample: i => ({players: [player], pose: (_, name) =>
      i >= 10 && i < 20 && name === 'lBigToe' ? [0.8, 0, 0.04] : null})
  };
  const track = new ShoulderBallTrack(data);
  const pull = i => 1 - track.at(i)[0];
  assert.equal(pull(9), 0);
  for (let i = 10; i <= 13; i++) assert.ok(pull(i) > pull(i - 1));
  assert.ok(Math.abs(pull(13) - 0.82 * (0.20 - 0.15)) < 1e-10);
  for (let i = 20; i <= 23; i++) assert.ok(pull(i) < pull(i - 1));
  assert.equal(pull(23), 0);
});

test('an optical rebound preserves its measured valley and horizontal travel', () => {
  // A 1.4-second Sydney–Adelaide rebound, recorded at 25 Hz in centimetres.
  const cm = [
    115,117,115,114,109,100,92,79,66,56,48,40,38,36,36,37,38,41,
    44,47,51,55,59,62,65,68,70,72,74,78,85,92,106,120,136
  ];
  const data = {
    clip: {count: cm.length}, fps: 25,
    ballAtFrame: i => [i / 5, 2, cm[i] / 100],
    framePair: i => ({first: i, last: i, t: 0})
  };
  const track = new ShoulderBallTrack(data);
  for (const i of [4, 14, 24]) assert.deepEqual(track.at(i), data.ballAtFrame(i));
});

const web = new URL('../dist/', import.meta.url);
const catalog = JSON.parse(await readFile(new URL('data/catalog.json', web), 'utf8'));
async function readBinary(path) {
  const file = await readFile(new URL(path, web));
  return new DataView(file.buffer, file.byteOffset, file.byteLength);
}

for (const clip of catalog.clips) {
  test(clip.id + ' replays its landing moment and both timeline boundaries', async () => {
    const data = new ClipData(clip);
    data.tracking = await readBinary(clip.tracking);
    assert.equal(data.tracking.byteLength, 2 * clip.count * data.trackingStride);
    const last = clip.count - 1;
    for (const n of data.poseChunks(0, last)) {
      const chunk = await readBinary(clip.posePattern.replace('{chunk}', n));
      const frameCount = Math.min(clip.chunkFrames, clip.count - n * clip.chunkFrames);
      assert.equal(chunk.byteLength, 2 * frameCount * data.poseStride);
      data.cache.set(n, chunk);
    }
    assert.ok(clip.landingFrame >= 0 && clip.landingFrame <= last);
    assert.ok(clip.events.every(e => Number.isInteger(e.frame) && e.frame >= 0 && e.frame <= last));
    assert.ok(clip.possessions.every(p => p.start >= 0 && p.start <= p.end && p.end <= last));
    const landing = data.sample(clip.landingFrame);
    assert.ok(landing.players.some(p => p.id === clip.featuredId));
    const track = new ShoulderBallTrack(data);
    for (const i of [last, 0, clip.landingFrame, 0.5, last - 0.5]) {
      const center = track.at(i);
      assert.ok(center.every(Number.isFinite) && center[2] >= 0.11);
      assert.deepEqual(track.trailAt(i).at(-1), center);
      assert.deepEqual(new ShoulderBallTrack(data).at(i), center);
    }
  });
}
