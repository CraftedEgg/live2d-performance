// 表演语法：模型只负责按这张表渲染，不负责发明。
//
// 这里是「人味」的唯一来源。眼睛比头先动多少毫秒、收势比发力慢多少倍、
// 同时能主导几个参数——这些不是模型能悟出来的，是写死的。模型换多少代都一样，
// 只有这张表决定了动作像不像人。

export type ParamName =
  | 'ParamAngleX'
  | 'ParamAngleY'
  | 'ParamAngleZ'
  | 'ParamBodyAngleX'
  | 'ParamBodyAngleY'
  | 'ParamBodyAngleZ'
  | 'ParamBreath'
  | 'ParamEyeLOpen'
  | 'ParamEyeROpen'
  | 'ParamEyeBallX'
  | 'ParamEyeBallY'
  | 'ParamEyeSmile'
  | 'ParamMouthOpenY'
  | 'ParamMouthForm'
  | 'ParamBrowLY'
  | 'ParamBrowRY'
  | 'ParamBrowLAngle'
  | 'ParamBrowRAngle';

export const STANDARD_PARAM_NAMES: readonly ParamName[] = [
  'ParamAngleX',
  'ParamAngleY',
  'ParamAngleZ',
  'ParamBodyAngleX',
  'ParamBodyAngleY',
  'ParamBodyAngleZ',
  'ParamBreath',
  'ParamEyeLOpen',
  'ParamEyeROpen',
  'ParamEyeBallX',
  'ParamEyeBallY',
  'ParamEyeSmile',
  'ParamMouthOpenY',
  'ParamMouthForm',
  'ParamBrowLY',
  'ParamBrowRY',
  'ParamBrowLAngle',
  'ParamBrowRAngle',
];

/** 一个标准参数的可用区间。 */
export const standardParams: Readonly<Record<ParamName, readonly [number, number]>> = Object.freeze({
  ParamAngleX: [-30, 30],
  ParamAngleY: [-30, 30],
  ParamAngleZ: [-30, 30],
  ParamBodyAngleX: [-10, 10],
  ParamBodyAngleY: [-10, 10],
  ParamBodyAngleZ: [-10, 10],
  ParamBreath: [0, 1],
  ParamEyeLOpen: [0, 1],
  ParamEyeROpen: [0, 1],
  ParamEyeBallX: [-1, 1],
  ParamEyeBallY: [-1, 1],
  ParamEyeSmile: [0, 1],
  ParamMouthOpenY: [0, 1],
  ParamMouthForm: [-1, 1],
  ParamBrowLY: [-1, 1],
  ParamBrowRY: [-1, 1],
  ParamBrowLAngle: [-1, 1],
  ParamBrowRAngle: [-1, 1],
});

/**
 * 一条轨道能要求多大的偏移量，原生单位。
 *
 * 轨道值是**加性偏移**，不是绝对值：`ParamEyeLOpen: -0.55` 是「在睁眼的基础上
 * 闭到 0.45」，不是「闭眼到 -0.55」。所以对称区间（±30）取半幅 30，单边区间
 * （0..1）取全幅 1。
 */
export const maxDelta: Readonly<Record<ParamName, number>> = Object.freeze({
  ParamAngleX: 30,
  ParamAngleY: 30,
  ParamAngleZ: 30,
  ParamBodyAngleX: 10,
  ParamBodyAngleY: 10,
  ParamBodyAngleZ: 10,
  ParamBreath: 1,
  ParamEyeLOpen: 1,
  ParamEyeROpen: 1,
  ParamEyeBallX: 1,
  ParamEyeBallY: 1,
  ParamEyeSmile: 1,
  ParamMouthOpenY: 1,
  ParamMouthForm: 1,
  ParamBrowLY: 1,
  ParamBrowRY: 1,
  ParamBrowLAngle: 1,
  ParamBrowRAngle: 1,
});

/**
 * 每秒最多变化多少原生单位。
 *
 * 这是确定性的，模型碰不到。模型可以写出任何曲线，落地都被这个速度上限压平，
 * 所以最坏的结果是「动作变小了」，不会是「抽风」。
 */
export const maxDeltaPerSecond: Readonly<Record<ParamName, number>> = Object.freeze({
  ParamAngleX: 240,
  ParamAngleY: 240,
  ParamAngleZ: 220,
  ParamBodyAngleX: 130,
  ParamBodyAngleY: 110,
  ParamBodyAngleZ: 120,
  ParamBreath: 2,
  ParamEyeLOpen: 12,
  ParamEyeROpen: 12,
  ParamEyeBallX: 10,
  ParamEyeBallY: 10,
  ParamEyeSmile: 6,
  ParamMouthOpenY: 8,
  ParamMouthForm: 6,
  ParamBrowLY: 6,
  ParamBrowRY: 6,
  ParamBrowLAngle: 6,
  ParamBrowRAngle: 6,
});

