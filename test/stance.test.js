import test from 'node:test';
import assert from 'node:assert/strict';

import {
  StanceStage,
  composeStance,
  describeCatalog,
  describeParams,
  expressionCatalog,
  expressionToStance,
  mirrorId,
  paramCatalog,
  parseStance,
  readParameterNames,
} from '../dist/stance.js';
import { createCubismStanceSink } from '../dist/stage.js';

function recordingSink() {
  const calls = [];
  return {
    calls,
    add: (p, v) => calls.push(['add', p, v]),
    multiply: (p, v, w) => calls.push(['multiply', p, v, w]),
    set: (p, v, w) => calls.push(['set', p, v, w]),
  };
}

// ── parseStance ──────────────────────────────────────────────────────────

test('parseStance: bare numbers mean add, defaults for in/out', () => {
  const s = parseStance({ params: { ParamCheek: 0.6, ParamFaceInkOn: 1 } });
  assert.equal(s.in, 250);
  assert.equal(s.out, 300);
  assert.equal(s.name, null);
  assert.deepEqual(s.params.ParamCheek, { v: 0.6 });
  assert.equal(s.params.ParamFaceInkOn.v, 1);
});

test('parseStance: explicit blend and transitions survive', () => {
  const s = parseStance({
    name: 'face_ink',
    in: 120,
    out: 400,
    params: { PARAM_EXP3: { v: 1, blend: 'add' }, Shade: { v: 0.5, blend: 'multiply' } },
  });
  assert.equal(s.name, 'face_ink');
  assert.equal(s.in, 120);
  assert.equal(s.out, 400);
  assert.deepEqual(s.params.Shade, { v: 0.5, blend: 'multiply' });
});

test('parseStance: one bad parameter does not lose the good ones', () => {
  const s = parseStance({
    params: { Good: 1, TooBig: 5, NotNumber: 'x', BadBlend: { v: 1, blend: 'screen' } },
  });
  assert.deepEqual(Object.keys(s.params), ['Good']);
});

test('parseStance: nothing usable, or a broken transition, means null', () => {
  assert.equal(parseStance({ params: { TooBig: 9 } }), null);
  assert.equal(parseStance({ params: {} }), null);
  assert.equal(parseStance(null), null);
  assert.equal(parseStance({ in: -1, params: { A: 1 } }), null);
  assert.equal(parseStance({ in: 99999, params: { A: 1 } }), null);
});

test('parseStance: accepts the params object directly', () => {
  const s = parseStance({ ParamCheek: 1 });
  assert.equal(s.params.ParamCheek.v, 1);
});

test('parseStance: transition survives and an invalid one rejects the stance', () => {
  const s = parseStance({ transition: 180, params: { ParamCheek: 1 } });
  assert.equal(s.transition, 180);
  assert.equal(parseStance({ transition: -1, params: { ParamCheek: 1 } }), null);
  assert.equal(parseStance({ transition: 99999, params: { ParamCheek: 1 } }), null);
});

// ── StanceStage ──────────────────────────────────────────────────────────

test('StanceStage: fades in, holds, and stops when cleared', () => {
  const sink = recordingSink();
  const stage = new StanceStage({ apply: sink });
  stage.set(parseStance({ in: 100, out: 100, params: { ParamCheek: 1 } }), 0);
  assert.equal(stage.current, null);

  stage.update(50);
  const mid = sink.calls.at(-1)[2];
  assert.ok(mid > 0 && mid < 1, `half way in, got ${mid}`);

  sink.calls.length = 0;
  stage.update(200);
  assert.deepEqual(sink.calls, [['add', 'ParamCheek', 1]]);

  sink.calls.length = 0;
  stage.clear(200);
  stage.update(250);
  const out = sink.calls.at(-1)[2];
  assert.ok(out > 0 && out < 1, `half way out, got ${out}`);

  sink.calls.length = 0;
  stage.update(300);
  assert.deepEqual(sink.calls, [], 'fully faded out, nothing applied');
});

