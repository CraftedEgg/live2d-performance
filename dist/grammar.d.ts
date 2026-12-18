export type ParamName = 'ParamAngleX' | 'ParamAngleY' | 'ParamAngleZ' | 'ParamBodyAngleX' | 'ParamBodyAngleY' | 'ParamBodyAngleZ' | 'ParamBreath' | 'ParamEyeLOpen' | 'ParamEyeROpen' | 'ParamEyeBallX' | 'ParamEyeBallY' | 'ParamEyeSmile' | 'ParamMouthOpenY' | 'ParamMouthForm' | 'ParamBrowLY' | 'ParamBrowRY' | 'ParamBrowLAngle' | 'ParamBrowRAngle';
export declare const STANDARD_PARAM_NAMES: readonly ParamName[];
/** 一个标准参数的可用区间。 */
export declare const standardParams: Readonly<Record<ParamName, readonly [number, number]>>;
/**
 * 一条轨道能要求多大的偏移量，原生单位。
 *
 * 轨道值是**加性偏移**，不是绝对值：`ParamEyeLOpen: -0.55` 是「在睁眼的基础上
 * 闭到 0.45」，不是「闭眼到 -0.55」。所以对称区间（±30）取半幅 30，单边区间
 * （0..1）取全幅 1。
 */
export declare const maxDelta: Readonly<Record<ParamName, number>>;
/**
 * 每秒最多变化多少原生单位。
 *
 * 这是确定性的，模型碰不到。模型可以写出任何曲线，落地都被这个速度上限压平，
 * 所以最坏的结果是「动作变小了」，不会是「抽风」。
 */
export declare const maxDeltaPerSecond: Readonly<Record<ParamName, number>>;
/** 一段动作的时长边界，毫秒。 */
export declare const minActionMs = 120;
export declare const maxActionMs = 12000;
/** 中文口播大约每秒多少字。只用来估一句台词有多久。 */
export declare const speechCharsPerSecond = 6.5;
/** 一次演出最长能摊到原时长的几倍。再长就是慢动作。 */
export declare const maxSpeechStretch = 1.8;
/** 一句台词大概念多久，毫秒。夹在 minActionMs 和 maxActionMs 之间。 */
export declare function speechMsForText(text: string): number;
/** 同一个意思又说了一次时，要不要重写一条动作。 */
export declare const PerfRepeatPolicy: Readonly<{
    readonly off: "off";
    readonly limited: "limited";
    readonly eager: "eager";
}>;
export type PerfRepeatPolicyValue = (typeof PerfRepeatPolicy)[keyof typeof PerfRepeatPolicy];
/** 多久之内算「又说了一次」。 */
export declare const repeatWindowMs = 20000;
/** limited 策略每分钟最多改写几次。 */
export declare const repeatRewritePerMinute = 2;
/** 把设置里存的字符串读成策略；认不出来就当默认 limited。 */
export declare function perfRepeatPolicyFrom(stored: unknown): PerfRepeatPolicyValue;
/** 一个参数的峰值位移达到它上限的多少，才算「明显在动」。 */
export declare const dominantShare = 0.35;
/** 收势应该比起手慢多少倍。低于这个数就是「弹出去、弹回来」。 */
export declare const minRiseReturnRatio = 1.2;
/** 少于这么多关键帧的轨道是直上直下，看着机械。 */
export declare const mechanicalKeyframes = 3;
/** 一条轨道的关键帧数量边界。 */
export declare const minKeyframes = 2;
export declare const maxKeyframes = 12;
/** 轨道首尾必须贴住 0（归一化值），容差。 */
export declare const neutralEpsilon = 0.02;
/** 轨道首尾时间必须贴住 0 和 1，容差。 */
export declare const edgeTimeEpsilon = 0.05;
/** 立场标签的闭集。 */
export declare const stanceVocabulary: ReadonlySet<string>;
/** 相位领先：后者比前者晚启动多少毫秒。 */
export declare const leadTimeMs: Readonly<Record<string, readonly [number, number]>>;
/** 收势比发力慢多少倍。 */
export declare const returnSlowdown: readonly [number, number];
/** 同时主导的参数上限。 */
export declare const maxDominantParams = 3;
/** 微颤幅度上限，度。 */
export declare const microOscMaxDeg = 2;
/** 读一个有限 double；不是数字返回 null。 */
export declare function asFiniteDouble(raw: unknown): number | null;
/** 读一个整数；不是数字返回 null。 */
export declare function asInt(raw: unknown): number | null;
/** 把强度夹到 0–1。非有限值按满强度处理。 */
export declare function unitFraction(value: number): number;
/**
 * 语义键归一：小写，非字母数字一律压成下划线，去首尾下划线。
 *
 * 注意：只认 a-z0-9，中文键会被压成空串（调用方会把它记成一条 skipped 追踪）。
 */
export declare function normalizeSemantic(value: string): string;
