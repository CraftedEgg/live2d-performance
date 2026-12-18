import { type PerformanceCache, type PerfVariant } from './cache.js';
import { type PerfRepeatPolicyValue } from './grammar.js';
import { type PerformanceBeat } from './mixer.js';
import { type NativeTracks, type PerformanceShape } from './shape.js';
/** 缓存里没有时的兜底：让模型写一段动作。 */
export type PerformanceDirector = (args: {
    semantic: string;
    intensity: number;
    seed: PerformanceShape | null;
    similarity: number;
    line: string | null;
}) => Promise<PerformanceShape | null>;
/** 发给舞台的一条 performance 命令。 */
export interface StageMessage {
    type: 'performance';
    id: string;
    beats: Array<{
        at: number;
        ms: number;
        tracks: NativeTracks;
    }>;
}
export type StageCommand = (message: StageMessage) => void;
/** 导演没给出可用的形状。reason 是给表演追踪看的一句话，不带原始响应体。 */
export declare class PerformanceDirectionFailure extends Error {
    readonly reason: string;
    constructor(reason: string);
}
/** 一句话的表演最后走了哪条路。名字就是 token 成本。 */
export declare const PerformanceOutcome: Readonly<{
    readonly replay: "replay";
    readonly adapt: "adapt";
    readonly miss: "miss";
    readonly skipped: "skipped";
}>;
export type PerformanceOutcomeValue = (typeof PerformanceOutcome)[keyof typeof PerformanceOutcome];
export interface TraceEntryInit {
    semantic: string;
    intensity: number;
    outcome: PerformanceOutcomeValue;
    ms?: number | null;
    tracks?: number;
    note?: string | null;
}
/** 一次表演留下的痕。字段是给人看的，不是给机器读的。 */
export declare class PerformanceTraceEntry {
    /** 归一之后的语义键，和缓存里的是同一个东西。 */
    semantic: string;
    intensity: number;
    outcome: PerformanceOutcomeValue;
    /** 实际播了多久；没播就是 null。 */
    ms: number | null;
    /** 实际发出去的轨道条数。 */
    tracks: number;
    /** 补充说明：为什么没播，或者被限幅压了多少。 */
    note: string | null;
    constructor({ semantic, intensity, outcome, ms, tracks, note }: TraceEntryInit);
    /** 一行一条，给日志和调试面板共用。 */
    get line(): string;
    toString(): string;
}
export interface CompanionPerformanceOptions {
    cache: PerformanceCache;
    send: StageCommand;
    director?: PerformanceDirector | null;
    nowMs?: () => number;
    logger?: ((line: string) => void) | null;
    repeatPolicy?: PerfRepeatPolicyValue;
}
export declare class CompanionPerformance {
    readonly cache: PerformanceCache;
    readonly send: StageCommand;
    readonly director: PerformanceDirector | null;
    private readonly _nowMs;
    private readonly _logger;
    /** 重复时要不要重写。可以随时改。 */
    repeatPolicy: PerfRepeatPolicyValue;
    private _sequence;
    private _tick;
    private _lastTickAt;
    private _directorCalls;
    private readonly _lastPlayedAt;
    private _rewriteWindowStart;
    private _rewritesInWindow;
    private readonly _trace;
    /** 两次句末微拍至少隔这么久。 */
    static microBeatGapMs: number;
    /** 一轮回复里最多让模型现写几次动作。 */
    static maxDirectorCallsPerTurn: number;
    /** 最近这么多次表演留痕。 */
    static traceCapacity: number;
    constructor({ cache, send, director, nowMs, logger, repeatPolicy, }: CompanionPerformanceOptions);
    /** 最新在后。 */
    get trace(): PerformanceTraceEntry[];
    /** 新一轮回复开始。每轮重置现写配额。 */
    beginTurn(): void;
    private _record;
    /**
     * 一句台词的一次表演。返回实际播的那一条；什么都没播返回 null。
     *
     * 命中缓存不发模型请求；没命中且没有 director 时静默跳过。
     */
    perform(semantic: string, { intensity, line }?: {
        intensity?: number;
        line?: string | null;
    }): Promise<PerfVariant | null>;
    /** 这个键是不是刚说过，值得为她重写一条。 */
    private _shouldRewriteOnRepeat;
    /**
     * 一句话说完了、她还在说，补一个极小的拍。
     *
     * 不查缓存也不问模型：素材是固定的四小段，按句子边界轮着来，900ms 最多一次。
     * 不进表演追踪：它按句出现，会把真正值得看的 miss 挤出那 32 条。
     */
    microBeat({ intensity }?: {
        intensity?: number;
    }): void;
    /** 一次多段表演：调用方给重叠的节拍，这层只做超速修正和发送。 */
    performTimeline(id: string, beats: PerformanceBeat[]): void;
    /** 记这次表演的结果。负面会累计到淘汰。 */
    settle(variant: PerfVariant | null | undefined, { positive, context }: {
        positive: boolean;
        context?: string | null;
    }): void;
    /** 把种子库灌进缓存。冷启动时调一次就够了。 */
    loadSeeds(json: string): number;
    private _play;
    /**
     * 把一段形状落到舞台上。缓存回放、模型生成、句末微拍最后都走这里。
     *
     * 两步修正，都只往安全的一侧走：先按强度修限幅（可能拉长），再按台词的
     * 已知长度摊开（只会让斜率更小）。
     */
    private _send;
    private _generate;
}
