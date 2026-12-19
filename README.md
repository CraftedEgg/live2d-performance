# live2d-performance

**Let the LLM direct a Live2D character's acting — keyframe tracks, not a fixed list of expressions.**

The model writes one small marker per line (for example `[表演:reluctant_glance]`, in the same spirit as the existing `[emotion]` markers). A local layer turns that key into a few seconds of **additive keyframe tracks on standard Cubism 4 parameters** — head and body angle, brows, eye openness, mouth form — and mixes them over whatever the host already does (expression, lip-sync, blink, breath, physics). Every track starts and ends at zero, so nothing jumps when a line is interrupted or a new beat overlaps.

TypeScript source, zero runtime dependencies, compiled to plain ESM JavaScript (`dist/`). Runs in a browser, Node, a WebView or Electron.

[中文说明](README.zh-CN.md)

## What it solves

| Problem | What the layer does |
|---|---|
| Model-written motion comes out wild | Closed-form slew ceiling (max native units per second). Anything that lands is slowed down until it is legal. |
| Asking the model every time is expensive | Three-level cache: exact replay (0 tokens), similar replay (0 tokens), rewrite from a sibling (~80 tokens), generate from scratch (~300 tokens) only on a real miss. |
| It keeps making the same gesture | Variant pool + fatigue + user-selectable repeat policy (off / limited / eager). |
| The act does not fit the line | Can stretch the acting over the spoken text (capped at 1.8×), plus a tiny beat at sentence ends. |
| Bad JSON turns a parameter into NaN | Hard validation drops bad tracks (zero on both ends, range, duration, standard parameter names). |
| "Why didn't she move?" | A trace line for every performance: replay / adapt / miss / skipped + reason. |
| Only a fixed, hand-mapped list of faces | `expressionCatalog()` reads the model's own `exp3.json` / `cdi3.json`; expressions hold and cross-fade, and can be combined and scaled — no emotion map to maintain |

## Install

The package is not on npm yet. Use it straight from GitHub, or copy `dist/` (compiled ESM + `.d.ts`) into your project:

```bash
npm install github:CraftedEgg/live2d-performance
```

Build from source with TypeScript 5:

```bash
npm run build          # tsc -p .
```

## Quick start (Cubism Web SDK host)

```js
import {
  CompanionPerformance,
  PerformanceCache,
  PerformanceStage,
  createCubismWebSink,
  createDirector,
} from 'live2d-performance';

// 1. Stage: adds offsets to the model before the host recalculates drawables.
//    `core` is the Cubism Web SDK's CubismModel (LAppModel.getModel() in the
//    official web sample / Open-LLM-VTuber).
const stage = new PerformanceStage({
  apply: createCubismWebSink(core),      // resolves CubismId handles for you
});

const origUpdate = core.update.bind(core);
core.update = function () {
  stage.update(performance.now());       // add offsets first...
  return origUpdate();                   // ...then Cubism recalculates and draws
};

// 2. Cache + director + orchestration.
const cache = new PerformanceCache();

const director = createDirector({
  direction: directionPrompt,            // assets/direction.md
  complete: async ({ system, user }) => {
    // Your own LLM call; return the model's text.
    return await yourModel({ system, user, maxTokens: 700 });
  },
});

const perf = new CompanionPerformance({
  cache,
  send: (message) => stage.play(message), // message = {type:'performance', id, beats}
  director,
});

// Cold start: load the 12 hand-written seed performances (assets/seeds.json).
perf.loadSeeds(seedsJson);
```

> **Cubism Web SDK gotcha.** `CubismModel.addParameterValueById` takes a `CubismId`
> handle (`getParameterId(i)`), not a string. Passing `'ParamAngleX'` throws no
> error — it silently lands in the "non-existent parameter" bucket. That is why
> you should use `createCubismWebSink(core)` (it resolves handles via
> `getParameterId(i).isEqual(name)` once) rather than `createCubismSink(core)`
> with plain strings. `createCubismSink` remains available for hosts whose model
> accepts string ids.