test('parseStance: per-parameter weight survives and out-of-range weight is rejected', () => {
  const s = parseStance({
    params: {
      Good: { v: 1, blend: 'overwrite', weight: 0.4 },
      Bad: { v: 1, blend: 'overwrite', weight: 2 },
    },
  });
  assert.deepEqual(s.params, { Good: { v: 1, blend: 'overwrite', weight: 0.4 } });
});

test('StanceStage: replacing cross-fades instead of dropping to zero first', () => {
  const sink = recordingSink();
  const stage = new StanceStage({ apply: sink });
  stage.set(parseStance({ in: 100, out: 100, params: { A: 1 }, name: 'a' }), 0);
  stage.update(200);
  assert.deepEqual(sink.calls, [['add', 'A', 1]]);

  sink.calls.length = 0;
  stage.set(parseStance({ in: 100, out: 100, params: { B: 1 }, name: 'b' }), 200);
  assert.equal(stage.current, 'b');
  assert.equal(stage.transitioning, true);
  // halfway through both transitions: the old one is leaving, the new one entering
  stage.update(250);
  const halfway = sink.calls.map((c) => [c[1], c[2]]).sort();
  assert.deepEqual(halfway, [
    ['A', 0.5],
    ['B', 0.5],
  ]);

  sink.calls.length = 0;
  stage.update(320);
  assert.deepEqual(sink.calls, [['add', 'B', 1]], 'old one is gone');
  assert.equal(stage.transitioning, false);
});

test('StanceStage: stance.transition overrides in for the A to B cross-fade', () => {
  const sink = recordingSink();
  const stage = new StanceStage({ apply: sink });
  stage.set(parseStance({ in: 0, out: 500, params: { A: 1 } }), 0);
  stage.update(1);
  assert.deepEqual(sink.calls, [['add', 'A', 1]]);

  sink.calls.length = 0;
  stage.set(parseStance({ in: 1000, transition: 100, params: { B: 1 } }), 1000);
  stage.update(1050);
  assert.deepEqual(sink.calls, [
    ['add', 'A', 0.5],
    ['add', 'B', 0.5],
  ]);

  sink.calls.length = 0;
  stage.update(1100);
  assert.deepEqual(sink.calls, [['add', 'B', 1]], 'transition 100ms wins over in 1000ms');
  assert.equal(stage.transitioning, false);
});

test('StanceStage: reset drops everything immediately', () => {
  const sink = recordingSink();
  const stage = new StanceStage({ apply: sink });
  stage.set(parseStance({ in: 0, params: { A: 1 } }), 0);
  stage.reset();
  sink.calls.length = 0;
  stage.update(100);
  assert.deepEqual(sink.calls, []);
  assert.equal(stage.current, null);
});

test('StanceStage: a shared additive parameter is interpolated once, even when in and out differ', () => {
  const sink = recordingSink();
  const stage = new StanceStage({ apply: sink });
  stage.set(parseStance({ in: 0, out: 300, params: { ParamCheek: 1 } }), 0);
  stage.update(1);
  assert.deepEqual(sink.calls, [['add', 'ParamCheek', 1]]);

  sink.calls.length = 0;
  stage.set(parseStance({ in: 100, out: 0, params: { ParamCheek: 0.2 }, name: 'b' }), 1000);
  stage.update(1050);
  assert.deepEqual(sink.calls, [['add', 'ParamCheek', 0.6]], 'one interpolated write, not old + new weights');

  sink.calls.length = 0;
  stage.update(1100);
  assert.deepEqual(sink.calls, [['add', 'ParamCheek', 0.2]]);
  assert.equal(stage.transitioning, false);
});

