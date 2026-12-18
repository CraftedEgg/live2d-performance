import test from 'node:test';
import assert from 'node:assert/strict';

import { PerformanceStage, createCubismSink, sampleNative } from '../dist/stage.js';

function tracks(v) {
  return { ParamAngleX: [[0, 0], [0.5, v], [1, 0]] };
}

test('sampleNative: smoothstep between keys', () => {
  const keys = [[0, 0], [1, 10]];
  assert.equal(sampleNative(keys, 0), 0);
  assert.equal(sampleNative(keys, 1), 10);
  assert.ok(Math.abs(sampleNative(keys, 0.5) - 5) < 1e-9);
});

test('PerformanceStage: applies offsets while playing, clears when done', () => {
  const seen = [];
  const stage = new PerformanceStage({ apply: (param, offset) => seen.push([param, offset]) });
  stage.play({ beats: [{ at: 0, ms: 1000, tracks: tracks(10) }] }, 0);
  assert.equal(stage.activeCount, 1);

  stage.update(500);
  assert.equal(seen.length, 1);
  assert.equal(seen[0][0], 'ParamAngleX');
  assert.ok(Math.abs(seen[0][1] - 10) < 1e-9);
  assert.equal(stage.activeCount, 1);

  stage.update(1000);
  assert.equal(stage.activeCount, 0, 'beat ends at p>=1');
  const before = seen.length;
  stage.update(1500);
  assert.equal(seen.length, before, 'no offsets after end');
});

test('PerformanceStage: future beat contributes nothing until its time', () => {
  const seen = [];
  const stage = new PerformanceStage({ apply: (param, offset) => seen.push([param, offset]) });
  stage.play({ beats: [{ at: 500, ms: 1000, tracks: tracks(10) }] }, 0);
  stage.update(200);
  assert.equal(seen.length, 0);
  stage.update(500);
  assert.equal(seen.length, 1);
});

test('PerformanceStage: play replaces previous beats; stop clears', () => {
  const seen = [];
  const stage = new PerformanceStage({ apply: (param, offset) => seen.push([param, offset]) });
  stage.play({ beats: [{ at: 0, ms: 1000, tracks: tracks(10) }] }, 0);
  stage.play({ beats: [{ at: 0, ms: 1000, tracks: tracks(20) }] }, 0);
  assert.equal(stage.activeCount, 1);
  stage.update(500);
  assert.ok(Math.abs(seen[0][1] - 20) < 1e-9);

  stage.stop();
  assert.equal(stage.activeCount, 0);
});

test('PerformanceStage: bad beats are skipped, NaN never reaches the model', () => {
  const seen = [];
  const stage = new PerformanceStage({ apply: (param, offset) => seen.push([param, offset]) });
  stage.play(
    {
      beats: [
        { at: 0, ms: 1000, tracks: { ParamAngleX: [[0, 0], [0.5, NaN], [1, 0]] } },
        { at: 0, ms: 1000, tracks: { ParamAngleX: [[0, 0], [0.5, 4], [1, 0]] } },
      ],
    },
    0,
  );
  assert.equal(stage.activeCount, 1);
  stage.update(500);
  assert.equal(seen.length, 1);
  assert.ok(Number.isFinite(seen[0][1]));
});

test('createCubismSink: identity without alias', () => {
  const calls = [];
  const model = { addParameterValueById: (id, value) => calls.push([id, value]) };
  const sink = createCubismSink(model);
  sink('ParamAngleX', 3);
  assert.deepEqual(calls, [['ParamAngleX', 3]]);
});

test('createCubismSink: alias with ids/scale and array form', () => {
  const calls = [];
  const model = { addParameterValueById: (id, value) => calls.push([id, value]) };
  const alias = {
    ParamAngleX: { ids: ['A_X', 'A_X2'], scale: 2 },
    ParamEyeLOpen: [{ id: 'E_L', scale: 0.5 }],
  };
  const sink = createCubismSink(model, { alias });
  sink('ParamAngleX', 3);
  sink('ParamEyeLOpen', 4);
  assert.deepEqual(calls, [
    ['A_X', 6],
    ['A_X2', 6],
    ['E_L', 2],
  ]);
});
