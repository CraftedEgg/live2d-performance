import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applyFaceSpec,
  describeExpressionMenu,
  describeTweakMenu,
  faceMoods,
  parseFaceSpec,
  resolveFaceSpec,
  tweakParamCatalog,
} from '../dist/face.js';
import {
  describeParams,
  expressionCatalog,
  paramCatalog,
} from '../dist/stance.js';

const CDI3 = {
  Parameters: [
    { Id: 'ParamAngleX', Name: 'Angle_X', GroupId: 'ParamGroupFace' },
    { Id: 'ParamBodyAngleX', Name: 'Body Angle_X', GroupId: 'ParamGroupFace' },
    { Id: 'ParamBreath', Name: 'Breath', GroupId: 'ParamGroupFace' },
    { Id: 'ParamNeckX', Name: 'Neck_X', GroupId: 'ParamGroupFace' },
    { Id: 'ParamCheek', Name: 'Blush', GroupId: 'ParamGroupFace' },
    { Id: 'ParamFaceInkOn', Name: 'Face Ink_Display', GroupId: 'ParamGroupFace' },
    { Id: 'ParamEyeLOpen', Name: 'Eye L_Open', GroupId: 'ParamGroupEyes' },
    { Id: 'ParamEyeROpen', Name: 'Eye R_Open', GroupId: 'ParamGroupEyes' },
    { Id: 'ParamEyeBallX', Name: 'Eye L_Ball X', GroupId: 'ParamGroupEyeballs' },
    { Id: 'ParamEyeLSmile', Name: 'Eye L_Smile', GroupId: 'ParamGroupEyes' },
    { Id: 'ParamEyeRSmile', Name: 'Eye R_Smile', GroupId: 'ParamGroupEyes' },
    { Id: 'ParamEyeEffect', Name: 'Eyes_Effect', GroupId: 'ParamGroupEyes' },
    { Id: 'ParamBrowLY', Name: 'Eyebrow L_Y', GroupId: 'ParamGroupBrows' },
    { Id: 'ParamBrowRY', Name: 'Eyebrow R_Y', GroupId: 'ParamGroupBrows' },
    { Id: 'ParamBrowLAngle', Name: 'Eyebrow L_Angle', GroupId: 'ParamGroupBrows' },
    { Id: 'ParamBrowRAngle', Name: 'Eyebrow R_Angle', GroupId: 'ParamGroupBrows' },
    { Id: 'ParamMouthOpenY', Name: 'Mouth Open', GroupId: 'ParamGroupMouth' },
    { Id: 'ParamMouthForm', Name: 'Mouth Form', GroupId: 'ParamGroupMouth' },
  ],
  ParameterGroups: [
    { Id: 'ParamGroupFace', Name: 'Face' },
    { Id: 'ParamGroupEyes', Name: 'Eyes' },
    { Id: 'ParamGroupEyeballs', Name: 'Eyeballs' },
    { Id: 'ParamGroupBrows', Name: 'Brows' },
    { Id: 'ParamGroupMouth', Name: 'Mouth' },
  ],
};

function makeContext() {
  const catalog = expressionCatalog({
    model3: {
      FileReferences: {
        Expressions: [
          { Name: 'smile', File: 'smile.exp3.json' },
          { Name: 'blush', File: 'blush.exp3.json' },
        ],
      },
    },
    cdi3: CDI3,
    files: {
      'smile.exp3.json': { Parameters: [{ Id: 'ParamCheek', Value: 1, Blend: 'Add' }] },
      'blush.exp3.json': {
        Parameters: [
          { Id: 'ParamCheek', Value: 1, Blend: 'Add' },
          { Id: 'ParamEyeLSmile', Value: 0.4, Blend: 'Add' },
        ],
      },
    },
  });
  return { expressions: catalog, params: paramCatalog(CDI3) };
}

// ── parseFaceSpec ────────────────────────────────────────────────────────

