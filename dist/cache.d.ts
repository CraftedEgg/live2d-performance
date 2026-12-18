import { type PerformanceShape } from './shape.js';
/** 语义键相似度到多少算「同一个动作的另一种说法」，直接回放。 */
export declare const replaySimilarity = 0.6;
/** 到多少算「够接近，值得让模型改写而不是从零写」。 */
export declare const adaptSimilarity = 0.3;
/** 试用期内用够几次才决定去留。 */
export declare const probationUses = 3;
/** 试用期负反馈占比超过这个数就淘汰。 */
export declare const probationFailRate = 0.3;
/** 转正后用够几次开始按负反馈淘汰。 */
export declare const retireUses = 10;
/** 转正后负反馈占比超过这个数就淘汰。 */
export declare const retireFailRate = 0.35;
/** 变体池默认上限。 */
export declare const defaultMaxVariants = 6;
/** 一条变体的状态。新入库先进试用期。 */
export declare const PerfState: Readonly<{
    readonly probation: "probation";
    readonly active: "active";
    readonly retired: "retired";
}>;
export type PerfStateValue = (typeof PerfState)[keyof typeof PerfState];
export interface PerfVariantInit {
    id: string;
    semantic: string;
    shape: PerformanceShape;
    state?: PerfStateValue;
}
/** 一个具体版本的动作。 */
export declare class PerfVariant {
    id: string;
    semantic: string;
    shape: PerformanceShape;
    state: PerfStateValue;
    used: number;
    positive: number;
    negative: number;
    lastUsed: Date | null;
    /** 手工调权，默认 1。 */
    weight: number;
    constructor({ id, semantic, shape, state }: PerfVariantInit);
}
/** 一个语义键下的全部变体，以及它的使用记录。 */
export declare class PerfEntry {
    semantic: string;
    variants: PerfVariant[];
    /** 场景标签的命中次数，例如 confession / apology。 */
    contexts: Record<string, number>;
    /** 紧接着又做了什么。宏挖掘的原料。 */
    followers: Record<string, number>;
    /** 这个语义总共被用到几次（跨变体）。 */
    used: number;
    constructor(semantic: string);
}
/** 一条挖出来的搭配建议。 */
export declare class PerfMacro {
    first: string;
    second: string;
    count: number;
    confidence: number;
    constructor({ first, second, count, confidence, }: {
        first: string;
        second: string;
        count: number;
        confidence: number;
    });
}
/** 缓存命中：回放，0 token。 */
export declare class PerfReplay {
    variant: PerfVariant;
    intensity: number;
    readonly kind: "replay";
    constructor(variant: PerfVariant, intensity: number);
}
/** 有接近的种子，让模型改写而不是从零写。 */
export declare class PerfAdapt {
    seed: PerfVariant | null;
    similarity: number;
    readonly kind: "adapt";
    constructor(seed: PerfVariant | null, similarity: number);
}
/** 什么都没有，得从零生成。 */
export declare class PerfMiss {
    readonly kind: "miss";
}
export type PerfResolution = PerfReplay | PerfAdapt | PerfMiss;
export interface CacheOptions {
    maxVariantsPerEntry?: number;
    clock?: () => Date;
}
export declare class PerformanceCache {
    readonly maxVariantsPerEntry: number;
    private readonly _clock;
    private readonly _entries;
    private _nextId;
    constructor({ maxVariantsPerEntry, clock }?: CacheOptions);
    get entryCount(): number;
    get entries(): PerfEntry[];
    /** 决定这一句该怎么出动作。 */
    resolve(semantic: string, intensity: number): PerfResolution;
    /** 模型生成了一条新动作，入库。返回的变体要交给 record 才会累计使用。 */
    add(semantic: string, shape: PerformanceShape): PerfVariant;
    /** 记一次使用结果。positive 为 false 时按负反馈累计，够了就淘汰。 */
    record(variant: PerfVariant, { positive, context }: {
        positive: boolean;
        context?: string | null;
    }): void;
    /** 记一次「做了 first，紧接着又做了 second」。宏挖掘靠这个。 */
    recordSequence(first: string, second: string): void;
    /** 从跟随记录里挖稳定的搭配。挖出来的是候选，合不合成一个宏要人过一眼。 */
    mineMacros({ minSupport, minConfidence }?: {
        minSupport?: number;
        minConfidence?: number;
    }): PerfMacro[];
    /** 清掉淘汰掉的变体。没有变体的条目一起清掉。 */
    prune(): void;
    toJson(): Record<string, unknown>;
    /** 读回来。认不出的条目跳过，不整份作废。 */
    static fromJson(raw: unknown, { maxVariantsPerEntry, clock }?: CacheOptions): PerformanceCache;
    private _pick;
    /**
     * 挑变体的分数：质量 × 疲劳 × 权重。
     *
     * 疲劳项是防重复的关键：刚用过的降到 0.15，24 小时线性恢复。
     */
    private _score;
    private _promoteOrRetire;
}
/** 语义键的相似度：词集合的 Jaccard。以后接真 embedding 只换这一个函数。 */
export declare function similarityOf(a: string, b: string): number;
