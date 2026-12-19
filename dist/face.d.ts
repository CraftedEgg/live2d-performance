import { StanceStage, type ComposeContext, type ExpressionEntry, type ParamCatalog, type Stance, type StanceParamValue } from './stance.js';
/** 一份表情规格。所有字段都可省略：{} 不算有效规格，显式 base: null / 'neutral' 才是回中性。 */
export interface FaceSpec {
    /** 模型表情 id/名称；null 或 'neutral' = 从中性开始。 */
    base?: string | null;
    /** 在基座上微调；数字表示 add 偏移，对象可指定 blend / weight。 */
    tweak?: Record<string, number | StanceParamValue> | null;
    /** 0..1，默认 1。 */
    intensity?: number;
    /** 淡入毫秒。 */
    in?: number;
    /** 淡出毫秒。 */
    out?: number;
    /** 从上一段状态切换过来的交叉淡化时长；省略时用 in。 */
    transition?: number;
    /** 仅用于日志/追踪。 */
    name?: string | null;
}
/** 固定的情绪词汇；和其它层面共用的语义标签。 */
export declare const faceMoods: readonly ["calm", "happy", "shy", "sad", "angry", "surprised", "confused", "smug", "sleepy", "worried", "dizzy"];
export type FaceMood = (typeof faceMoods)[number];
/**
 * 情绪册里的一条配方：模型表情 id、完整 FaceSpec，或 null（回到中性）。
 * 字符串配方等价于 `{ base: 字符串 }`。
 */
export type FaceRecipe = string | FaceSpec | null;
/** 情绪词 → 配方。键忽略大小写，允许宿主加自己的词。 */
export type FaceBook = Record<string, FaceRecipe | undefined>;
export interface FaceResolution {
    /** 输入本身是否是一份可解析的规格（未知参数不算输入错误，会进 notes）。 */
    ok: boolean;
    /** 明确要求回到中性：调用方应 clear()。 */
    neutral: boolean;
    /** 可以交给 StanceStage.set() 的状态；null 时没有可应用的内容。 */
    stance: Stance | null;
    /** 解析时发生的事：未知基座/参数、开关取整、镜像补齐等。 */
    notes: string[];
}
export interface FaceContext extends ComposeContext {
    /** 可选情绪册：resolveFaceSpec('happy', context) 时先在这里查。 */
    book?: FaceBook | null;
}
/**
 * 解析一份表情规格。格式错误或字段类型不对返回 null；
 * 未知参数等语义问题留给 resolveFaceSpec / composeStance 记 notes。
 */
export declare function parseFaceSpec(raw: unknown): FaceSpec | null;
/**
 * 把 LLM/宿主给的输入（情绪词、表情 id、FaceSpec 对象）解析成可落地的状态。
 * 字符串先查 context.book，没命中就当模型表情 id；'neutral' 永远表示回中性。
 */
export declare function resolveFaceSpec(input: unknown, context: FaceContext): FaceResolution;
/** 解析并直接落到舞台：有 stance 就 set，明确回中性就 clear。 */
export declare function applyFaceSpec(stage: StanceStage, input: unknown, context: FaceContext, nowMs?: number): FaceResolution;
export interface ExpressionMenuOptions {
    /** 表情 id/name → 可选标签，例如 { smile: ['happy', 'calm'] }。 */
    tags?: Record<string, readonly string[]> | null;
}
/** 精简表情菜单：一行一个 `id — 名称 [标签]`，选中后再用 describeCatalog 看参数。 */
export declare function describeExpressionMenu(catalog: ExpressionEntry[], options?: ExpressionMenuOptions): string;
export declare const defaultTweakGroups: readonly string[];
export interface TweakParamOptions {
    /** 允许的组 id / 显示名（忽略大小写）；默认 Face / Eyes / Brows / Mouth；null 表示所有组。 */
    groups?: readonly string[] | null;
    /** 额外排除的参数 id（忽略大小写）。 */
    exclude?: readonly string[];
}
/**
 * 给 LLM 现场调表情用的参数子集：只保留脸部相关组，并去掉会与表演层、
 * 自动眨眼/视线、唇同步抢通道的参数。
 */
export declare function tweakParamCatalog(catalog: ParamCatalog, options?: TweakParamOptions): ParamCatalog;
/** 过滤后的可调参数清单，格式与 describeParams 一致，直接进提示词。 */
export declare function describeTweakMenu(catalog: ParamCatalog, options?: TweakParamOptions): string;