test('parseFaceSpec: canonicalizes fields, clamps intensity, keeps timings', () => {
  assert.deepEqual(
    parseFaceSpec({
      base: ' smile ',
      tweak: { ParamEyeLSmile: 0.6 },
      intensity: 1.4,
      in: 100,
      out: 200,
      transition: 50,
      name: ' joy ',
    }),
    {
      base: 'smile',
      tweak: { ParamEyeLSmile: 0.6 },
      intensity: 1,
      name: 'joy',
      in: 100,
      out: 200,
      transition: 50,
    },
  );
  assert.equal(parseFaceSpec({ intensity: -2, tweak: { ParamCheek: 1 } }).intensity, 0);
});

test('parseFaceSpec: neutral base is canonical null, and an empty object is not a spec', () => {
  assert.deepEqual(parseFaceSpec({ base: 'neutral' }), {
    base: null,
    tweak: {},
    intensity: 1,
    name: null,
  });
  assert.deepEqual(parseFaceSpec({ base: null, tweak: null }), {
    base: null,
    tweak: {},
    intensity: 1,
    name: null,
  });
  assert.equal(parseFaceSpec({}), null);
  assert.equal(parseFaceSpec('smile'), null);
});

test('parseFaceSpec: rejects wrong types and out-of-range timings', () => {
  assert.equal(parseFaceSpec(null), null);
  assert.equal(parseFaceSpec([]), null);
  assert.equal(parseFaceSpec({ base: 5 }), null);
  assert.equal(parseFaceSpec({ tweak: [] }), null);
  assert.equal(parseFaceSpec({ intensity: 'x' }), null);
  assert.equal(parseFaceSpec({ in: -1 }), null);
  assert.equal(parseFaceSpec({ transition: 6000 }), null);
  assert.equal(parseFaceSpec({ name: 5 }), null);
});

// ── resolveFaceSpec ──────────────────────────────────────────────────────

test('resolveFaceSpec: base + intensity + tweak + mirror flows through composeStance', () => {
  const result = resolveFaceSpec(
    { base: 'smile', tweak: { ParamEyeLSmile: 0.6 }, intensity: 0.8 },
    makeContext(),
  );
  assert.equal(result.ok, true);
  assert.equal(result.neutral, false);
  assert.equal(result.stance.name, 'smile');
  assert.ok(Math.abs(result.stance.params.ParamCheek.v - 0.8) < 1e-9);
  assert.deepEqual(result.stance.params.ParamEyeLSmile, { v: 0.6 });
  assert.deepEqual(result.stance.params.ParamEyeRSmile, { v: 0.6 });
  assert.deepEqual(result.notes, ['ParamEyeLSmile mirrored to ParamEyeRSmile']);
});

test('resolveFaceSpec: neutral forms clear, and a string expression id can be a base', () => {
  const context = makeContext();
  for (const input of ['neutral', ' NEUTRAL ', { base: 'neutral' }, { base: null, tweak: {} }]) {
    const result = resolveFaceSpec(input, context);
    assert.deepEqual(result, { ok: true, neutral: true, stance: null, notes: [] });
  }

  const byId = resolveFaceSpec('blush', context);
  assert.equal(byId.ok, true);
  assert.equal(byId.neutral, false);
  assert.equal(byId.stance.name, 'blush');

  const onlyTweak = resolveFaceSpec({ tweak: { ParamCheek: 0.3 } }, context);
  assert.equal(onlyTweak.stance.params.ParamCheek.v, 0.3);
  assert.equal(onlyTweak.neutral, false);
});

test('resolveFaceSpec: transition and in/out reach the resolved stance', () => {
  const context = makeContext();
  const result = resolveFaceSpec(
    { base: 'smile', in: 100, out: 200, transition: 120 },
    context,
  );
  assert.equal(result.stance.in, 100);
  assert.equal(result.stance.out, 200);
  assert.equal(result.stance.transition, 120);
});

