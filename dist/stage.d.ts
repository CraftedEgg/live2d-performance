import type { StanceSink } from './stance.js';
/** [t, native] 关键帧。 */
export type NativeKey = [number, number];
/** 清理过的 tracks：只含可用轨道。 */
export type CleanTracks = Record<string, NativeKey[]>;
export interface StageBeatInput {
    at?: number;
    ms?: number;
    tracks?: unknown;
}
export interface StageMessageInput {
    beats?: StageBeatInput[];
}
/**
 * 在 [t, native] 关键帧上取 t 处的值，smoothstep 插值。
 */
export declare function sampleNative(keys: NativeKey[], t: number): number;
export interface PerformanceStageOptions {
    apply: (param: string, offset: number) => void;
    now?: () => number;
}
/** 一帧一帧播放 performance 命令的舞台。 */
export declare class PerformanceStage {
    private readonly _apply;
    private readonly _now;
    private _beats;
    constructor({ apply, now }: PerformanceStageOptions);
    /** 当前排队的 beat 数（含还没到时间的）。 */
    get activeCount(): number;
    /**
     * 接受一条 performance 命令（CompanionPerformance 的 send 回调直接给这个）。
     * 新的一次表演会替换掉旧的未播完的 beat。
     */
    play(message: StageMessageInput | null | undefined, nowMs?: number): void;
    /**
     * 每帧调用一次：把当前帧的偏移加进模型。必须在宿主写完基础参数之后、
     * 物理/渲染之前调用。
     */
    update(nowMs?: number): void;
    /** 立刻清空所有未播完的 beat。打断、停止、切角色时调用。 */
    stop(): void;
}
export interface CubismModelLike {
    addParameterValueById(id: string, value: number): void;
}
export interface AliasEntry {
    ids?: string[];
    id?: string;
    scale?: number;
}
export type AliasMap = Map<string, AliasEntry | AliasEntry[]> | Record<string, AliasEntry | AliasEntry[]>;
/**
 * 给 Cubism 模型做一个 sink：把标准参数名映射到模型自己的参数 id。
 *
 * model 只需要有 addParameterValueById(id, value)（Cubism Web 的 CubismModel
 * 就有）。alias 可以是 Map 或普通对象：
 *   { ParamAngleX: { ids: ['ParamAngleX'], scale: 1 } }
 * 或 { ParamAngleX: [{ id: 'ParamAngleX', scale: 1 }] }。
 * 不传 alias 时按同名参数直接加。
 */
export declare function createCubismSink(model: CubismModelLike, { alias }?: {
    alias?: AliasMap | null;
}): (param: string, offset: number) => void;
/**
 * 一个 Cubism Web SDK 的 CubismId 句柄长这样（只有 isEqual 是稳定的）。
 * `id.isEqual('ParamAngleX')` 等价于比较字符串。
 */
export interface CubismWebIdLike {
    isEqual(other: string): boolean;
}
/** Cubism Web SDK 的 CubismModel 里我们用的那几个方法。 */
export interface CubismWebModelLike {
    getParameterCount(): number;
    getParameterId(index: number): CubismWebIdLike | null | undefined;
    addParameterValueById(id: unknown, value: number, weight?: number): void;
}
/**
 * 给 Cubism Web SDK 的 CubismModel 做 sink。
 *
 * 和 `createCubismSink` 的区别：Cubism Web 的 `addParameterValueById` 只认
 * `getParameterId(i)` 给的 CubismId 句柄，传字符串不会报错，而是被塞进
 * 「不存在的参数」桶里（对渲染毫无影响，极难查）。这里在挂载时按
 * `getParameterId(i).isEqual(name)` 把标准参数名（以及 alias 里提到的 id）
 * 一次性解析成句柄，所以调用方照常写 `ParamAngleX` 就行。
 */
export declare function createCubismWebSink(model: CubismWebModelLike, { alias }?: {
    alias?: AliasMap | null;
}): (param: string, offset: number) => void;
/** 三个写参数接口；后两个可以没有。 */
export interface CubismModelFullLike extends CubismModelLike {
    multiplyParameterValueById?(id: string, value: number, weight?: number): void;
    setParameterValueById?(id: string, value: number, weight?: number): void;
}
/**
 * 给状态层做 sink。`alias` 的 `scale` 只作用于 add；multiply / overwrite
 * 用的是倍率或绝对值，乘一个 scale 没有意义。
 */
export declare function createCubismStanceSink(model: CubismModelFullLike, { alias }?: {
    alias?: AliasMap | null;
}): StanceSink;
/** Cubism Web SDK 里状态层还会用到的两个方法。 */
export interface CubismWebModelFullLike extends CubismWebModelLike {
    multiplyParameterValueById?(id: unknown, value: number, weight?: number): void;
    setParameterValueById?(id: unknown, value: number, weight?: number): void;
}
/**
 * 给 Cubism Web SDK 做状态层的 sink。
 *
 * 和 `createCubismWebSink` 一样按 `getParameterId(i).isEqual(name)` 解析句柄，
 * 区别是不预先收参数名：表情用的是模型自己的参数（`PARAM_EXP3`、
 * `ParamFaceInkOn`……），调用方事先不知道有哪些。所以这里懒解析——
 * 某个名字第一次用到时扫一遍参数表，之后走缓存，没找到也记住。
 */
export declare function createCubismWebStanceSink(model: CubismWebModelFullLike, { alias }?: {
    alias?: AliasMap | null;
}): StanceSink;