### Markers in the reply

The model writes `[表演:reluctant_glance*0.7]` in its reply; the host parses it and calls:

```js
// New reply turn: reset the per-turn director quota.
perf.beginTurn();

// Each marker (intensity defaults to 1.0; line is the spoken text, used to fit the duration).
await perf.perform('reluctant_glance', { intensity: 0.7, line: '我……其实有一点点在意。' });

// Optional: sentence boundary while she is still speaking — a tiny pulse that follows the text rhythm.
perf.microBeat();
```

`perform()` returns the `PerfVariant` that was played (or `null`). Keep it if you want to
give feedback later (`perf.settle(variant, { positive: true, context: 'confession' })`).

## The shape format (what the model outputs)

```json
{"ms":1400,"tracks":{"ParamAngleX":[[0,0],[0.25,-0.32],[0.6,-0.3],[1,0]]}}
```

- `ms`: 120–12000 ms
- `tracks`: standard parameter name → `[normalized time 0–1, normalized offset -1..1]`, 2–12 keyframes
- `amp` (optional): parameter name → native full-scale offset; defaults to the parameter's own max delta

**Hard rules** — a track that breaks one is dropped; if no track survives, nothing is played:

- every track starts and ends at 0 (±0.02), first/last time touch 0/1 (±0.05)
- time is non-decreasing, value within -1..1
- parameter names come from the 18 standard parameters (`STANDARD_PARAM_NAMES`): `ParamAngleX/Y/Z`, `ParamEyeLOpen/ROpen`, `ParamEyeBallX/Y`, `ParamBrowLY/RY`, `ParamBrowLAngle/RAngle`, `ParamMouthForm`, `ParamMouthOpenY`, `ParamEyeSmile`, `ParamCheek`, `ParamBodyAngleX/Y/Z`, `ParamBreath`

**Soft rules** (diagnostic only, written to the trace):