test('resolveFaceSpec: unknown base falls back to tweak-only and is reported', () => {
  const result = resolveFaceSpec(
    { base: 'nope', tweak: { ParamCheek: 0.5 } },
    makeContext(),
  );
  assert.equal(result.ok, true);
  assert.deepEqual(result.stance.params, { ParamCheek: { v: 0.5 } });
  assert.deepEqual(result.notes, ['unknown base "nope"']);
});

test('resolveFaceSpec: unusable tweaks leave no stance but stay a valid input', () => {
  const result = resolveFaceSpec({ tweak: { NotOnModel: 1 } }, makeContext());
  assert.equal(result.ok, true);
  assert.equal(result.neutral, false);
  assert.equal(result.stance, null);
  assert.deepEqual(result.notes, ['unknown parameter NotOnModel']);
});

test('resolveFaceSpec: invalid inputs are rejected with a note', () => {
  assert.deepEqual(resolveFaceSpec({ base: 5 }, makeContext()), {
    ok: false,
    neutral: false,
    stance: null,
    notes: ['invalid face spec'],
  });
  assert.deepEqual(resolveFaceSpec('', makeContext()), {
    ok: false,
    neutral: false,
    stance: null,
    notes: ['empty face spec'],
  });
});

// ── FaceBook + applyFaceSpec ────────────────────────────────────────────

const BOOK = {
  happy: { base: 'smile', tweak: { ParamEyeLSmile: 0.5 } },
  shy: 'blush',
  angry: null,
};

test('resolveFaceSpec: mood strings resolve through the FaceBook, case-insensitively', () => {
  const context = { ...makeContext(), book: BOOK };

  const happy = resolveFaceSpec('HAPPY', context);
  assert.equal(happy.ok, true);
  assert.equal(happy.stance.name, 'smile');
  assert.deepEqual(happy.stance.params.ParamEyeLSmile, { v: 0.5 });
  assert.deepEqual(happy.stance.params.ParamEyeRSmile, { v: 0.5 });

  const shy = resolveFaceSpec('shy', context);
  assert.equal(shy.stance.name, 'blush');

  const angry = resolveFaceSpec('angry', context);
  assert.equal(angry.neutral, true);
  assert.equal(angry.stance, null);

  const byExpressionId = resolveFaceSpec('smile', context);
  assert.equal(byExpressionId.stance.name, 'smile');
});

test('applyFaceSpec: sets, clears, and ignores invalid input through the stage methods', () => {
  const calls = [];
  const stage = {
    set: (stance, nowMs) => calls.push(['set', stance.name, nowMs]),
    clear: (nowMs) => calls.push(['clear', nowMs]),
  };
  const context = { ...makeContext(), book: BOOK };

  applyFaceSpec(stage, 'happy', context, 10);
  applyFaceSpec(stage, 'angry', context, 20);
  applyFaceSpec(stage, { base: 5 }, context, 30);
  assert.deepEqual(calls, [
    ['set', 'smile', 10],
    ['clear', 20],
  ]);
});

// ── Prompt menus ────────────────────────────────────────────────────────

test('describeExpressionMenu: compact lines with optional host tags', () => {
  const context = makeContext();
  assert.equal(
    describeExpressionMenu(context.expressions, { tags: { smile: ['happy', 'calm'] } }),
    'smile [happy, calm]\nblush',
  );
  assert.equal(
    describeExpressionMenu([
      { id: 'face_ink', name: 'Face Ink', params: [], labels: {} },
      { id: 'blush', name: 'blush', params: [], labels: {} },
    ]),
    'face_ink — Face Ink\nblush',
  );
});

