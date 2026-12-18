import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { CompanionPerformance, PerformanceOutcome } from '../dist/performance.js';
import { PerformanceCache } from '../dist/cache.js';
import { PerfRepeatPolicy, maxSpeechStretch, repeatRewritePerMinute, repeatWindowMs } from '../dist/grammar.js';
import { parseShape } from '../dist/shape.js';

const here = dirname(fileURLToPath(import.meta.url));
const readAsset = (name) => readFileSync(join(here, '..', 'assets', name), 'utf8');

function glance() {
  return parseShape({
    ms: 1400,
    tracks: { ParamAngleX: [[0, 0], [0.3, -0.3], [0.7, -0.28], [1, 0]] },
    amp: { ParamAngleX: 30 },
  });
}

function build({ director = null, nowMs = () => 1000000, repeatPolicy = PerfRepeatPolicy.limited, cache = new PerformanceCache() } = {}) {
  const sent = [];
  const perf = new CompanionPerformance({
    cache,
    send: (m) => sent.push(m),
    director,
    nowMs,
    repeatPolicy,
  });
  return { perf, sent, cache };
}

test('perform: cache hit replays without calling director', async () => {
  let asked = 0;
  const cache = new PerformanceCache();
  cache.add('reluctant_glance', glance());
  const { perf, sent } = build({
    cache,
    director: async () => {
      asked++;
      return glance();
    },
  });
  const v = await perf.perform('reluctant_glance');
  assert.ok(v);
  assert.equal(asked, 0);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].type, 'performance');
  assert.equal(sent[0].beats[0].ms, 1400);
  assert.equal(perf.trace.at(-1).outcome, PerformanceOutcome.replay);
});

test('perform: miss asks director, caches, second call replays', async () => {
  let asked = 0;
  const { perf, sent } = build({
    repeatPolicy: PerfRepeatPolicy.off,
    director: async () => {
      asked++;
      return glance();
    },
  });
  await perf.perform('brand_new');
  assert.equal(asked, 1);
  assert.equal(perf.trace.at(-1).outcome, PerformanceOutcome.miss);

  await perf.perform('brand_new');
  assert.equal(asked, 1, 'second call must replay from cache');
  assert.equal(perf.trace.at(-1).outcome, PerformanceOutcome.replay);
  assert.equal(sent.length, 2);
});

test('perform: no director records skipped', async () => {
  const { perf, sent } = build();
  assert.equal(await perf.perform('pout'), null);
  assert.equal(sent.length, 0);
  assert.equal(perf.trace.at(-1).outcome, PerformanceOutcome.skipped);
  assert.equal(perf.trace.at(-1).note, 'no director');
});

test('perform: empty normalized key records raw text', async () => {
  const { perf } = build();
  assert.equal(await perf.perform('委屈地撇嘴'), null);
  const entry = perf.trace.at(-1);
  assert.equal(entry.outcome, PerformanceOutcome.skipped);
  assert.equal(entry.semantic, '委屈地撇嘴');
  assert.equal(entry.note, 'key normalizes to empty');
});

test('perform: blank key records nothing', async () => {
  const { perf } = build();
  await perf.perform('   ');
  assert.equal(perf.trace.length, 0);
});

test('director failure reason lands in trace', async () => {
  const { PerformanceDirectionFailure } = await import('../dist/performance.js');
  const { perf } = build({
    director: async () => {
      throw new PerformanceDirectionFailure('shape rejected');
    },
  });
  await perf.perform('x');
  assert.equal(perf.trace.at(-1).note, 'shape rejected');
});

test('director unexpected error is hidden as director failed', async () => {
  const { perf } = build({
    director: async () => {
      throw new Error('sk-live-secret');
    },
  });
  await perf.perform('x');
  assert.equal(perf.trace.at(-1).note, 'director failed');
  assert.ok(!perf.trace.at(-1).line.includes('sk-live'));
});

test('repeat policy off: repeated key replays', async () => {
  let asked = 0;
  const cache = new PerformanceCache();
  cache.add('g', glance());
  const p = new CompanionPerformance({
    cache,
    send: () => {},
    director: async () => {
      asked++;
      return glance();
    },
    repeatPolicy: PerfRepeatPolicy.off,
    nowMs: () => 1000,
  });
  await p.perform('g');
  await p.perform('g');
  assert.equal(asked, 0);
});

test('repeat policy limited: rewrite on repeat, capped per minute', async () => {
  let now = 1000000;
  let asked = 0;
  const cache = new PerformanceCache();
  cache.add('glance', glance());
  const perf = new CompanionPerformance({
    cache,
    send: () => {},
    nowMs: () => now,
    repeatPolicy: PerfRepeatPolicy.limited,
    director: async () => {
      asked++;
      return glance();
    },
  });
  await perf.perform('glance');
  for (let i = 0; i < 4; i++) {
    now += 1000;
    perf.beginTurn();
    await perf.perform('glance');
  }
  assert.equal(asked, repeatRewritePerMinute);
});

