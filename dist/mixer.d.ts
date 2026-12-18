import { type PerformanceShape } from './shape.js';
/** 时间线上的一条动作。 */
export declare class PerformanceBeat {
    semantic: string;
    shape: PerformanceShape;
    /** 相对整段起点的时间，毫秒。 */
    atMs: number;
    intensity: number;
    constructor({ semantic, shape, atMs, intensity, }: {
        semantic: string;
        shape: PerformanceShape;
        atMs: number;
        intensity?: number;
    });
    scaled(factor: number): PerformanceBeat;
}
/** 编译好的整段表演。 */
export declare class PerformanceTimeline {
    /** 按 atMs 升序。 */
    beats: PerformanceBeat[];
    durationMs: number;
    constructor({ beats, durationMs }: {
        beats: PerformanceBeat[];
        durationMs: number;
    });
    scaled(factor: number): PerformanceTimeline;
}
/** 一处超速。 */
export declare class PerfSlewViolation {
    param: string;
    atMs: number;
    /** 采样到的速度，原生单位/秒。 */
    rate: number;
    /** 这个参数允许的上限。 */
    limit: number;
    constructor({ param, atMs, rate, limit }: {
        param: string;
        atMs: number;
        rate: number;
        limit: number;
    });
}
/** 排好时间轴。空输入返回 null。 */
export declare function compileTimeline(beats: PerformanceBeat[]): PerformanceTimeline | null;
/** 原生单位下的合计，未夹范围。给测试和验证用。 */
export declare function mixAt(timeline: PerformanceTimeline, tMs: number): Record<string, number>;
/** 原生单位下的合计，已夹到单参数的幅度上限。 */
export declare function mixAtNative(timeline: PerformanceTimeline, tMs: number): Record<string, number>;
/**
 * 采样检查整段有没有超速的地方。
 *
 * 单条轨道各自合法不等于叠起来合法：两条同向的曲线在同一窗口相加，合成斜率
 * 可能是单条的两倍。这个检查只在编译期跑一次，不占每帧预算。
 */
export declare function timelineSlewViolations(timeline: PerformanceTimeline, { stepMs }?: {
    stepMs?: number;
}): PerfSlewViolation[];
/**
 * 把整段的强度压到不超速为止。压不下去返回 null，调用方丢掉这段表演。
 *
 * 压强度而不是拉时长：拉时长会把 atMs 和台词锚点全部打乱，而压强度只是动作
 * 幅度小一点，节奏和语义都还在。
 *
 * 只做一遍：合成速度对强度是线性的，所以按最严的那一处比例一次压到位就够，
 * 多留 8% 余量抵消采样误差。
 */
export declare function fitTimelineSlew(timeline: PerformanceTimeline): PerformanceTimeline | null;
