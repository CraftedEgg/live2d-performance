import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PerformanceBeat,
  compileTimeline,
  fitTimelineSlew,
  mixAt,
  mixAtNative,
  timelineSlewViolations,
} from '../dist/mixer.js';
import { parseShape } from '../dist/shape.js';

function shape(ms, v) {
  return parseShape({
    ms,
    tracks: { ParamAngleX: [[0, 0], [0.3, v], [0.7, v * 0.9], [1, 0]] },
    amp: { ParamAngleX: 30 },
  });
}

test('compileTimeline: empty input -> null', () => {
  assert.equal(compileTimeline([]), null);
});

test('compileTimeline: sorts by atMs and computes duration', () => {
  const tl = compileTimeline([
    new PerformanceBeat({ semantic: 'b', shape: shape(1000, -0.3), atMs: 500 }),
    new PerformanceBeat({ semantic: 'a', shape: shape(800, -0.2), atMs: 0 }),
  ]);
  assert.ok(tl);
  assert.deepEqual(tl.beats.map((b) => b.semantic), ['a', 'b']);
  assert.equal(tl.durationMs, 1500);
});

test('mixAt sums overlapping beats', () => {
  const tl = compileTimeline([
    new PerformanceBeat({ semantic: 'a', shape: shape(1000, -0.3), atMs: 0 }),
    new PerformanceBeat({ semantic: 'b', shape: shape(1000, -0.3), atMs: 0 }),
  ]);
  const one = mixAt(compileTimeline([new PerformanceBeat({ semantic: 'a', shape: shape(1000, -0.3), atMs: 0 })]), 300);
  const two = mixAt(tl, 300);
  assert.ok(Math.abs(two.ParamAngleX - one.ParamAngleX * 2) < 1e-9);
});

test('mixAtNative clamps to parameter ceiling', () => {
  const tl = compileTimeline([
    new PerformanceBeat({ semantic: 'a', shape: shape(1000, -1.0), atMs: 0 }),
    new PerformanceBeat({ semantic: 'b', shape: shape(1000, -1.0), atMs: 0 }),
  ]);
  const native = mixAtNative(tl, 300);
  assert.ok(native.ParamAngleX >= -30 && native.ParamAngleX <= 30);
});

test('timelineSlewViolations detects over-slew overlap', () => {
  const fast = parseShape({
    ms: 1400,
    tracks: { ParamAngleX: [[0, 0], [0.23, -1.0], [1, 0]] },
    amp: { ParamAngleX: 30 },
  });
  const single = compileTimeline([new PerformanceBeat({ semantic: 'a', shape: fast, atMs: 0 })]);
  assert.equal(timelineSlewViolations(single).length, 0);

  const doubled = compileTimeline([
    new PerformanceBeat({ semantic: 'a', shape: fast, atMs: 0 }),
    new PerformanceBeat({ semantic: 'b', shape: fast, atMs: 0 }),
  ]);
  assert.ok(timelineSlewViolations(doubled).length > 0);

  const fitted = fitTimelineSlew(doubled);
  assert.ok(fitted);
  assert.equal(timelineSlewViolations(fitted).length, 0);
});

test('fitTimelineSlew returns same timeline when clean', () => {
  const tl = compileTimeline([new PerformanceBeat({ semantic: 'a', shape: shape(1400, -0.3), atMs: 0 })]);
  assert.equal(fitTimelineSlew(tl), tl);
});
