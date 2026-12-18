import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  fitToSlew,
  instantiate,
  parseShape,
  performanceWarnings,
  requiredMsForSlew,
  sampleTrack,
  shapeToJson,
  speakingTickShapes,
  stretchTo,
} from '../dist/shape.js';
import {
  edgeTimeEpsilon,
  maxActionMs,
  maxDelta,
  minActionMs,
  minRiseReturnRatio,
  neutralEpsilon,
} from '../dist/grammar.js';

const here = dirname(fileURLToPath(import.meta.url));
const readAsset = (name) => readFileSync(join(here, '..', 'assets', name), 'utf8');

function glance() {
  return parseShape({
    ms: 1400,
    tracks: {
      ParamAngleX: [
        [0.0, 0.0],
        [0.3, -0.3],
        [0.7, -0.28],
        [1.0, 0.0],
      ],
    },
    amp: { ParamAngleX: 30.0 },
  });
}

function crowded() {
  return parseShape({
    ms: 1400,
    tracks: {
      ParamAngleX: [[0.0, 0.0], [0.3, 0.6], [1.0, 0.0]],
      ParamAngleY: [[0.0, 0.0], [0.3, 0.6], [1.0, 0.0]],
      ParamAngleZ: [[0.0, 0.0], [0.3, 0.6], [1.0, 0.0]],
      ParamBodyAngleX: [[0.0, 0.0], [0.3, 0.6], [1.0, 0.0]],
    },
    amp: { ParamAngleX: 30, ParamAngleY: 30, ParamAngleZ: 30, ParamBodyAngleX: 10 },
  });
}

function snappyReturn() {
  return parseShape({
    ms: 1400,
    tracks: {
      ParamAngleY: [[0.0, 0.0], [0.7, 0.5], [0.8, 0.0], [1.0, 0.0]],
    },
    amp: { ParamAngleY: 30 },
  });
}

function flat() {
  return parseShape({
    ms: 800,
    tracks: { ParamEyeBallX: [[0.0, 0.0], [1.0, 0.0]] },
    amp: { ParamEyeBallX: 1 },
  });
}

test('parseShape: valid shape, defaults amp to ceiling', () => {
  const shape = parseShape({
    ms: 1400,
    tracks: { ParamAngleX: [[0, 0], [0.5, -0.3], [1, 0]] },
  });
  assert.ok(shape);
  assert.equal(shape.ms, 1400);
  assert.deepEqual(Object.keys(shape.tracks), ['ParamAngleX']);
  assert.equal(shape.amp.ParamAngleX, 30);
});

test('parseShape: rejects tail not returning to zero', () => {
  const shape = parseShape({
    ms: 1400,
    tracks: { ParamAngleX: [[0.0, 0.0], [0.5, -0.3], [1.0, -0.1]] },
  });
  assert.equal(shape, null);
});

test('parseShape: rejects unknown param names', () => {
  const shape = parseShape({
    ms: 1400,
    tracks: { ParamTailX: [[0.0, 0.0], [1.0, 0.0]] },
  });
  assert.equal(shape, null);
});

test('parseShape: rejects out-of-range values and bad ms', () => {
  assert.equal(parseShape({ ms: 1400, tracks: { ParamAngleX: [[0, 0], [0.5, 1.5], [1, 0]] } }), null);
  assert.equal(parseShape({ ms: 60000, tracks: { ParamAngleX: [[0, 0], [0.5, 0.3], [1, 0]] } }), null);
  assert.equal(parseShape({ ms: 50, tracks: { ParamAngleX: [[0, 0], [0.5, 0.3], [1, 0]] } }), null);
});

test('parseShape: skips a bad track but keeps the good one', () => {
  const shape = parseShape({
    ms: 1400,
    tracks: {
      ParamAngleX: [[0.0, 0.0], [0.5, -0.3], [1.0, 0.0]],
      ParamAngleY: [[0.0, 0.0], [0.5, -0.3], [1.0, -0.1]],
    },
  });
  assert.ok(shape);
  assert.deepEqual(Object.keys(shape.tracks), ['ParamAngleX']);
});

test('parseShape: all tracks bad -> null', () => {
  assert.equal(
    parseShape({
      ms: 1400,
      tracks: { ParamAngleX: [[0.0, 0.0], [0.5, -0.3], [1.0, -0.1]] },
    }),
    null,
  );
});

test('parseShape: accepts numeric strings and tolerances', () => {
  const shape = parseShape({
    ms: '1400',
    tracks: { ParamAngleX: [['0', '0'], ['0.5', '-0.3'], ['0.96', '0.01']] },
  });
  assert.ok(shape);
  assert.equal(shape.ms, 1400);
});