- at most 3 parameters visibly moving at the same moment (peak ≥ 35% of that parameter's max)
- settle slower than the rise (settle/rise ratio ≥ 1.2; prompt suggests 1.45–2)
- fewer than 3 keyframes is a "straight up/down" mechanical move

**Parameter signs** (offsets are additive on the base value):

- `ParamAngleY` negative = look down, positive = look up
- `ParamEyeLOpen` / `ParamEyeROpen` negative = close; positive is usually clamped by the max
- `ParamBrowLY` / `ParamBrowRY` positive = raise brows
- `ParamMouthOpenY` positive = open mouth; `ParamMouthForm` positive = smile
- `ParamBodyAngleX/Y/Z` max ±10

## Expression states (stance layer)

Everything above is *transient* acting: every track returns to zero, so it is gone when the
line ends. An expression is the opposite — it holds until something replaces it. A second,
much smaller layer handles that, and it needs nothing but the model's own files:

```js
import {
  StanceStage,
  createCubismWebStanceSink,
  expressionCatalog,
  expressionToStance,
} from 'live2d-performance/cubism-web';

const stance = new StanceStage({ apply: createCubismWebStanceSink(core) });

stance.set(expressionToStance(catalog.find((e) => e.id === 'face_ink'), 0.8)); // fade in, hold
stance.clear();                                                              // fade out
// per frame, after the base parameters and before rendering:
stance.update(performance.now());
```

`expressionCatalog()` reads what the model already ships, so nobody has to maintain a
hand-written emotion map:

```js
const catalog = expressionCatalog({
  model3,        // the model3.json
  cdi3,          // the cdi3.json — parameter display names
  files: { 'expressions/face_ink.exp3.json': faceInkJson, 'expressions/blush.exp3.json': blushJson },
});
describeCatalog(catalog);
// face_ink: PARAM_EXP3 (switch 3) add 1
// blush: ParamCheek (Blush) add 1, ParamEyeLSmile (…) add 0.6
```

**This is not "the LLM draws a new face".** An `exp3.json` *is* a parameter table — a whole
expression can literally be `PARAM_EXP3 = 1.0, Blend: Add`. So the model can combine
and modulate the parts the model has (`face_ink` + `blush`, at 60%), and it cannot invent
geometry that does not exist.

Three blends, one per Cubism write call:

| Blend | Write | Meaning |
|---|---|---|
| `add` | `addParameterValueById(id, v × env)` | offset — what most expression files use |
| `multiply` | `multiplyParameterValueById(id, v, env)` | scale — colours, shading |
| `overwrite` | `setParameterValueById(id, v, env)` | absolute value; the SDK lerps by `env` |

`env` is the envelope: fade in, hold at 1, fade out. `intensity` scales `add` offsets and
`multiply` factors; for `overwrite` it becomes the write weight, so the target stays absolute
while the blend is scaled. Replacing a stance cross-fades with one progress (the new stance's
`in`): a parameter both stances set is interpolated and written once — so shared values do not
pulse, and an overwrite does not leak the base — while a blend change falls back to two
weighted writes.

Two caveats worth knowing:

- **Switch parameters are 0/1.** `PARAM_EXP3`, `ParamFaceInkOn` and friends drive part
  visibility. A fractional intensity would leave them half-open, so switches stay 0 or 1
  (zero intensity drops them). Keep the `Blend` from the original file.
- **Expressions and acting fight over the same parameters.** An expression that moves the
  brows and a performance that also moves the brows will stack. Give the expression the
  parameter and let the beat yield, or scale the beat down while a stance is held.

The stance layer is optional: the acting layer works without it, and `StanceStage` accepts any
sink that has `add` (a sink without `multiply` / `set` gets a fallback report instead of a
guess).

Checked against two real models: 15 expressions in one and 7 in another (one expression was
editor filler — every parameter at `add 0` — and drops out of the catalog). Setting a
face-ink switch on a live page moves `PARAM_EXP3` from 0 to 1 and the face visibly darkens;
switching to another expression fades the first one out and the second one in.

### Designing a face the model does not have

A model's own expressions are just a few points in its parameter space. To let the model design
something new, the reliable form is **base + tweak**, not "write twenty parameters and hope":
pick the expression that is already closest, then adjust two or three parameters.

```js
const params = paramCatalog(cdi3);   // every parameter, grouped, with its human name
describeParams(params, { groups: ['Face', 'Eyes', 'Eyebrows', 'Mouth'] });
// Face: ParamAngleX (Angle_X), ParamCheek (Blush), ParamFaceInkOn (Face Ink_Display)
// Eyes: ParamEyeLOpen (Eye L_Open), ParamEyeLSmile (Eye L_Smile), ParamEyeROpen (Eye R_Open), …
// Eyebrows: ParamBrowLY (Eyebrow L_Y), ParamBrowLAngle (Eyebrow L_Angle), …

const { stance, notes } = composeStance(
  { base: '04 脸红', tweak: { ParamEyeLSmile: 0.6, ParamBrowLY: -0.3 } },
  { expressions: catalog, params },
);
// stance: blush, plus a squint and lowered brows
// notes:  ['ParamEyeLSmile mirrored to ParamEyeRSmile', 'ParamBrowLY mirrored to ParamBrowRY']
```

What `composeStance` enforces, because each of these went wrong in testing:

- the base must exist — an unknown base is reported, and the tweak still applies on its own
- a tweak on a base parameter **replaces** it; it is not added on top
- unknown parameters are dropped and listed in `notes`
- switch parameters (`…On`, `…Display`, `…Effect`) are rounded to 0 or 1 — a half-open switch
  looks like a rendering bug
- the other side of a left/right pair is filled automatically unless you set it yourself

What it cannot do: add geometry. A tear on the cheek, a new pair of eyes, a scar — that is art,
not a parameter. Colour and brightness are the exception: if the model exposes colour
parameters (`Blush`, `ParamAllColor*`, `Paramcol_*`), they are driven exactly like any other.

### Face specs and prompt menus

`resolveFaceSpec(input, context)` is the LLM-facing wrapper around `composeStance`. It accepts
a mood word, an expression id, or a `FaceSpec` object:

```js
import {
  resolveFaceSpec, applyFaceSpec, describeExpressionMenu, describeTweakMenu, tweakParamCatalog,
  paramCatalog,
} from 'live2d-performance';

const context = {
  expressions: catalog,
  params: paramCatalog(cdi3),
  book: {
    happy: { base: 'blush', tweak: { ParamEyeLSmile: 0.6 }, transition: 160 },
    shy: 'blush',
    angry: null, // back to neutral
  },
};

resolveFaceSpec('happy', context);
resolveFaceSpec({ base: 'blush', tweak: { ParamBrowLY: -0.3 }, intensity: 0.8 }, context);
// -> { ok: true, neutral: false, stance, notes }
```

- A string first checks `context.book` (ignoring case), then an expression id; `'neutral'`
  always clears.
- A spec with no `base` / `tweak` (or `base: null` / `'neutral'`) is a neutral snapshot from
  scratch; there is no relative patch on the current face. `base` + `tweak` is the composition.
- `applyFaceSpec(stage, input, context)` routes the result: `set` when there is a stance,
  `clear` when neutral, and nothing for invalid input.
- `transition` overrides the cross-fade duration for A → B; `in` / `out` still control entry
  and exit.
- `faceMoods` exports the fixed 11-word mood vocabulary; the book keys are host-defined.

Keep prompts small with two helpers:

```js
describeExpressionMenu(catalog, { tags: { blush: ['shy', 'happy'] } });
// blush [shy, happy] — IDs plus labels only; call describeCatalog for the full parameter list

describeTweakMenu(paramCatalog(cdi3));
// Face: ParamCheek (Blush), ParamFaceInkOn (Face Ink_Display)
// only Face / Eyes / Brows / Mouth, without ParamAngle* / BodyAngle* / Breath / EyeBall* /
// EyeOpen / MouthOpenY / Neck / Head / Torso
```

`tweakParamCatalog(catalog, { groups, exclude })` returns the filtered catalog; `groups: null`
keeps all groups before the channel exclusions, and `exclude` adds model-specific IDs. Group
names are matched case-insensitively, and in the default mode a group containing core facial
parameters is included even when its display name is localized.

## Cache

```js
const json = cache.toJson();                       // persistence
const restored = PerformanceCache.fromJson(json);
```

| Case | Action | Tokens |
|---|---|---|
| same normalized semantic key | replay | 0 |
| token-set Jaccard ≥ 0.6 | replay | 0 |
| ≥ 0.3 | hand the old curve to the model for a rewrite | ~80 |
| nothing | generate from scratch | ~300 |

- up to 6 variants per semantic key, picked by quality × fatigue × weight
- fatigue: drops to 0.15 right after use, recovers linearly over 24 h
- probation: ≥ 3 uses and > 30% negative → removed; promoted variants: ≥ 10 uses and > 35% negative → removed
- macro mining: `recordSequence(first, second)` + `mineMacros()` — `P(B|A) ≥ 0.45` with ≥ 12 samples

## Repeat suppression (configurable)

```js
const perf = new CompanionPerformance({
  cache, send, director,
  repeatPolicy: 'limited',   // 'off' | 'limited' | 'eager'
});
```

- `off`: repeated keys replay as usual
- `limited` (default): a repeat within 20 s gets one rewritten variant, at most 2 per minute
- `eager`: any repeat within the 20 s window is rewritten

`perf.repeatPolicy` can be changed at any time. The per-turn quota is reset by `beginTurn()`:
at most one director call per turn (`CompanionPerformance.maxDirectorCallsPerTurn`); extras are
recorded as `skipped (turn cap)`.

## Trace

```js
perf.trace   // the latest 32 PerformanceTraceEntry objects
// [perf] replay  key=reluctant_glance amp=0.60 ms=1400 tracks=3
// [perf] miss    key=glance_away amp=1.00 ms=2000 tracks=2 (speech 2000ms -> 2000ms)
// [perf] skipped key=xxx amp=1.00 (no director)
```

Pass `logger: (line) => console.log(line)` to the constructor to print each line.

## Host integration

### Open-LLM-VTuber (Cubism Web SDK)

- **Hook point:** `LAppModel.update()` (in `src/renderer/WebSDK/src/lappmodel.ts` of
  `Open-LLM-VTuber-Web`) ends with `this._model.update()`. Additive offsets must be
  applied after the base parameters are written and before that call — wrapping the
  `CubismModel`'s `update` is enough (verified on the current Web build; ~50 fps).
- **Base parameters already written by the host:** motion, blink, expression, drag,
  breath, physics, lip-sync. The layer adds to them; it never sets absolute values.
- **Sink:** use `createCubismWebSink(coreModel)` — see the gotcha above.
- **A typical hook:**

```js
const lm = window.getLive2DManager().getModel(0);   // LAppModel
const core = lm.getModel();                         // CubismModel
const sink = createCubismWebSink(core);
/* attach a PerformanceStage that calls sink and runs right before core.update() */
```

### Other hosts (WebView, Electron, tests)

Nothing in the stage assumes a particular page. Any host that owns a Cubism Web model can
attach `PerformanceStage` to its own update loop and feed it `stage.play(beats)`. The cache
and director are plain data, so a host whose logic lives outside the page (a mobile WebView
bridge, an Electron main process, a headless test harness) can keep its own orchestration and
still use this package for validation, mixing and the additive stage.

## What is in the box

| File | Contents |
|---|---|
| `src/grammar.ts` | standard parameters, amplitude and speed ceilings, duration bounds, speech-length estimate, repeat policy constants, helpers |
| `src/shape.ts` | shape parsing & validation, instantiate by intensity, slew fitting, stretching, micro-beat shapes, soft diagnostics |
| `src/cache.ts` | three-level lookup, variant pool, probation, fatigue, macro mining, JSON persistence |
| `src/mixer.ts` | timeline compilation, overlap mixing, sampled verification, intensity suppression |
| `src/performance.ts` | orchestration: cache → director → fix → send; trace; repeat suppression; per-turn quota |
| `src/director.ts` | prompt input builder, JSON extraction, reply parsing, `createDirector` |
| `src/stage.ts` | per-frame additive stage; `createCubismSink`, `createCubismWebSink`, `createCubismStanceSink`, `createCubismWebStanceSink` |
| `src/stance.ts` | expression states: parse / validate, cross-fading stage, catalog built from `exp3.json` + `cdi3.json` |
| `src/face.ts` | `FaceSpec` / `resolveFaceSpec` / `applyFaceSpec`, mood book, compact expression and tweak menus |
| `src/cubism-web.ts` | `live2d-performance/cubism-web` entry point |
| `dist/` | compiled ESM JS + `.d.ts` (runtime entry) |
| `assets/direction.md` | system prompt for the director model (shape grammar, signs, rules) |
| `assets/seeds.json` | 12 hand-written seed performances |

## Tests

```bash
node --test
```

132 tests cover shape validation, slew limiting, cache, mixer, orchestration, director
parsing, the stage, both Cubism sinks, the stance layer (envelope, cross-fade, blend modes,
intensity, expression catalog), and the FaceSpec / menu / FaceBook layer.

## Limits / notes

- Only the performance layer: no LLM HTTP client, no UI, no storage.
- Not bound to any character or model. Missing parameters on a model are skipped; use
  `alias` to map to custom parameter ids.
- Standard parameter names match Cubism 4 (`ParamAngleX`, `ParamEyeLOpen`, …).
- This package contains no Live2D model assets.

## License

MIT — see [LICENSE](LICENSE).
