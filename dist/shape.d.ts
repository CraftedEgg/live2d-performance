/** 一个归一化关键帧：时间 0–1，偏移量 -1–1。 */
export declare class Keyframe {
    t: number;
    v: number;
    constructor(t: number, v: number);
}
export interface ShapeInit {
    ms: number;
    tracks: Record<string, Keyframe[]>;
    amp: Record<string, number>;
}
/** 一段表演的形状。 */
export declare class PerformanceShape {
    ms: number;
    tracks: Record<string, Keyframe[]>;
    amp: Record<string, number>;
    constructor({ ms, tracks, amp }: ShapeInit);
}
/** 原生偏移轨道：`{参数: [[t, 原生偏移量], ...]}`。 */
export type NativeTracks = Record<string, Array<[number, number]>>;
/** 解析模型输出或缓存里存的形状。认不出来返回 null。 */
export declare function parseShape(raw: unknown): PerformanceShape | null;
/** 展开成舞台能播的轨道。 */
export declare function instantiate(shape: PerformanceShape, intensity: number): NativeTracks;
/**
 * 按这个强度播，最短需要多少毫秒才不超速。
 * 闭式解：一段轨道从 t0 到 t1、偏移 dv 原生单位，要在 dt=(t1-t0)×ms 内完成
 * 且速度不超过 rate，解得 ms ≥ dv×1000/(rate×(t1-t0))。取所有段最大值。
 */
export declare function requiredMsForSlew(shape: PerformanceShape, intensity: number): number;
/**
 * 把形状修到「按这个强度播不超速」：先拉长时长，拉满还不行就压幅度。
 * 压幅度比继续拉时长好：一段三秒的缓慢偏头看着发呆，一段短促的小偏头看着正常。
 */
export declare function fitToSlew(shape: PerformanceShape, intensity: number): PerformanceShape;
/** 曲线在 t（0–1）处的偏移量，smoothstep 插值。 */
export declare function sampleTrack(keys: Keyframe[], t: number): number;
/**
 * 把一段形状摊到 ms 长，幅度按 1/√倍数 收一点。
 *
 * 关键帧的 t 是归一化的，所以只改 ms 就等于把整条时间轴等比拉长，一条轨道
 * 都不用重写，首尾仍然贴着 0 和 1。拉长让斜率变小、收幅度让位移变小，两边
 * 都在限幅的安全一侧，所以这个函数不需要再过一次 fitToSlew。
 */
export declare function stretchTo(shape: PerformanceShape, ms: number): PerformanceShape;
/** 句末的一小拍：台词还在说、主要动作已经演完时补的那一下。 */
export declare const speakingTickShapes: PerformanceShape[];
/**
 * 这条形状哪里不像人。空表示没意见。
 *
 * 只诊断、不修改。只对模型现写的形状体检；缓存里的那条每次回放都会重复同一条
 * 意见，反而把真正的诊断挤出追踪的 32 条。
 *
 * 「同时明显动」按时间采样数同一刻有几个参数过阈值，不是数全片有多少条轨道
 * 曾经达到过——错峰的动作本来就会在不同时刻各自明显。
 *
 * 「收势比起手快」从峰值前最后一个中性帧算到峰值，再从峰值平台末端算到第一次
 * 回到中性。
 *
 * @returns 最多两条
 */
export declare function performanceWarnings(shape: PerformanceShape, intensity: number): string[];
/** 存缓存用。和 parseShape 认的是同一个格式，往返无损。 */
export declare function shapeToJson(shape: PerformanceShape): {
    ms: number;
    tracks: Record<string, Array<[number, number]>>;
    amp: Record<string, number>;
};
