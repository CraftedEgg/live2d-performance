import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PerfAdapt,
  PerfMiss,
  PerfReplay,
  PerfState,
  PerformanceCache,
  similarityOf,
} from '../dist/cache.js';
import { parseShape } from '../dist/shape.js';

function shape(ms = 1400) {
  return parseShape({
    ms,
    tracks: { ParamAngleX: [[0, 0], [0.3, -0.3], [0.7, -0.28], [1, 0]] },
    amp: { ParamAngleX: 30 },
  });
}

test('resolve: exact hit returns replay', () => {
  const cache = new PerformanceCache();
  cache.add('reluctant_glance', shape());
  const r = cache.resolve('reluctant_glance', 1.0);
  assert.ok(r instanceof PerfReplay);
  assert.equal(r.intensity, 1.0);
});

test('resolve: similar key replays, loosely similar adapts, unrelated misses', () => {
  const cache = new PerformanceCache();
  cache.add('reluctant_glance', shape());
  assert.ok(cache.resolve('reluctant_glance_2', 1) instanceof PerfReplay);
  assert.ok(cache.resolve('reluctant', 1) instanceof PerfAdapt);
  assert.ok(cache.resolve('completely_different', 1) instanceof PerfMiss);
});

test('similarity is word-set Jaccard', () => {
  assert.equal(similarityOf('a_b', 'a_b'), 1);
  assert.ok(Math.abs(similarityOf('reluctant_glance', 'reluctant_admission') - 1 / 3) < 1e-9);
  assert.equal(similarityOf('a', 'b'), 0);
});

test('add: variant pool is capped and evicts the worst', () => {
  const cache = new PerformanceCache({ maxVariantsPerEntry: 2 });
  cache.add('a', shape(1000));
  cache.add('a', shape(1100));
  cache.add('a', shape(1200));
  const entry = cache.entries[0];
  assert.equal(entry.variants.length, 2);
});

test('record: positive feedback promotes probation -> active after 3 uses', () => {
  const cache = new PerformanceCache();
  const v = cache.add('a', shape());
  for (let i = 0; i < 3; i++) cache.record(v, { positive: true });
  assert.equal(v.state, PerfState.active);
});

test('record: negative feedback retires after probation', () => {
  const cache = new PerformanceCache();
  const v = cache.add('a', shape());
  for (let i = 0; i < 3; i++) cache.record(v, { positive: false });
  assert.equal(v.state, PerfState.retired);
  assert.ok(cache.resolve('a', 1) instanceof PerfMiss);
});

test('prune removes retired variants and empty entries', () => {
  const cache = new PerformanceCache();
  const v = cache.add('a', shape());
  for (let i = 0; i < 3; i++) cache.record(v, { positive: false });
  cache.prune();
  assert.equal(cache.entryCount, 0);
});

test('fatigue: recently used variant scores lower', () => {
  let now = new Date('2026-01-01T00:00:00Z');
  const cache = new PerformanceCache({ clock: () => now });
  const v = cache.add('a', shape());
  cache.record(v, { positive: true });
  const fresh = cache['_score'](v, now);
  now = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const recovered = cache['_score'](v, now);
  assert.ok(recovered > fresh);
});

test('sequence and macro mining', () => {
  const cache = new PerformanceCache();
  const v = cache.add('a', shape());
  for (let i = 0; i < 12; i++) cache.record(v, { positive: true });
  for (let i = 0; i < 12; i++) cache.recordSequence('a', 'b');
  const macros = cache.mineMacros();
  assert.equal(macros.length, 1);
  assert.equal(macros[0].first, 'a');
  assert.equal(macros[0].second, 'b');
  assert.ok(Math.abs(macros[0].confidence - 1) < 1e-9);
});

test('toJson / fromJson round-trips and skips bad entries', () => {
  const cache = new PerformanceCache();
  const v = cache.add('a', shape());
  cache.record(v, { positive: true, context: 'confession' });
  const json = cache.toJson();
  const back = PerformanceCache.fromJson(json);
  assert.equal(back.entryCount, 1);
  assert.equal(back.entries[0].semantic, 'a');
  assert.equal(back.entries[0].contexts.confession, 1);
  assert.equal(back.entries[0].variants[0].positive, 1);

  const bad = PerformanceCache.fromJson({ entries: [{ semantic: 'x', variants: [{ shape: { ms: 5 } }] }] });
  assert.equal(bad.entryCount, 0);
});