test('tweakParamCatalog: keeps face groups and drops channels owned by acting / blink / lip-sync', () => {
  const filtered = tweakParamCatalog(paramCatalog(CDI3));
  assert.deepEqual(
    filtered.groups.map((group) => group.name),
    ['Face', 'Eyes', 'Brows', 'Mouth'],
  );
  assert.deepEqual(
    filtered.parameters.map((parameter) => parameter.id).sort(),
    [
      'ParamBrowLAngle',
      'ParamBrowLY',
      'ParamBrowRAngle',
      'ParamBrowRY',
      'ParamCheek',
      'ParamEyeEffect',
      'ParamEyeLSmile',
      'ParamEyeRSmile',
      'ParamFaceInkOn',
      'ParamMouthForm',
    ].sort(),
  );
  for (const blocked of [
    'ParamAngleX',
    'ParamBodyAngleX',
    'ParamBreath',
    'ParamNeckX',
    'ParamEyeLOpen',
    'ParamEyeROpen',
    'ParamEyeBallX',
    'ParamMouthOpenY',
  ]) {
    assert.equal(filtered.byId.has(blocked), false, `${blocked} must be left to its owner layer`);
  }
});

test('tweakParamCatalog: localized face groups are detected by their core facial parameters', () => {
  const localized = paramCatalog({
    ParameterGroups: [
      { Id: 'G_FACE', Name: '五官组' },
      { Id: 'G_EXP', Name: '按键-表情' },
      { Id: 'G_HAIR', Name: '头发WL' },
    ],
    Parameters: [
      { Id: 'ParamEyeSmile', Name: '悲/喜', GroupId: 'G_FACE' },
      { Id: 'ParamEyeLOpen', Name: '左眼　开关', GroupId: 'G_FACE' },
      { Id: 'ParamMouthForm', Name: '嘴　变形', GroupId: 'G_FACE' },
      { Id: 'ParamEyeBallX', Name: '眼球 X', GroupId: 'G_FACE' },
      { Id: 'ParamBrowLY', Name: '左眉　上下', GroupId: 'G_FACE' },
      { Id: 'PARAM_EXP3', Name: '3 脸黑', GroupId: 'G_EXP' },
      { Id: 'ParamHF_01', Name: '01 前发X1', GroupId: 'G_HAIR' },
    ],
  });
  const filtered = tweakParamCatalog(localized);
  assert.deepEqual(filtered.groups.map((group) => group.name), ['五官组', '按键-表情']);
  assert.deepEqual(filtered.parameters.map((parameter) => parameter.id).sort(), [
    'PARAM_EXP3',
    'ParamBrowLY',
    'ParamEyeSmile',
    'ParamMouthForm',
  ]);
});

test('tweakParamCatalog: groups and extra exclusions are configurable', () => {
  const all = paramCatalog(CDI3);
  const eyes = tweakParamCatalog(all, { groups: ['eyes'] });
  assert.deepEqual(eyes.parameters.map((p) => p.id).sort(), [
    'ParamEyeEffect',
    'ParamEyeLSmile',
    'ParamEyeRSmile',
  ]);

  const withoutBlush = tweakParamCatalog(all, { groups: null, exclude: ['paramcheek'] });
  assert.equal(withoutBlush.byId.has('ParamCheek'), false);
  assert.equal(withoutBlush.byId.has('ParamEyeBallX'), false);
  assert.equal(withoutBlush.byId.has('ParamMouthForm'), true);
});

test('describeTweakMenu: same format as describeParams on the filtered catalog', () => {
  const all = paramCatalog(CDI3);
  const menu = describeTweakMenu(all);
  assert.equal(menu, describeParams(tweakParamCatalog(all)));
  assert.match(menu, /^Face: ParamCheek \(Blush\), ParamFaceInkOn \(Face Ink_Display\)$/m);
  assert.match(menu, /^Mouth: ParamMouthForm \(Mouth Form\)$/m);
  for (const blocked of ['ParamAngleX', 'ParamEyeLOpen', 'ParamEyeBallX', 'ParamMouthOpenY', 'ParamBreath']) {
    assert.equal(menu.includes(blocked), false);
  }
});

test('faceMoods: the closed mood vocabulary matches the stance vocabulary', () => {
  assert.deepEqual(faceMoods, [
    'calm',
    'happy',
    'shy',
    'sad',
    'angry',
    'surprised',
    'confused',
    'smug',
    'sleepy',
    'worried',
    'dizzy',
  ]);
});