test('repeat policy eager: rewrites every time within the window', async () => {
  let now = 1000000;
  let asked = 0;
  const cache = new PerformanceCache();
  cache.add('glance', glance());
  const perf = new CompanionPerformance({
    cache,
    send: () => {},
    nowMs: () => now,
    repeatPolicy: PerfRepeatPolicy.eager,
    director: async () => {
      asked++;
      return glance();
    },
  });
  await perf.perform('glance');
  for (let i = 0; i < 3; i++) {
    now += 1000;
    perf.beginTurn();
    await perf.perform('glance');
  }
  assert.equal(asked, 3);

  now += repeatWindowMs + 1;
  perf.beginTurn();
  await perf.perform('glance');
  assert.equal(asked, 3, 'outside window -> replay');
});

test('turn cap: one director call per turn, reset by beginTurn', async () => {
  let asked = 0;
  const { perf } = build({
    director: async () => {
      asked++;
      return glance();
    },
  });
  await perf.perform('aaa');
  await perf.perform('bbb');
  assert.equal(asked, 1);
  assert.equal(perf.trace.at(-1).note, 'turn cap');
  assert.equal(perf.trace.at(-1).outcome, PerformanceOutcome.skipped);

  perf.beginTurn();
  await perf.perform('ccc');
  assert.equal(asked, 2);
  assert.equal(perf.trace.at(-1).outcome, PerformanceOutcome.miss);
});

test('speech stretch: long line stretches, capped at 1.8x', async () => {
  const cache = new PerformanceCache();
  cache.add('glance', glance());
  const sent = [];
  const perf = new CompanionPerformance({
    cache,
    send: (m) => sent.push(m),
    nowMs: () => 1000,
    repeatPolicy: PerfRepeatPolicy.off,
  });
  await perf.perform('glance', { line: '一二三四五六七八九十一二三' });
  assert.equal(sent.at(-1).beats[0].ms, 2000);
  assert.ok(perf.trace.at(-1).note.includes('speech 2000ms'));

  await perf.perform('glance', { line: '字'.repeat(200) });
  assert.equal(sent.at(-1).beats[0].ms, Math.round(1400 * maxSpeechStretch));
  assert.ok(perf.trace.at(-1).note.includes('held'));
});

test('speech stretch: no line -> no stretch', async () => {
  const cache = new PerformanceCache();
  cache.add('glance', glance());
  const sent = [];
  const perf = new CompanionPerformance({ cache, send: (m) => sent.push(m), nowMs: () => 1000 });
  await perf.perform('glance');
  assert.equal(sent.at(-1).beats[0].ms, 1400);
  assert.equal(perf.trace.at(-1).note, null);
});

test('microBeat: throttled to 900ms, rotates, not traced', () => {
  let now = 1000;
  const sent = [];
  const perf = new CompanionPerformance({ cache: new PerformanceCache(), send: (m) => sent.push(m), nowMs: () => now });
  perf.microBeat();
  assert.equal(sent.length, 1);
  now += 400;
  perf.microBeat();
  assert.equal(sent.length, 1);
  now += 600;
  perf.microBeat();
  assert.equal(sent.length, 2);
  assert.equal(perf.trace.length, 0);
});

test('loadSeeds: loads all twelve seeds', () => {
  const { perf, cache } = build();
  const loaded = perf.loadSeeds(readAsset('seeds.json'));
  assert.equal(loaded, 12);
  assert.equal(cache.entryCount, 12);
});

test('trace line format', async () => {
  const cache = new PerformanceCache();
  cache.add('reluctant_glance', glance());
  const perf = new CompanionPerformance({ cache, send: () => {}, nowMs: () => 1000 });
  await perf.perform('reluctant_glance', { intensity: 0.6 });
  assert.equal(perf.trace.at(-1).line, '[perf] replay  key=reluctant_glance amp=0.60 ms=1400 tracks=1');
});

test('performTimeline sends fitted beats and traces', async () => {
  const { PerformanceBeat } = await import('../dist/mixer.js');
  const sent = [];
  const perf = new CompanionPerformance({ cache: new PerformanceCache(), send: (m) => sent.push(m), nowMs: () => 1000 });
  perf.performTimeline('macro-1', [
    new PerformanceBeat({ semantic: 'a', shape: glance(), atMs: 0 }),
    new PerformanceBeat({ semantic: 'b', shape: glance(), atMs: 200 }),
  ]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].beats.length, 2);
  assert.equal(perf.trace.at(-1).note, '2 beats');
});