test('instantiate: native offsets scale with amp and intensity', () => {
  const shape = glance();
  const tracks = instantiate(shape, 0.5);
  const keys = tracks.ParamAngleX;
  assert.deepEqual(keys[0], [0, 0]);
  assert.equal(keys[1][1], -0.3 * 30 * 0.5);
});

test('requiredMsForSlew and fitToSlew', () => {
  const fast = parseShape({
    ms: 200,
    tracks: { ParamAngleX: [[0.0, 0.0], [0.05, -1.0], [1.0, 0.0]] },
    amp: { ParamAngleX: 30 },
  });
  const need = requiredMsForSlew(fast, 1.0);
  assert.ok(need >= 2500, `need=${need}`);
  const fitted = fitToSlew(fast, 1.0);
  assert.equal(fitted.ms, need);
  assert.ok(requiredMsForSlew(fitted, 1.0) <= fitted.ms);
});

test('stretchTo: longer only, softens amplitude, tracks untouched', () => {
  const shape = glance();
  assert.equal(stretchTo(shape, 1400), shape);
  const stretched = stretchTo(shape, 2800);
  assert.equal(stretched.ms, 2800);
  assert.equal(stretched.tracks, shape.tracks);
  assert.ok(Math.abs(stretched.amp.ParamAngleX - 30 / Math.sqrt(2)) < 0.001);
  assert.ok(requiredMsForSlew(stretched, 1.0) <= stretched.ms);
});

test('sampleTrack: smoothstep between keys', () => {
  const keys = [
    { t: 0, v: 0 },
    { t: 1, v: 1 },
  ];
  assert.equal(sampleTrack(keys, 0), 0);
  assert.equal(sampleTrack(keys, 1), 1);
  assert.ok(Math.abs(sampleTrack(keys, 0.5) - 0.5) < 1e-9);
});

test('speakingTickShapes: four valid shapes, none exceed slew at full strength', () => {
  assert.equal(speakingTickShapes.length, 4);
  for (const shape of speakingTickShapes) {
    assert.ok(requiredMsForSlew(shape, 1.0) <= shape.ms);
    for (const keys of Object.values(shape.tracks)) {
      assert.ok(Math.abs(keys[0].v) <= neutralEpsilon);
      assert.ok(Math.abs(keys[keys.length - 1].v) <= neutralEpsilon);
      assert.ok(keys[keys.length - 1].t >= 1 - edgeTimeEpsilon);
    }
  }
});

test('performanceWarnings: normal glance is clean', () => {
  assert.deepEqual(performanceWarnings(glance(), 1.0), []);
});

test('performanceWarnings: four params moving at once', () => {
  assert.ok(performanceWarnings(crowded(), 1.0).includes('4 params moving together'));
});

test('performanceWarnings: low intensity is not "moving together"', () => {
  assert.deepEqual(performanceWarnings(crowded(), 0.2), []);
});

test('performanceWarnings: fast return detected', () => {
  assert.ok(performanceWarnings(snappyReturn(), 1.0).includes('return faster than rise'));
});

test('performanceWarnings: flat track detected', () => {
  assert.ok(performanceWarnings(flat(), 1.0).includes('flat track'));
});

test('performanceWarnings: leading zero hold is not counted as rise', () => {
  const held = parseShape({
    ms: 2000,
    tracks: { ParamAngleY: [[0.0, 0.0], [0.44, 0.0], [0.62, -0.34], [1.0, 0.0]] },
    amp: { ParamAngleY: 30 },
  });
  assert.deepEqual(performanceWarnings(held, 1.0), []);
});

test('performanceWarnings: staggered peaks are not simultaneous', () => {
  const staggered = parseShape({
    ms: 4000,
    tracks: {
      ParamAngleX: [[0, 0], [0.08, 0.6], [0.2, 0], [1, 0]],
      ParamAngleY: [[0, 0], [0.28, 0], [0.34, 0.6], [0.46, 0], [1, 0]],
      ParamAngleZ: [[0, 0], [0.55, 0], [0.6, 0.6], [0.72, 0], [1, 0]],
      ParamBodyAngleX: [[0, 0], [0.8, 0], [0.85, 0.6], [0.95, 0], [1, 0]],
    },
    amp: { ParamAngleX: 30, ParamAngleY: 30, ParamAngleZ: 30, ParamBodyAngleX: 10 },
  });
  assert.deepEqual(performanceWarnings(staggered, 1.0), []);
});