test('StanceStage: a shared overwrite parameter is interpolated once and never leaks the base', () => {
  const sink = recordingSink();
  const stage = new StanceStage({ apply: sink });
  stage.set(parseStance({ in: 0, out: 500, params: { Over: { v: 0, blend: 'overwrite' } } }), 0);
  stage.update(1);
  assert.deepEqual(sink.calls, [['set', 'Over', 0, 1]]);

  sink.calls.length = 0;
  stage.set(parseStance({ in: 100, out: 500, params: { Over: { v: 1, blend: 'overwrite' } } }), 1000);
  stage.update(1050);
  assert.deepEqual(sink.calls, [['set', 'Over', 0.5, 1]], 'half way, one set with the interpolated target');

  sink.calls.length = 0;
  stage.update(1100);
  assert.deepEqual(sink.calls, [['set', 'Over', 1, 1]]);
});

test('StanceStage: a shared multiply parameter interpolates its factor once', () => {
  const sink = recordingSink();
  const stage = new StanceStage({ apply: sink });
  stage.set(parseStance({ in: 0, params: { Shade: { v: 0.5, blend: 'multiply' } } }), 0);
  stage.update(1);
  assert.deepEqual(sink.calls, [['multiply', 'Shade', 0.5, 1]]);

  sink.calls.length = 0;
  stage.set(parseStance({ in: 100, params: { Shade: { v: 2, blend: 'multiply' } } }), 1000);
  stage.update(1050);
  assert.deepEqual(sink.calls, [['multiply', 'Shade', 1.25, 1]]);
});

test('StanceStage: a blend change falls back to two weighted writes', () => {
  const sink = recordingSink();
  const stage = new StanceStage({ apply: sink });
  stage.set(parseStance({ in: 0, out: 300, params: { ParamCheek: 1 } }), 0);
  stage.update(1);

  sink.calls.length = 0;
  stage.set(
    parseStance({ in: 100, params: { ParamCheek: { v: 0, blend: 'overwrite' } } }),
    1000,
  );
  stage.update(1050);
  assert.deepEqual(sink.calls, [
    ['add', 'ParamCheek', 0.5],
    ['set', 'ParamCheek', 0, 0.5],
  ]);
});

test('StanceStage: add / multiply / overwrite reach the matching sink method', () => {
  const sink = recordingSink();
  const stage = new StanceStage({ apply: sink });
  stage.set(
    parseStance({
      in: 0,
      params: {
        Add: { v: 0.5, blend: 'add' },
        Mul: { v: 0.5, blend: 'multiply' },
        Over: { v: 0.9, blend: 'overwrite' },
      },
    }),
    0,
  );
  stage.update(10);
  const byName = Object.fromEntries(sink.calls.map((c) => [c[1], c]));
  assert.deepEqual(byName.Add, ['add', 'Add', 0.5]);
  assert.deepEqual(byName.Mul, ['multiply', 'Mul', 0.5, 1]);
  assert.deepEqual(byName.Over, ['set', 'Over', 0.9, 1]);
});

test('StanceStage: a sink without multiply/set reports the fallback instead of guessing', () => {
  const seen = [];
  const stage = new StanceStage({
    apply: { add: () => {} },
    onFallback: (param, blend) => seen.push([param, blend]),
  });
  stage.set(parseStance({ in: 0, params: { Mul: { v: 0.5, blend: 'multiply' }, Over: { v: 1, blend: 'overwrite' } } }), 0);
  stage.update(10);
  assert.deepEqual(seen, [
    ['Mul', 'multiply'],
    ['Over', 'overwrite'],
  ]);
});

// ── expressionCatalog ────────────────────────────────────────────────────

// Real shape: a face-ink expression is one parameter pushed to 1.
const FACE_INK = { Type: 'Live2D Expression', Parameters: [{ Id: 'PARAM_EXP3', Value: 1.0, Blend: 'Add' }] };
const BLUSH = {
  Type: 'Live2D Expression',
  Parameters: [
    { Id: 'ParamCheek', Value: 1.0, Blend: 'Add' },
    { Id: 'ParamEyeLSmile', Value: 0.6, Blend: 'Add' },
  ],
};
const MODEL3 = {
  FileReferences: {
    Expressions: [
      { Name: 'face_ink', File: 'export/face-ink.exp3.json' },
      { Name: 'blush', File: 'export/blush.exp3.json' },
    ],
  },
};
const CDI3 = {
  Parameters: [
    { Id: 'PARAM_EXP3', Name: '3 face ink', GroupId: 'ParamGroup4' },
    { Id: 'ParamCheek', Name: 'Blush', GroupId: 'ParamGroupFace' },
  ],
};

