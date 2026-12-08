import test from 'node:test';
import assert from 'node:assert/strict';
import {ClipData} from '../dist/clip-data.js';

// Two recorded frames with different roots and masks for each of two players.
// Write the low and high 16-bit words separately to check the export's byte order.
function fixture(hasMask) {
  const jointNames = Array.from({length: 24}, (_, i) => 'joint' + i);
  const clip = {count: 2, fps: 25, chunkFrames: 2, players: [{id: 10}, {id: 11}], jointNames};
  if (hasMask) clip.hasJointMask = true;
  const records = [
    {ball: [100, 200, 11], players: [[100, 250, 0, 22, 0x0001, 0x0082], [300, 400, 0, 21, 0x0002, 0x0000]]},
    {ball: [150, 220, 15], players: [[120, 260, 0, 23, 0x0000, 0x0080], [360, 420, 0, 20, 0x0002, 0x0002]]}
  ];
  const words = records.flatMap(frame => [
    ...frame.ball, ...frame.players.flatMap(player => player.slice(0, hasMask ? 6 : 4))
  ]);
  const data = new ClipData(clip);
  data.tracking = new DataView(new ArrayBuffer(words.length * 2));
  words.forEach((value, index) => data.tracking.setInt16(index * 2, value, true));
  return data;
}

test('reads low and high landmark bits for each player and each frame', () => {
  const data = fixture(true);
  const start = data.sample(0), end = data.sample(1);
  assert.equal(start.supported(0, 'joint0'), true);
  assert.equal(start.supported(0, 'joint17'), true);
  assert.equal(start.supported(0, 'joint23'), true);
  assert.equal(start.supported(0, 'joint22'), false);
  assert.equal(start.supported(1, 'joint17'), false);
  assert.equal(end.supported(1, 'joint17'), true);
  assert.equal(end.supported(0, 'joint17'), false);
  assert.equal(end.supported(0, 'headCenter'), false);
  assert.equal(end.players[1].coverage, 20);
  assert.deepEqual(data.groundRootAt(1, 1), {x: 3.6, y: 4.2, heading: 0});
  assert.deepEqual(data.trails(1).get(11).at(-1), {x: 3.6, y: 4.2, z: 0});
});

test('requires support at both bracketing frames while interpolating', () => {
  const data = fixture(true);
  for (const f of [0.01, 0.5, 0.99]) {
    const sample = data.sample(f);
    assert.equal(sample.supported(0, 'joint23'), true);
    assert.equal(sample.supported(0, 'joint0'), false);
    assert.equal(sample.supported(1, 'joint17'), false);
    assert.equal(sample.supported(1, 'joint1'), true);
  }
});

test('legacy four-word player records retain tracking without claiming joint support', () => {
  const data = fixture(false);
  const sample = data.sample(1);
  assert.deepEqual(sample.ball, {x: 1.5, y: 2.2, z: .15});
  assert.deepEqual(sample.players.map(p => [p.x, p.y, p.coverage]), [[1.2, 2.6, 23], [3.6, 4.2, 20]]);
  assert.equal(sample.supported(1, 'joint23'), false);
  assert.equal(data.sample(0.5).supported(0, 'joint0'), false);
});