test('performanceWarnings: fast return after a plateau is caught', () => {
  const plateau = parseShape({
    ms: 2000,
    tracks: { ParamBodyAngleY: [[0.0, 0.0], [0.3, -0.6], [0.5, -0.6], [0.6, 0.0], [1.0, 0.0]] },
    amp: { ParamBodyAngleY: 10 },
  });
  assert.ok(performanceWarnings(plateau, 1.0).includes('return faster than rise'));
});

test('performanceWarnings: at most two warnings', () => {
  const shape = parseShape({
    ms: 1400,
    tracks: {
      ParamAngleX: [[0, 0], [0.3, 0.6], [1, 0]],
      ParamAngleY: [[0, 0], [0.3, 0.6], [1, 0]],
      ParamAngleZ: [[0, 0], [0.3, 0.6], [1, 0]],
      ParamBodyAngleX: [[0, 0], [0.3, 0.6], [1, 0]],
      ParamEyeBallX: [[0, 0], [1, 0]],
    },
    amp: { ParamAngleX: 30, ParamAngleY: 30, ParamAngleZ: 30, ParamBodyAngleX: 10, ParamEyeBallX: 1 },
  });
  assert.ok(performanceWarnings(shape, 1.0).length <= 2);
});

test('shapeToJson round-trips', () => {
  const shape = glance();
  const again = parseShape(shapeToJson(shape));
  assert.ok(again);
  assert.equal(again.ms, shape.ms);
  assert.deepEqual(Object.keys(again.tracks), Object.keys(shape.tracks));
  assert.deepEqual(again.amp, shape.amp);
  assert.deepEqual(again.tracks.ParamAngleX.map((k) => [k.t, k.v]), shape.tracks.ParamAngleX.map((k) => [k.t, k.v]));
});

test('direction.md: every example parses, worked example is clean and obeys its own rules', () => {
  const text = readAsset('direction.md');
  const blocks = [...text.matchAll(/```\n(\{"ms".*?)\n```/gs)].map((m) => JSON.parse(m[1]));
  assert.ok(blocks.length >= 2);
  const shapes = blocks.map(parseShape);
  for (const shape of shapes) assert.ok(shape, 'example must parse');

  const worked = shapes.filter((s) => Object.keys(s.tracks).length > 1);
  assert.equal(worked.length, 1);
  const shape = worked[0];
  assert.deepEqual(performanceWarnings(shape, 1.0), []);

  const peakT = (keys) => {
    let best = keys[0];
    for (const key of keys) if (Math.abs(key.v) > Math.abs(best.v)) best = key;
    return best.t;
  };
  const deltaMs = Math.round((peakT(shape.tracks.ParamAngleX) - peakT(shape.tracks.ParamEyeBallX)) * shape.ms);
  assert.ok(deltaMs >= 120 && deltaMs <= 180, `eye lead ${deltaMs}ms`);

  for (const [name, keys] of Object.entries(shape.tracks)) {
    let peakIndex = 0;
    let peak = 0;
    for (let i = 0; i < keys.length; i++) {
      if (Math.abs(keys[i].v) > peak) {
        peak = Math.abs(keys[i].v);
        peakIndex = i;
      }
    }
    let peakEnd = peakIndex;
    while (peakEnd + 1 < keys.length && Math.abs(keys[peakEnd + 1].v) >= peak * 0.98) peakEnd++;
    let riseStart = 0;
    for (let i = peakIndex - 1; i >= 0; i--) {
      if (Math.abs(keys[i].v) <= neutralEpsilon) {
        riseStart = i;
        break;
      }
    }
    let fallEnd = keys.length - 1;
    for (let i = peakEnd + 1; i < keys.length; i++) {
      if (Math.abs(keys[i].v) <= neutralEpsilon) {
        fallEnd = i;
        break;
      }
    }
    const rise = keys[peakIndex].t - keys[riseStart].t;
    const fall = keys[fallEnd].t - keys[peakEnd].t;
    const ratio = fall / rise;
    assert.ok(ratio >= 1.45 && ratio <= 2.0, `${name} ratio ${ratio}`);
    assert.ok(ratio >= minRiseReturnRatio);
  }
});

test('seeds.json: all twelve seeds parse', () => {
  const raw = JSON.parse(readAsset('seeds.json'));
  assert.equal(raw.seeds.length, 12);
  for (const seed of raw.seeds) {
    assert.ok(parseShape(seed.shape), seed.semantic);
  }
});