test('readParameterNames: id → human name and group', () => {
  const names = readParameterNames(CDI3);
  assert.equal(names.ParamCheek.name, 'Blush');
  assert.equal(names.ParamCheek.group, 'ParamGroupFace');
  assert.equal(names.PARAM_EXP3.name, '3 face ink');
  assert.deepEqual(readParameterNames(null), {});
});

test('expressionCatalog: reads declared expressions and resolves labels', () => {
  const catalog = expressionCatalog({
    model3: MODEL3,
    cdi3: CDI3,
    files: { 'export/face-ink.exp3.json': FACE_INK, 'export/blush.exp3.json': BLUSH },
  });
  assert.equal(catalog.length, 2);
  assert.equal(catalog[0].id, 'face_ink');
  assert.equal(catalog[0].labels.PARAM_EXP3, '3 face ink');
  assert.equal(catalog[1].params.length, 2);
  assert.equal(catalog[1].labels.ParamCheek, 'Blush');
});

test('expressionCatalog: falls back to file names when model3 has no Expressions', () => {
  const catalog = expressionCatalog({ files: { 'a.exp3.json': FACE_INK } });
  assert.equal(catalog.length, 1);
  assert.equal(catalog[0].id, 'a.exp3.json');
});

test('expressionCatalog: skips expressions whose file is missing or empty', () => {
  const catalog = expressionCatalog({
    model3: MODEL3,
    cdi3: CDI3,
    files: { 'export/blush.exp3.json': BLUSH },
  });
  assert.deepEqual(catalog.map((e) => e.id), ['blush']);
});

test('describeCatalog: one line per expression, with names', () => {
  const catalog = expressionCatalog({ model3: MODEL3, cdi3: CDI3, files: { 'export/face-ink.exp3.json': FACE_INK } });
  assert.equal(describeCatalog(catalog), 'face_ink: PARAM_EXP3 (3 face ink) add 1');
});

test('expressionCatalog: editor filler (add 0, multiply 1) is dropped, real edits stay', () => {
  // Cubism writes every parameter of the model into an expression file, mostly at 0.
  const padded = {
    Parameters: [
      { Id: 'ParamCheek', Value: 1, Blend: 'Add' },
      { Id: 'ParamEyeLOpen', Value: 1, Blend: 'Multiply' }, // no-op
      { Id: 'ParamEyeROpen', Value: 0, Blend: 'Multiply' }, // real: closes the eye
      { Id: 'ParamAngleX', Value: 0, Blend: 'Add' }, // no-op
      { Id: 'ParamMouthForm', Value: 0, Blend: 'Overwrite' }, // real: absolute 0
    ],
  };
  const [entry] = expressionCatalog({ files: { 'padded.exp3.json': padded } });
  assert.deepEqual(
    entry.params.map((p) => [p.id, p.v, p.blend]),
    [
      ['ParamCheek', 1, 'add'],
      ['ParamEyeROpen', 0, 'multiply'],
      ['ParamMouthForm', 0, 'overwrite'],
    ],
  );
});

test('expressionCatalog: an expression that only lists filler is skipped entirely', () => {
  const empty = {
    Parameters: [
      { Id: 'ParamCheek', Value: 0, Blend: 'Add' },
      { Id: 'ParamEyeLOpen', Value: 1, Blend: 'Multiply' },
    ],
  };
  assert.deepEqual(expressionCatalog({ files: { 'empty.exp3.json': empty } }), []);
});

