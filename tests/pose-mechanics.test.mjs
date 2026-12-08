import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {estimatedMetrics, inspectPose, JOINTS} from '../dist/pose-mechanics.js';

const pose = {
  midHip: [2, 0, 1],
  lHip: [2, .2, 1], lKnee: [2, .2, .6], lAnkle: [2, .2, 0],
  rHip: [2, -.2, 1], rKnee: [2, -.2, .6], rAnkle: [2.4, -.2, .6],
  lShoulder: [2, .2, 1.5], rShoulder: [2, -.2, 1.5],
  lElbow: [2, .2, 1.25], lWrist: [2.3, .2, 1.25], nose: [2.1, 0, 1.7]
};
const measure = (joints, name, x = 5, y = 0) =>
  inspectPose(key => joints[key] ?? null, name, {x, y, z: 3});
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-5, a + ' differs from ' + b);

test('explorer names match the 24 pose landmarks in every showcase clip', async () => {
  const catalog = JSON.parse(await readFile(new URL('../dist/data/catalog.json', import.meta.url)));
  assert.equal(JOINTS.length, 24);
  for (const clip of catalog.clips) {
    const names = clip.jointNames.filter(name => name !== 'headCenter');
    assert.deepEqual(new Set(JOINTS.map(joint => joint.name)), new Set(names));
  }
});

test('uses a 3D interior angle, planar ankle spacing and pelvis height', () => {
  const m = measure(pose, 'lElbow');
  assert.deepEqual(m.point, pose.lElbow);
  close(m.angle, 90);
  close(m.leftKnee, 180);
  close(m.rightKnee, 90);
  close(m.stanceWidth, Math.hypot(.4, .4));
  close(m.hipHeight, 1);
  close(m.trunkLean, 0);
  assert.equal(measure(pose, 'nose').angle, null);
});

test('torso facing follows anatomical left/right; vertical lean uses the shoulder midpoint', () => {
  close(measure(pose, 'midHip', 5, 0).orientation, 0);
  close(measure(pose, 'midHip', 2, -4).orientation, 90);
  close(measure(pose, 'midHip', -2, 0).orientation, 180);
  const reversed = {...pose, lShoulder: pose.rShoulder, rShoulder: pose.lShoulder};
  close(measure(reversed, 'midHip', 5, 0).orientation, 180);
  const leaning = {...pose, lShoulder: [2.5, .2, 1.5], rShoulder: [2.5, -.2, 1.5]};
  close(measure(leaning, 'midHip').trunkLean, 45);
});

test('missing or coincident landmarks affect only the measurements that need them', () => {
  const missing = measure({...pose, lAnkle: null}, 'lAnkle');
  assert.equal(missing.point, null);
  assert.equal(missing.leftKnee, null);
  assert.equal(missing.stanceWidth, null);
  close(missing.rightKnee, 90);
  assert.equal(measure({...pose, lWrist: pose.lElbow}, 'lElbow').angle, null);
  assert.equal(measure(pose, 'lKnee', 2, 0).orientation, null);
  assert.equal(measure({...pose, rShoulder: pose.lShoulder}, 'nose').orientation, null);
  assert.equal(measure({...pose, midHip: [2, 0, 1.5]}, 'nose').trunkLean, null);
});

test('source provenance follows the landmarks for each readout', () => {
  const supported = name => name !== 'lAnkle';
  const m = estimatedMetrics(supported, 'lKnee');
  assert.equal(m.point, false);
  assert.equal(m.angle, true);
  assert.equal(m.leftKnee, true);
  assert.equal(m.stanceWidth, true);
  for (const key of ['rightKnee', 'hipHeight', 'orientation', 'trunkLean']) assert.equal(m[key], false);
  assert.equal(estimatedMetrics(supported, 'lAnkle').point, true);
  assert.equal(estimatedMetrics(() => false, 'nose').angle, false);
  assert.equal(JOINTS.find(j => j.name === 'lKnee').angleHint, 'Left hip → Left knee → Left ankle');
});