/** 一段动作的时长边界，毫秒。 */
export const minActionMs = 120;
export const maxActionMs = 12000;

/** 中文口播大约每秒多少字。只用来估一句台词有多久。 */
export const speechCharsPerSecond = 6.5;

/** 一次演出最长能摊到原时长的几倍。再长就是慢动作。 */
export const maxSpeechStretch = 1.8;

/** 一句台词大概念多久，毫秒。夹在 minActionMs 和 maxActionMs 之间。 */
export function speechMsForText(text: string): number {
  const chars = [...String(text ?? '')].filter((ch) => (ch.codePointAt(0) ?? 0) > 0x20).length;
  if (chars === 0) return minActionMs;
  const ms = Math.round((chars * 1000) / speechCharsPerSecond);
  return Math.min(maxActionMs, Math.max(minActionMs, ms));
}

// ── 重复抑制 ──────────────────────────────────────────────────────────────

/** 同一个意思又说了一次时，要不要重写一条动作。 */
export const PerfRepeatPolicy = Object.freeze({
  off: 'off',
  limited: 'limited',
  eager: 'eager',
} as const);

export type PerfRepeatPolicyValue = (typeof PerfRepeatPolicy)[keyof typeof PerfRepeatPolicy];

/** 多久之内算「又说了一次」。 */
export const repeatWindowMs = 20000;

/** limited 策略每分钟最多改写几次。 */
export const repeatRewritePerMinute = 2;

/** 把设置里存的字符串读成策略；认不出来就当默认 limited。 */
export function perfRepeatPolicyFrom(stored: unknown): PerfRepeatPolicyValue {
  for (const policy of Object.values(PerfRepeatPolicy)) {
    if (policy === stored) return policy;
  }
  return PerfRepeatPolicy.limited;
}

// ── 软规则诊断（判据函数在 shape.ts） ────────────────────────────────────

/** 一个参数的峰值位移达到它上限的多少，才算「明显在动」。 */
export const dominantShare = 0.35;

/** 收势应该比起手慢多少倍。低于这个数就是「弹出去、弹回来」。 */
export const minRiseReturnRatio = 1.2;

/** 少于这么多关键帧的轨道是直上直下，看着机械。 */
export const mechanicalKeyframes = 3;

/** 一条轨道的关键帧数量边界。 */
export const minKeyframes = 2;
export const maxKeyframes = 12;

/** 轨道首尾必须贴住 0（归一化值），容差。 */
export const neutralEpsilon = 0.02;

/** 轨道首尾时间必须贴住 0 和 1，容差。 */
export const edgeTimeEpsilon = 0.05;

/** 立场标签的闭集。 */
export const stanceVocabulary: ReadonlySet<string> = new Set([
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

// ── 给提示词和混合器用的语法表 ────────────────────────────────────────────

/** 相位领先：后者比前者晚启动多少毫秒。 */
export const leadTimeMs: Readonly<Record<string, readonly [number, number]>> = Object.freeze({
  eyeBeforeHead: [120, 180],
  browBeforeMouth: [80, 140],
  headBeforeBody: [60, 120],
  headBeforeTail: [100, 220],
});

/** 收势比发力慢多少倍。 */
export const returnSlowdown: readonly [number, number] = [1.45, 2.0];

/** 同时主导的参数上限。 */
export const maxDominantParams = 3;

/** 微颤幅度上限，度。 */
export const microOscMaxDeg = 2.0;

// ── 读模型输出用的小工具 ──────────────────────────────────────────────────

/** 读一个有限 double；不是数字返回 null。 */
export function asFiniteDouble(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (s === '') return null;
    const value = Number(s);
    return Number.isFinite(value) ? value : null;
  }
  return null;
}

/** 读一个整数；不是数字返回 null。 */
export function asInt(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? Math.round(raw) : null;
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (s === '') return null;
    const value = Number(s);
    return Number.isFinite(value) ? Math.round(value) : null;
  }
  return null;
}

/** 把强度夹到 0–1。非有限值按满强度处理。 */
export function unitFraction(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1.0;
}

/**
 * 语义键归一：小写，非字母数字一律压成下划线，去首尾下划线。
 *
 * 注意：只认 a-z0-9，中文键会被压成空串（调用方会把它记成一条 skipped 追踪）。
 */
export function normalizeSemantic(value: string): string {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}