test('expressionToStance: intensity scales add, scales multiply and weights overwrite', () => {
  const catalog = expressionCatalog({
    model3: MODEL3,
    cdi3: CDI3,
    files: {
      'export/face-ink.exp3.json': FACE_INK,
      'export/blush.exp3.json': {
        Parameters: [
          { Id: 'ParamCheek', Value: 1, Blend: 'Add' },
          { Id: 'Shade', Value: 0.5, Blend: 'Multiply' },
          { Id: 'Solid', Value: 1, Blend: 'Overwrite' },
        ],
      },
    },
  });
  const ink = expressionToStance(catalog[0], 0.5);
  assert.equal(ink.params.PARAM_EXP3.v, 1, 'a named expression switch stays fully on');
  assert.equal(ink.name, 'face_ink');

  const mixed = expressionToStance(catalog[1], 0.5);
  assert.equal(mixed.params.ParamCheek.v, 0.5, 'add offset is scaled');
  assert.equal(mixed.params.Shade.blend, 'multiply');
  assert.equal(mixed.params.Shade.v, 0.75, '1 + (0.5-1)*0.5');
  assert.deepEqual(mixed.params.Solid, { v: 1, blend: 'overwrite', weight: 0.5 });
});

test('expressionToStance: a switch stays 0/1; intensity never produces a half-open switch', () => {
  const [entry] = expressionCatalog({
    cdi3: {
      Parameters: [
        { Id: 'ParamEyeEffect', Name: 'Eye Effect_Toggle' },
        { Id: 'ParamFaceInkOn', Name: 'Face Ink_Display' },
        { Id: 'PARAM_EXP3', Name: '3 face ink' },
        { Id: 'ParamCheek', Name: 'Blush' },
      ],
    },
    files: {
      'switches.exp3.json': {
        Parameters: [
          { Id: 'ParamEyeEffect', Value: 1, Blend: 'Add' },
          { Id: 'ParamFaceInkOn', Value: 1, Blend: 'Overwrite' },
          { Id: 'PARAM_EXP3', Value: 1, Blend: 'Add' },
          { Id: 'ParamCheek', Value: 1, Blend: 'Add' },
        ],
      },
    },
  });

  const partial = expressionToStance(entry, 0.6);
  assert.deepEqual(partial.params.ParamEyeEffect, { v: 1 });
  assert.deepEqual(partial.params.ParamFaceInkOn, { v: 1, blend: 'overwrite' });
  assert.deepEqual(partial.params.PARAM_EXP3, { v: 1 });
  assert.ok(Math.abs(partial.params.ParamCheek.v - 0.6) < 1e-9);

  const zero = expressionToStance(entry, 0);
  assert.deepEqual(zero.params.ParamEyeEffect, { v: 0 });
  assert.deepEqual(zero.params.ParamFaceInkOn, { v: 1, blend: 'overwrite', weight: 0 });
  assert.deepEqual(zero.params.PARAM_EXP3, { v: 0 });
  assert.equal(zero.params.ParamCheek.v, 0);
});

test('expressionToStance: overwrite intensity reaches the sink as set weight', () => {
  const [entry] = expressionCatalog({
    files: { 'solid.exp3.json': { Parameters: [{ Id: 'Solid', Value: 1, Blend: 'Overwrite' }] } },
  });
  const stance = expressionToStance(entry, 0.5);
  stance.in = 0;
  const sink = recordingSink();
  const stage = new StanceStage({ apply: sink });
  stage.set(stance, 0);
  stage.update(1);
  assert.deepEqual(sink.calls, [['set', 'Solid', 1, 0.5]]);
});

// ── createCubismStanceSink ───────────────────────────────────────────────

test('createCubismStanceSink: wires add / multiply / set to the model', () => {
  const calls = [];
  const model = {
    addParameterValueById: (id, v) => calls.push(['add', id, v]),
    multiplyParameterValueById: (id, v, w) => calls.push(['multiply', id, v, w]),
    setParameterValueById: (id, v, w) => calls.push(['set', id, v, w]),
  };
  const sink = createCubismStanceSink(model);
  sink.add('ParamCheek', 1);
  sink.multiply('Shade', 0.5, 0.7);
  sink.set('Solid', 1, 0.4);
  assert.deepEqual(calls, [
    ['add', 'ParamCheek', 1],
    ['multiply', 'Shade', 0.5, 0.7],
    ['set', 'Solid', 1, 0.4],
  ]);
});

test('createCubismStanceSink: a model with only add exposes only add', () => {
  const sink = createCubismStanceSink({ addParameterValueById: () => {} });
  assert.equal(typeof sink.add, 'function');
  assert.equal(sink.multiply, undefined);
  assert.equal(sink.set, undefined);
});

// ── composeStance：基座 + 调制 ────────────────────────────────────────────

const PARAM_CDI3 = {
  Parameters: [
    { Id: 'ParamAngleX', Name: 'Angle_X', GroupId: 'ParamGroupFace' },
    { Id: 'ParamCheek', Name: 'Blush', GroupId: 'ParamGroupFace' },
    { Id: 'ParamFaceInkOn', Name: 'Face Ink_Display', GroupId: 'ParamGroupFace' },
    { Id: 'ParamEyeLOpen', Name: 'Eye L_Open', GroupId: 'ParamGroupEyes' },
    { Id: 'ParamEyeROpen', Name: 'Eye R_Open', GroupId: 'ParamGroupEyes' },
    { Id: 'ParamEyeLSmile', Name: 'Eye L_Smile', GroupId: 'ParamGroupEyes' },
    { Id: 'ParamEyeRSmile', Name: 'Eye R_Smile', GroupId: 'ParamGroupEyes' },
    { Id: 'ParamBrowLY', Name: 'Eyebrow L_Y', GroupId: 'ParamGroupBrows' },
    { Id: 'ParamBrowRY', Name: 'Eyebrow R_Y', GroupId: 'ParamGroupBrows' },
  ],
  ParameterGroups: [
    { Id: 'ParamGroupFace', Name: 'Face' },
    { Id: 'ParamGroupEyes', Name: 'Eyes' },
    { Id: 'ParamGroupBrows', Name: 'Eyebrows' },
  ],
};

test('paramCatalog: groups carry their display name and members', () => {
  const cat = paramCatalog(PARAM_CDI3);
  assert.equal(cat.parameters.length, 9);
  assert.deepEqual(cat.groups.map((g) => g.name), ['Face', 'Eyes', 'Eyebrows']);
  assert.equal(cat.byId.get('ParamCheek').name, 'Blush');
  assert.equal(cat.byId.get('ParamFaceInkOn').group, 'Face');
  assert.deepEqual(paramCatalog(null).parameters, []);
});

test('describeParams: one line per group, human names in brackets', () => {
  const cat = paramCatalog(PARAM_CDI3);
  const text = describeParams(cat);
  assert.match(text, /^Face: ParamAngleX \(Angle_X\), ParamCheek \(Blush\), ParamFaceInkOn \(Face Ink_Display\)$/m);
  assert.match(text, /^Eyes: ParamEyeLOpen \(Eye L_Open\)/m);
  const only = describeParams(cat, { groups: ['eyes'] });
  assert.equal(only.startsWith('Eyes:'), true);
  assert.equal(only.includes('Face:'), false);
});

test('mirrorId: swaps a side letter, leaves words alone', () => {
  assert.equal(mirrorId('ParamEyeLOpen'), 'ParamEyeROpen');
  assert.equal(mirrorId('ParamBrowRY'), 'ParamBrowLY');
  assert.equal(mirrorId('Param_arm_L1'), 'Param_arm_R1');
  assert.equal(mirrorId('ParamLeftShoulderUp'), null);
  assert.equal(mirrorId('ParamCheek'), null);
});

function composeContext() {
  const catalog = expressionCatalog({
    model3: { FileReferences: { Expressions: [{ Name: 'blush', File: 'b.exp3.json' }] } },
    cdi3: PARAM_CDI3,
    files: { 'b.exp3.json': { Parameters: [{ Id: 'ParamCheek', Value: 1, Blend: 'Add' }] } },
  });
  return { expressions: catalog, params: paramCatalog(PARAM_CDI3) };
}

test('composeStance: tweak overwrites the base, and mirror fills the other side', () => {
  const result = composeStance(
    { base: 'blush', tweak: { ParamEyeLSmile: 0.6 } },
    composeContext(),
  );
  assert.deepEqual(result.stance.params, {
    ParamCheek: { v: 1 },
    ParamEyeLSmile: { v: 0.6 },
    ParamEyeRSmile: { v: 0.6 },
  });
  assert.equal(result.stance.name, 'blush');
  assert.deepEqual(result.notes, ['ParamEyeLSmile mirrored to ParamEyeRSmile']);
});

test('composeStance: a tweak on the base parameter replaces it, not adds to it', () => {
  const result = composeStance(
    { base: 'blush', tweak: { ParamCheek: 0.4 } },
    composeContext(),
  );
  assert.deepEqual(result.stance.params.ParamCheek, { v: 0.4 });
});

test('composeStance: unknown parameters and unknown bases are reported, not guessed', () => {
  const result = composeStance(
    { base: 'nope', tweak: { ParamNotOnThisModel: 1, ParamCheek: 0.5 } },
    composeContext(),
  );
  assert.deepEqual(result.stance.params, { ParamCheek: { v: 0.5 } });
  assert.deepEqual(result.notes, ['unknown base "nope"', 'unknown parameter ParamNotOnThisModel']);
});

test('composeStance: a switch parameter is rounded to 0 or 1', () => {
  const result = composeStance({ tweak: { ParamFaceInkOn: 0.7 } }, composeContext());
  assert.deepEqual(result.stance.params.ParamFaceInkOn, { v: 1 });
  assert.deepEqual(result.notes, ['ParamFaceInkOn is a switch, 0.7 -> 1']);
});

test('composeStance: mirror can be turned off, and works without a parameter catalog', () => {
  const off = composeStance(
    { tweak: { ParamEyeLSmile: 1 } },
    { ...composeContext(), mirror: false },
  );
  assert.deepEqual(Object.keys(off.stance.params), ['ParamEyeLSmile']);

  const noCatalog = composeStance({ tweak: { Anything: 1 } }, { expressions: [] });
  assert.deepEqual(noCatalog.stance.params, { Anything: { v: 1 } });
});

test('composeStance: nothing usable means null', () => {
  const result = composeStance({ tweak: {} }, composeContext());
  assert.equal(result.stance, null);
});

test('composeStance: mirroring overwrites the base side, so a tweak never leaves the face crooked', () => {
  const catalog = expressionCatalog({
    model3: { FileReferences: { Expressions: [{ Name: 'sad', File: 's.exp3.json' }] } },
    cdi3: PARAM_CDI3,
    files: {
      's.exp3.json': {
        Parameters: [
          { Id: 'ParamBrowLY', Value: -1, Blend: 'Add' },
          { Id: 'ParamBrowRY', Value: -1, Blend: 'Add' },
        ],
      },
    },
  });
  const params = paramCatalog(PARAM_CDI3);
  const result = composeStance({ base: 'sad', tweak: { ParamBrowLY: -0.4 } }, { expressions: catalog, params });
  assert.equal(result.stance.params.ParamBrowLY.v, -0.4);
  assert.equal(result.stance.params.ParamBrowRY.v, -0.4, 'base value replaced, not kept');
  assert.deepEqual(result.notes, ['ParamBrowLY mirrored to ParamBrowRY']);
});

test('composeStance: setting both sides explicitly wins over mirroring', () => {
  const result = composeStance(
    { tweak: { ParamEyeLSmile: 1, ParamEyeRSmile: 0.2 } },
    composeContext(),
  );
  assert.equal(result.stance.params.ParamEyeLSmile.v, 1);
  assert.equal(result.stance.params.ParamEyeRSmile.v, 0.2);
  assert.deepEqual(result.notes, []);
});
